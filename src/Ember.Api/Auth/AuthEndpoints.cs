using System.ComponentModel.DataAnnotations;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.RateLimiting;
using Ember.Api.Diagnostics;
using Ember.Api.Email;
using Ember.Api.Habits;
using Ember.Api.Hosting;
using Ember.Core.Data;
using Ember.Core.Localization;
using Ember.Core.Models;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.BearerToken;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.Data;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Ember.Api.Auth;

/// <summary>
/// Sign-up, sign-in, refresh and password reset over Identity's <see cref="UserManager{TUser}"/> and
/// <see cref="SignInManager{TUser}"/>, with the routes, bodies and answers of Identity's own API endpoints; plus antiforgery and logout.
/// Identity's account management endpoints (<c>/manage/*</c>) and its <c>GET confirmEmail</c> are not mapped, so they answer the API's 404.
/// </summary>
internal static class AuthEndpoints
{
    public const string XsrfCookieName = "XSRF-TOKEN";

    private static readonly PathString[] AntiforgeryExempt =
    [
        "/api/auth/register", "/api/auth/login", "/api/auth/refresh", "/api/auth/resendConfirmationEmail",
        "/api/auth/forgotPassword", "/api/auth/resetPassword", "/api/auth/confirmEmail", "/api/auth/discord/2fa", ReminderEndpoints.DonePath,
        "/api/auth/discord/native/token", "/api/auth/confirm-email-code", DiagnosticsEndpoints.Path,
    ];

    private static readonly EmailAddressAttribute EmailAddress = new();

    /// <summary>Identity's register body plus the <c>language</c> the account starts with; anything but <c>en</c> or <c>de</c> there counts as none.</summary>
    public sealed class RegisterRequest
    {
        public required string Email { get; init; }

        public required string Password { get; init; }

        public JsonElement? Language { get; init; }
    }

    public sealed record ConfirmEmailRequest(string? UserId, string? Code, string? Password);

    /// <summary>
    /// An emailed sign-up code for the account with <see cref="Email"/> or <see cref="UserId"/>, with the sign-up key of the device
    /// that asked for the code or else the account's password.
    /// </summary>
    public sealed record ConfirmEmailCodeRequest(string? Code, string? Email = null, string? UserId = null, string? SignupKey = null,
        string? Password = null);

