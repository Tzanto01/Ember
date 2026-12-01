using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.AspNetCore.Identity;

namespace Ember.Api.Hosting;

/// <summary>Every problem response of the API, with the contract's <c>type</c> codes.</summary>
internal static class Problems
{
    /// <summary>The contract's problem <c>type</c> codes.</summary>
    internal static readonly HashSet<string> Codes =
    [
        "validation", "unauthenticated", "forbidden", "consent_required", "antiforgery", "not_found",
        "habit_limit", "conflict", "before_habit_start", "in_future", "rate_limited", "internal",
        "invalid_code", "password_required", "fireside_consent_required", "expired", "too_large", "busy",
        "update_required", "invalid_id",
    ];

    /// <summary>
    /// Gives every problem written by the framework (status code pages, exception handler, authentication challenges)
    /// a contract code matching its status, and drops any detail from server errors.
    /// </summary>
    public static void Customize(ProblemDetailsContext context)
    {
        var problem = context.ProblemDetails;
        var status = problem.Status ?? context.HttpContext.Response.StatusCode;
        if (problem.Type is null || !Codes.Contains(problem.Type))
        {
            problem.Type = status switch
            {
                400 => "validation",
                401 => "unauthenticated",
                403 => "forbidden",
                404 => "not_found",
                409 => "conflict",
                429 => "rate_limited",
                500 => "internal",
                _ => problem.Type,
            };
        }

        if (status >= 500)
        {
            problem.Detail = null;
            problem.Extensions.Remove("exception");
        }
    }

    public static IResult Validation(IDictionary<string, string[]> errors) => TypedResults.ValidationProblem(errors, type: "validation");

    public static IResult Validation(string field, string message) => Validation(new Dictionary<string, string[]> { [field] = [message] });

    public static IResult Unauthenticated() => Problem(StatusCodes.Status401Unauthorized, "unauthenticated");

    /// <summary>Every failure of an emailed sign-up code, whatever the reason, so the answer reveals nothing about the account.</summary>
    public static IResult InvalidCode() => Problem(StatusCodes.Status401Unauthorized, "invalid_code",
        "That code didn't work. Check the newest email or send a new code.");

    /// <summary>A valid sign-up code entered on another device than the one that asked for it, without the password.</summary>
    public static IResult PasswordRequired() => Problem(StatusCodes.Status401Unauthorized, "password_required",
        "Enter your password to finish on this device.");

    /// <summary>
    /// A password, two-factor or Discord sign-in that didn't go through: type <c>unauthenticated</c> and the <c>detail</c> clients
    /// read, <c>NotAllowed</c> (email not confirmed), <c>RequiresTwoFactor</c> or else <c>Failed</c>, a lockout included.
    /// </summary>
    public static IResult SignInRefused(SignInResult result) => Problem(StatusCodes.Status401Unauthorized, "unauthenticated",
        result.IsNotAllowed ? "NotAllowed" : result.RequiresTwoFactor ? "RequiresTwoFactor" : "Failed");

    /// <summary>A sign-in that didn't go through (<see cref="SignInRefused"/> with <c>Failed</c>).</summary>
    public static IResult SignInFailed() => SignInRefused(SignInResult.Failed);

    /// <summary>A sign-in that still needs the second factor (<see cref="SignInRefused"/> with <c>RequiresTwoFactor</c>).</summary>
    public static IResult RequiresTwoFactor() => SignInRefused(SignInResult.TwoFactorRequired);

    public static IResult ConsentRequired() => Problem(StatusCodes.Status403Forbidden, "consent_required");

    /// <summary>Turning Fireside on needs the current Fireside consent (<see cref="FiresideService.CurrentConsentVersion"/>).</summary>
    public static IResult FiresideConsentRequired() => Problem(StatusCodes.Status403Forbidden, "fireside_consent_required");

    public static IResult Antiforgery() => Problem(StatusCodes.Status403Forbidden, "antiforgery");

    public static IResult NotFound() => Problem(StatusCodes.Status404NotFound, "not_found");

    public static IResult Expired() => Problem(StatusCodes.Status410Gone, "expired");

    public static IResult HabitLimit() => Problem(StatusCodes.Status409Conflict, "habit_limit");

    /// <param name="detail">Short user-facing reason.</param>
    public static IResult Conflict(string detail) => Problem(StatusCodes.Status409Conflict, "conflict", detail);

    public static IResult RateLimited() => Problem(StatusCodes.Status429TooManyRequests, "rate_limited");

    /// <summary>A request whose stored form would be over its size limit.</summary>
    public static IResult TooLarge() => Problem(StatusCodes.Status413PayloadTooLarge, "too_large");

    /// <summary>A queue that is full for now; the client tries again later.</summary>
    public static IResult Busy() => Problem(StatusCodes.Status503ServiceUnavailable, "busy");

    /// <summary>An Android app or web build below its minimum version (<see cref="ClientVersionGate"/>); the app shows its update screen.</summary>
    public static IResult UpdateRequired() => Problem(StatusCodes.Status426UpgradeRequired, "update_required");

    /// <summary>A create whose chosen <c>id</c> isn't a UUIDv7 (<see cref="Ids.IsNew"/>).</summary>
    public static IResult InvalidId() => Problem(StatusCodes.Status422UnprocessableEntity, "invalid_id", "Must be a UUIDv7.");

    /// <summary>A create whose chosen <c>id</c> another account holds; the same answer whoever it is, so it reveals nothing more.</summary>
    public static IResult IdTaken() => Conflict("This id can't be used. Make a new one.");

    /// <summary>The problem for a day edit that wasn't saved; null for <see cref="DayEditResult.Saved"/>.</summary>
    public static IResult? DayEdit(DayEditResult result) => result switch
    {
        DayEditResult.Saved => null,
        DayEditResult.HabitNotFound => NotFound(),
        DayEditResult.BeforeHabitStart => Problem(StatusCodes.Status422UnprocessableEntity, "before_habit_start"),
        DayEditResult.InFuture => Problem(StatusCodes.Status422UnprocessableEntity, "in_future"),
        DayEditResult.ConsentRequired => ConsentRequired(),
        DayEditResult.LetGoHabit => Validation("kind", "Let-go habits record slips, not check-ins."),
        _ => throw new ArgumentOutOfRangeException(nameof(result), result, null),
    };

    private static IResult Problem(int status, string type, string? detail = null)
        => TypedResults.Problem(statusCode: status, type: type, detail: detail);
}
