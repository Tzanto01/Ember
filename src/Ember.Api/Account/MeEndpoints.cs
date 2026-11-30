using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Ember.Api.Auth;
using Ember.Api.Hosting;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;

namespace Ember.Api.Account;

/// <summary>The signed-in account: settings, consent, export and deletion.</summary>
internal static class MeEndpoints
{
    public sealed record DiscordDto(bool Linked, string? Id);
    /// <summary>
    /// <see cref="WithdrawnAt"/> is when the consent was withdrawn or declined (null otherwise); <see cref="DeletesAt"/> is when the health
    /// data is deleted, set only while withdrawn with health data left.
    /// </summary>
    public sealed record ConsentDto(bool Given, string? PolicyVersion, string CurrentPolicyVersion, DateTime? WithdrawnAt, DateTime? DeletesAt);
    public sealed record DmRemindersDto(bool Paused);

    public sealed record MeDto(
        Guid Id, string? Email, bool EmailConfirmed, bool HasPassword, DiscordDto Discord,
        string Timezone, bool TimezoneSet, DateOnly LocalToday, int GraceDaysPerWeek, string? Theme, int SecondReminderMinutes,
        bool ShowStreaks, string Language, bool CalmMode, ConsentDto Consent, DmRemindersDto DmReminders, JournalState Journal,
        string[] TipsSeen, string[]? TodayOrder, bool OfferHabitNote, bool SuggestPictures, string Units, bool DiscordWeeklySummary);

    /// <summary>The <c>PATCH /me</c> body; a missing or null field keeps the setting.</summary>
    public sealed record MePatch(string? Timezone, int? GraceDaysPerWeek, string? Theme, int? SecondReminderMinutes, bool? ShowStreaks,
        string? Language, bool? CalmMode, bool? OfferHabitNote, bool? SuggestPictures, string? Units, bool? DiscordWeeklySummary)
    {
        public SettingsChange ToChange() => new(Timezone: Timezone, GraceDaysPerWeek: GraceDaysPerWeek, Theme: Theme,
            SecondReminderMinutes: SecondReminderMinutes, ShowStreaks: ShowStreaks, Language: Language, CalmMode: CalmMode,
            OfferHabitNote: OfferHabitNote, SuggestPictures: SuggestPictures, Units: Units, DiscordWeeklySummary: DiscordWeeklySummary);
    }
    public sealed record TodayOrderRequest([property: JsonConverter(typeof(LegacyIds.KeyListConverter))] List<string?>? Order);
    public sealed record TodayOrderDto(List<string>? Order);
    public sealed record ConsentRequest(string? PolicyVersion, bool? AgeConfirmed);
    public sealed record DeleteRequest(string? Password = null, string? Confirm = null);
    public sealed record WidgetKeyDto(string Key);