    public static RouteGroupBuilder MapAuth(this RouteGroupBuilder auth)
    {
        auth.MapPost("/register", RegisterAsync).RequireRateLimiting(RateLimits.AuthPolicy);
        auth.MapPost("/login", LoginAsync).Produces<AccessTokenResponse>().RequireRateLimiting(RateLimits.AuthPolicy);
        auth.MapPost("/refresh", RefreshAsync).Produces<AccessTokenResponse>().RequireRateLimiting(RateLimits.AuthPolicy);
        auth.MapPost("/resendConfirmationEmail", ResendConfirmationEmailAsync).RequireRateLimiting(RateLimits.AuthPolicy);
        auth.MapPost("/forgotPassword", ForgotPasswordAsync).RequireRateLimiting(RateLimits.AuthPolicy);
        auth.MapPost("/resetPassword", ResetPasswordAsync).RequireRateLimiting(RateLimits.AuthPolicy);

        auth.MapPost("/confirmEmail", async (ConfirmEmailRequest request, UserManager<User> users, SignInManager<User> signIn) =>
        {
            var user = Guid.TryParse(request.UserId, out var userId) ? await users.FindByIdAsync(userId.ToString()) : null;
            if (user is null)
            {
                ((EmberSignInManager)signIn).VerifyDummy(request.Password ?? "");
                return Problems.Unauthenticated();
            }

            var check = await signIn.CheckPasswordSignInAsync(user, request.Password ?? "", lockoutOnFailure: true);
            if (!check.Succeeded && !check.IsNotAllowed) return Problems.Unauthenticated();

            if (DecodeCode(request.Code) is not { } code || !(await users.ConfirmEmailAsync(user, code)).Succeeded)
            {
                await users.AccessFailedAsync(user);
                return Problems.Unauthenticated();
            }

            await users.ResetAccessFailedCountAsync(user);
            return Results.Ok();
        }).RequireRateLimiting(RateLimits.AuthPolicy);

        auth.MapPost("/confirm-email-code", async (ConfirmEmailCodeRequest request, bool? useCookies, UserManager<User> users,
            SignInManager<User> signIn, EmberDbContext db, TimeProvider time) =>
        {
            var user = Guid.TryParse(request.UserId, out var userId) ? await users.FindByIdAsync(userId.ToString())
                : string.IsNullOrWhiteSpace(request.Email) ? null : await users.FindByEmailAsync(request.Email.Trim());
            var now = time.GetUtcNow().UtcDateTime;
            if (user is not { EmailConfirmed: false, TwoFactorEnabled: false, EmailCodeHash: { } hash }
                || await db.Users.Where(u => u.Id == user.Id && !u.EmailConfirmed && u.EmailCodeHash == hash
                        && u.EmailCodeExpiresAt > now && u.EmailCodeTries < EmberEmailSender.CodeTries)
                    .ExecuteUpdateAsync(s => s.SetProperty(u => u.EmailCodeTries, u => u.EmailCodeTries + 1)) == 0
                || !CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(hash), Encoding.ASCII.GetBytes(EmberEmailSender.CodeHash(request.Code?.Trim() ?? ""))))
                return Problems.InvalidCode();

            var sameDevice = user.EmailCodeKeyHash is { } keyHash && EmberEmailSender.KeyHash(request.SignupKey) is { } sentKeyHash
                && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(keyHash), Encoding.ASCII.GetBytes(sentKeyHash));
            if (await users.IsLockedOutAsync(user)) return Problems.InvalidCode();
            if (!sameDevice && string.IsNullOrEmpty(request.Password)) return Problems.PasswordRequired();
            if (!sameDevice && !await users.CheckPasswordAsync(user, request.Password!)) return Problems.InvalidCode();

            user.EmailCodeHash = null;
            user.EmailCodeKeyHash = null;
            user.EmailCodeExpiresAt = null;
            if (!(await ConfirmEmailAsync(users, user)).Succeeded) return Problems.InvalidCode();

            signIn.AuthenticationScheme = useCookies == true ? IdentityConstants.ApplicationScheme : IdentityConstants.BearerScheme;
            await signIn.SignInAsync(user, isPersistent: useCookies == true);
            return Results.Empty;
        }).RequireRateLimiting(RateLimits.AuthPolicy);

        auth.MapGet("/antiforgery", (HttpContext http, IAntiforgery antiforgery, IHostEnvironment environment) =>
        {
            var tokens = antiforgery.GetAndStoreTokens(http);
            http.Response.Cookies.Append(XsrfCookieName, tokens.RequestToken!, new CookieOptions
            {
                HttpOnly = false,
                SameSite = SameSiteMode.Strict,
                Path = "/",
                Secure = !environment.IsDevelopment() || http.Request.IsHttps,
            });
            return TypedResults.NoContent();
        });

        auth.MapPost("/logout", async (HttpContext http, SignInManager<User> signIn, AuthSessions sessions) =>
        {
            if (http.User.Identity?.IsAuthenticated != true) return TypedResults.NoContent();
            if (AuthSessions.IdOf(http.User) is { } session) await sessions.EndAsync(session);
            await signIn.SignOutAsync();
            return TypedResults.NoContent();
        });

        auth.MapPost("/logout-everywhere", async (HttpContext http, SignInManager<User> signIn, AuthSessions sessions) =>
        {
            if (http.User.Identity?.IsAuthenticated != true) return TypedResults.NoContent();
            if (await signIn.UserManager.GetUserAsync(http.User) is { } user)
            {
                await sessions.EndAllAsync(user.Id);
                await signIn.UserManager.UpdateSecurityStampAsync(user);
            }
            await signIn.SignOutAsync();
            return TypedResults.NoContent();
        });

        return auth;
    }

    /// <summary>
    /// Middleware: every POST, PUT, PATCH and DELETE authenticated by the Identity cookie needs a valid <c>X-XSRF-TOKEN</c>,
    /// except the anonymous JSON auth endpoints and the API's 404 fallback (marked <see cref="ApiNotFound"/>), which changes nothing. Bearer-authenticated and anonymous requests are exempt.
    /// </summary>
    public static async Task EnforceAntiforgery(HttpContext http, RequestDelegate next)
    {
        var method = http.Request.Method;
        if ((HttpMethods.IsPost(method) || HttpMethods.IsPut(method) || HttpMethods.IsPatch(method) || HttpMethods.IsDelete(method))
            && http.User.Identity?.IsAuthenticated == true
            && !AntiforgeryExempt.Any(path => http.Request.Path.Equals(path, StringComparison.OrdinalIgnoreCase))
            && http.GetEndpoint()?.Metadata.GetMetadata<ApiNotFound>() is null
            && !(await http.AuthenticateAsync(IdentityConstants.BearerScheme)).Succeeded
            && !await http.RequestServices.GetRequiredService<IAntiforgery>().IsRequestValidAsync(http))
        {
            await Problems.Antiforgery().ExecuteAsync(http);
            return;
        }

        await next(http);
    }

    /// <summary>
    /// A new account answers 200 and gets a sign-up code bound to the request's <see cref="EmberEmailSender.SignupKeyHeader"/>. A
    /// taken address answers the same: an account that never confirmed its email and has no external login (so it was never signed
    /// in) is replaced by the new registration; any other stays, and its owner gets the "already registered" email. The account
    /// starts in the body's <c>language</c>, else the first supported <c>Accept-Language</c>.
    /// </summary>
    private static async Task<IResult> RegisterAsync(RegisterRequest request, HttpContext http, UserManager<User> users,
        EmberEmailSender mail, TimeProvider time)
    {
        var email = request.Email;
        if (MailLimit(http, nameof(RegisterRequest), email) is { } limited) return limited;
        if (string.IsNullOrEmpty(email) || !EmailAddress.IsValid(email))
            return IdentityValidation(IdentityResult.Failed(users.ErrorDescriber.InvalidEmail(email)));

        var language = request.Language is { ValueKind: JsonValueKind.String } value && value.GetString() is { } named && Languages.All.Contains(named)
            ? named
            : Languages.FromAcceptLanguage(http.Request.Headers.AcceptLanguage);
        var user = NewUser();
        var result = await users.CreateAsync(user, request.Password);

        if (!result.Succeeded && result.Errors.Any(IsDuplicate))
        {
            var other = result.Errors.Where(e => !IsDuplicate(e)).ToArray();
            if (other.Length > 0) return IdentityValidation(IdentityResult.Failed(other));

            var existing = await users.FindByEmailAsync(email);
            if (existing is { EmailConfirmed: false }
                && (await users.GetLoginsAsync(existing)).Count == 0
                && (await users.DeleteAsync(existing)).Succeeded)
            {
                user = NewUser();
                result = await users.CreateAsync(user, request.Password);
                if (result.Errors.Any(IsDuplicate)) existing = await users.FindByEmailAsync(email);
            }

            if (result.Errors.Any(IsDuplicate))
            {
                await mail.SendAlreadyRegisteredAsync(existing?.Email ?? email, existing?.Settings.Language ?? language);
                return TypedResults.Ok();
            }
        }

        if (!result.Succeeded) return IdentityValidation(result);

        await mail.SendSignUpCodeAsync(user, email, signingUp: true);
        return TypedResults.Ok();

        User NewUser() => new() { UserName = email, Email = email, Settings = new() { Language = language }, CreatedUtc = time.GetUtcNow().UtcDateTime };
    }

    /// <summary>
    /// Password sign-in with the cookie (<c>useCookies</c> persistent, <c>useSessionCookies</c> for the browser session) or else bearer
    /// tokens, then the authenticator or recovery code when the account needs one. Any failure is a 401 whose <c>detail</c> is
    /// <c>Failed</c>, <c>NotAllowed</c> or <c>RequiresTwoFactor</c> (see <see cref="EmberSignInManager"/> for what each reveals).
    /// </summary>
    private static async Task<IResult> LoginAsync(LoginRequest request, bool? useCookies, bool? useSessionCookies,
        SignInManager<User> signIn)
    {
        var isPersistent = useCookies == true && useSessionCookies != true;
        signIn.AuthenticationScheme = useCookies == true || useSessionCookies == true
            ? IdentityConstants.ApplicationScheme
            : IdentityConstants.BearerScheme;

        var result = await signIn.PasswordSignInAsync(request.Email, request.Password, isPersistent, lockoutOnFailure: true);
        if (result.RequiresTwoFactor)
        {
            if (!string.IsNullOrEmpty(request.TwoFactorCode))
                result = await signIn.TwoFactorAuthenticatorSignInAsync(request.TwoFactorCode, isPersistent, rememberClient: isPersistent);
            else if (!string.IsNullOrEmpty(request.TwoFactorRecoveryCode))
                result = await signIn.TwoFactorRecoveryCodeSignInAsync(request.TwoFactorRecoveryCode);
        }

        return result.Succeeded ? TypedResults.Empty : Problems.SignInRefused(result);
    }

    /// <summary>
    /// New bearer tokens for an unexpired refresh token whose session is live (<see cref="EmberSignInManager.ValidateSecurityStampAsync"/>),
    /// in the same session; anything else is the bearer challenge, a 401.
    /// </summary>
    private static async Task<IResult> RefreshAsync(RefreshRequest request, SignInManager<User> signIn,
        IOptionsMonitor<BearerTokenOptions> bearer, TimeProvider time)
    {
        var ticket = bearer.Get(IdentityConstants.BearerScheme).RefreshTokenProtector.Unprotect(request.RefreshToken);
        if (ticket?.Properties.ExpiresUtc is not { } expires || time.GetUtcNow() >= expires
            || await signIn.ValidateSecurityStampAsync(ticket.Principal) is not { } user)
            return TypedResults.Challenge();

        return TypedResults.SignIn(await signIn.CreateUserPrincipalAsync(user), authenticationScheme: IdentityConstants.BearerScheme);
    }

    /// <summary>Always 200. An account with the address gets a new sign-up code (see <see cref="EmberEmailSender.SendSignUpCodeAsync"/>).</summary>
    private static async Task<IResult> ResendConfirmationEmailAsync(ResendConfirmationEmailRequest request, HttpContext http,
        UserManager<User> users, EmberEmailSender mail)
    {
        if (MailLimit(http, nameof(ResendConfirmationEmailRequest), request.Email) is { } limited) return limited;
        if (request.Email is not null && await users.FindByEmailAsync(request.Email) is { } user)
            await mail.SendSignUpCodeAsync(user, request.Email, signingUp: false);
        return TypedResults.Ok();
    }

    /// <summary>Always 200. An account with the address, confirmed or not, gets a password reset code.</summary>
    private static async Task<IResult> ForgotPasswordAsync(ForgotPasswordRequest request, HttpContext http,
        UserManager<User> users, EmberEmailSender mail)
    {
        if (MailLimit(http, nameof(ForgotPasswordRequest), request.Email) is { } limited) return limited;
        if (request.Email is not null && await users.FindByEmailAsync(request.Email) is { } user)
        {
            var code = WebEncoders.Base64UrlEncode(Encoding.UTF8.GetBytes(await users.GeneratePasswordResetTokenAsync(user)));
            await mail.SendPasswordResetCodeAsync(user, request.Email, code);
        }
        return TypedResults.Ok();
    }

    /// <summary>
    /// Sets the new password with an emailed reset code; an unknown address fails like a bad code (400 <c>InvalidToken</c>). A reset
    /// ends every session of the account, lifts a lockout and confirms an unconfirmed email.
    /// </summary>
    private static async Task<IResult> ResetPasswordAsync(ResetPasswordRequest request, UserManager<User> users, AuthSessions sessions)
    {
        var user = await users.FindByEmailAsync(request.Email ?? "");
        var code = DecodeCode(request.ResetCode);
        if (user is null || code is null)
            return IdentityValidation(IdentityResult.Failed(users.ErrorDescriber.InvalidToken()));

        var result = await users.ResetPasswordAsync(user, code, request.NewPassword ?? "");
        if (!result.Succeeded) return IdentityValidation(result);

        await sessions.EndAllAsync(user.Id);
        await users.SetLockoutEndDateAsync(user, null);
        await users.ResetAccessFailedCountAsync(user);

        if (!user.EmailConfirmed)
        {
            var confirmed = await ConfirmEmailAsync(users, user);
            if (!confirmed.Succeeded) return IdentityValidation(confirmed);
        }

        return TypedResults.Ok();
    }

    /// <summary>Marks the email confirmed after Ember checked its own proof (a sign-up code or a reset code).</summary>
    private static Task<IdentityResult> ConfirmEmailAsync(UserManager<User> users, User user)
    {
        user.EmailConfirmed = true;
        return users.UpdateAsync(user);
    }

    /// <summary>
    /// Takes the mail limiter keys (<see cref="RateLimits.MailKeys"/>) of one mail-sending request and returns null, or the 429
    /// problem once one of them is used up. A request without an address sends no mail and takes none.
    /// </summary>
    private static IResult? MailLimit(HttpContext http, string endpoint, string? email)
    {
        if (email is null) return null;
        var limiter = http.RequestServices.GetRequiredService<PartitionedRateLimiter<string>>();
        var normalized = http.RequestServices.GetRequiredService<ILookupNormalizer>().NormalizeEmail(email.Trim());
        foreach (var key in RateLimits.MailKeys(endpoint, normalized, http.Connection.RemoteIpAddress))
        {
            using var lease = limiter.AttemptAcquire(key);
            if (!lease.IsAcquired) return RateLimits.Reject(http, lease, RateLimits.MailWindow);
        }
        return null;
    }

    /// <summary>The 400 <c>validation</c> problem of a failed Identity operation: each error code with its descriptions.</summary>
    private static IResult IdentityValidation(IdentityResult result)
        => Problems.Validation(result.Errors.GroupBy(e => e.Code).ToDictionary(g => g.Key, g => g.Select(e => e.Description).ToArray()));

    /// <summary>An emailed Identity code (Base64Url-encoded token) decoded, or null when it is malformed.</summary>
    private static string? DecodeCode(string? code)
    {
        try
        {
            return Encoding.UTF8.GetString(WebEncoders.Base64UrlDecode(code ?? ""));
        }
        catch (FormatException)
        {
            return null;
        }
    }

    private static bool IsDuplicate(IdentityError error) => error.Code is "DuplicateUserName" or "DuplicateEmail";
}

/// <summary>
/// Marks the API's 404 fallback, the one endpoint <see cref="AuthEndpoints.EnforceAntiforgery"/> lets through without a token. An
/// Ember type rather than the framework's antiforgery metadata, so <c>DisableAntiforgery()</c> on a future endpoint never skips the check.
/// </summary>
internal sealed class ApiNotFound
{
    public static readonly ApiNotFound Instance = new();

    private ApiNotFound() { }
}