    public static RouteGroupBuilder MapMe(this RouteGroupBuilder api)
    {
        api.MapGet("/me", async (ClaimsPrincipal principal, UserManager<User> users, UserSettingsService settings, ConsentService consent,
            JournalService journal, TimeProvider time) =>
            await LoadMe(principal, users, settings, consent, journal, time) is { } me ? Results.Ok(me) : Problems.Unauthenticated())
            .Produces<MeDto>();

        api.MapPatch("/me", async (JsonElement body, ClaimsPrincipal principal, UserManager<User> users, UserSettingsService settings,
            ReminderService reminders, ConsentService consent, JournalService journal, TimeProvider time) =>
        {
            MePatch? patch;
            try
            {
                patch = body.Deserialize<MePatch>(JsonSerializerOptions.Web);
            }
            catch (JsonException e)
            {
                return Problems.Validation(e.Path is { Length: > 2 } path ? path[2..] : "body", "Has the wrong type or format.");
            }
            if (patch is null) return Problems.Validation("body", "Must be a JSON object.");

            var userId = principal.UserId();
            var errors = await settings.UpdateAsync(userId, patch.ToChange());
            if (errors.Count > 0) return Problems.Validation(errors);
            if (patch.Timezone is not null) await reminders.RescheduleRemindersAsync(userId);

            return await LoadMe(principal, users, settings, consent, journal, time) is { } me ? Results.Ok(me) : Problems.Unauthenticated();
        }).Produces<MeDto>();

        api.MapPut("/me/today-order", async (TodayOrderRequest request, ClaimsPrincipal principal, UserSettingsService settings) =>
        {
            if (request.Order?.Count > UserSettings.MaxTodayOrderEntries)
                return Problems.Validation("order", $"At most {UserSettings.MaxTodayOrderEntries} entries.");

            return Results.Ok(new TodayOrderDto(await settings.SetTodayOrderAsync(principal.UserId(), request.Order)));
        });

        api.MapPost("/me/consent", async (ConsentRequest request, ClaimsPrincipal principal, ConsentService consent) =>
        {
            if (request.AgeConfirmed != true)
                return Problems.Validation("ageConfirmed", "Confirm that you are at least 16.");
            if (request.PolicyVersion != ConsentService.CurrentConsentPolicyVersion)
                return Problems.Validation("policyVersion", "Not the current policy version.");

            await consent.GiveHealthDataConsentAsync(principal.UserId());
            return Results.NoContent();
        });

        api.MapPost("/me/consent/withdraw", async (ClaimsPrincipal principal, ConsentService consent) =>
        {
            await consent.WithdrawHealthDataConsentAsync(principal.UserId());
            return Results.NoContent();
        });

        api.MapPost("/me/consent/decline", async (ClaimsPrincipal principal, ConsentService consent) =>
        {
            await consent.DeclineConsentPromptAsync(principal.UserId());
            return Results.NoContent();
        });

        api.MapPut("/me/tips/{id}", async (string id, ClaimsPrincipal principal, UserSettingsService settings) =>
        {
            if (!UserSettings.TipIds.Contains(id)) return Problems.Validation("id", "Unknown tip.");

            await settings.MarkTipSeenAsync(principal.UserId(), id);
            return Results.NoContent();
        });

        api.MapPost("/me/dm-reminders/resume", async (ClaimsPrincipal principal, ReminderService reminders) =>
        {
            await reminders.ResumeDmRemindersAsync(principal.UserId());
            return Results.NoContent();
        });

        api.MapGet("/me/export", async (string? format, HttpContext http, PartitionedRateLimiter<string> limiter, AccountService accounts,
            TimeProvider time, CancellationToken cancellationToken) =>
        {
            if (format is not (null or "json" or "csv"))
                return Problems.Validation("format", "Must be json or csv.");

            var userId = http.User.UserId();
            if (RateLimits.AcquireExport(limiter, http, userId) is { } rejected) return rejected;

            var user = await accounts.GetUserForExportAsync(userId, withHabitNotes: true);
            if (user is null) return Problems.NotFound();

            var feedbackAndSessions = await accounts.GetFeedbackAndSessionsForExportAsync(userId, cancellationToken);
            var fileName = $"ember-export-{time.GetUtcNow():yyyy-MM-dd}";
            if (format == "csv")
                return Results.File(Encoding.UTF8.GetBytes(ExportBuilder.BuildCsv(user, feedbackAndSessions: feedbackAndSessions)), "text/csv",
                    $"{fileName}.csv");

            return Results.File(Encoding.UTF8.GetBytes(ExportBuilder.BuildJson(user, feedbackAndSessions: feedbackAndSessions)), "application/json",
                $"{fileName}.json");
        });

        api.MapPost("/me/widget-key", async (HttpContext http, AuthSessions sessions) =>
        {
            if (!(await http.AuthenticateAsync(IdentityConstants.BearerScheme)).Succeeded || AuthSessions.IdOf(http.User) is not { } session)
                return Problems.NotFound();

            return await sessions.IssueWidgetKeyAsync(session) is { } key ? Results.Ok(new WidgetKeyDto(key)) : Problems.Unauthenticated();
        });

        api.MapPost("/me/delete", async (DeleteRequest request, ClaimsPrincipal principal, UserManager<User> users,
            SignInManager<User> signIn, AccountService accounts, AuthSessions sessions) =>
        {
            var user = await users.GetUserAsync(principal);
            if (user is null) return Problems.Unauthenticated();

            if (await users.HasPasswordAsync(user))
            {
                if (!(await signIn.CheckPasswordSignInAsync(user, request.Password ?? "", lockoutOnFailure: true)).Succeeded)
                    return Problems.Validation("password", "The password is not correct.");
            }
            else if (request.Confirm != "DELETE")
            {
                return Problems.Validation("confirm", "Type DELETE to confirm.");
            }

            await sessions.EndAllAsync(user.Id);
            await accounts.DeleteUserDataAsync(user.Id);
            await signIn.SignOutAsync();
            return Results.NoContent();
        });

        return api;
    }

    private static async Task<MeDto?> LoadMe(ClaimsPrincipal principal, UserManager<User> users, UserSettingsService settings,
        ConsentService consent, JournalService journal, TimeProvider time)
    {
        var user = await users.GetUserAsync(principal);
        if (user is null) return null;

        var discordId = (await users.GetLoginsAsync(user)).FirstOrDefault(l => l.LoginProvider == DiscordLogin.Provider)?.ProviderKey;
        var s = user.Settings;
        return new MeDto(
            user.Id, user.Email, user.EmailConfirmed, await users.HasPasswordAsync(user),
            new DiscordDto(discordId is not null, discordId),
            s.Timezone, await settings.HasTimezoneSetAsync(user.Id), TimeZones.LocalToday(s.Timezone, time.GetUtcNow()),
            s.GraceDaysPerWeek, s.Theme, s.SecondReminderMinutes, s.ShowStreaks, s.Language, s.CalmMode,
            new ConsentDto(await consent.HasHealthDataConsentAsync(user.Id), user.ConsentPolicyVersion, ConsentService.CurrentConsentPolicyVersion,
                user.ConsentWithdrawnAt,
                user.ConsentWithdrawnAt is { } withdrawn && await consent.HasHealthDataAsync(user.Id) ? ConsentService.DeletionDueUtc(withdrawn, user.DeletionReminderSentAt) : null),
            new DmRemindersDto(user.DmRemindersPausedAt is not null),
            await journal.GetJournalStateAsync(user.Id),
            [.. s.TipsSeen], s.TodayOrder?.ToArray(), s.OfferHabitNote, s.SuggestPictures, s.Units.ToString().ToLowerInvariant(),
            s.DiscordWeeklySummary);
    }
}
