using Ember.Api.Auth;
using Ember.Api.Hosting;
using Ember.Core.Models;
using Ember.Core.Services;
using Microsoft.AspNetCore.Identity;

namespace Ember.Api.Account;

/// <summary>Confirming or cancelling the merge of a bot-only account found while linking Discord.</summary>
internal static class MergeEndpoints
{
    public sealed record KeptDto(string Timezone, int GraceDaysPerWeek);
    /// <param name="KeptNoteDates">
    /// The days on which a note of the Discord account would not be joined into this account's note (one of them is encrypted, or the
    /// joined text would be too long), so this account's note stays; in date order.
    /// </param>
    public sealed record MergePreviewDto(int Habits, int Logs, int DayMarks, IReadOnlyList<string> HabitNames, KeptDto Kept,
        int FiresideDropped, IReadOnlyList<DateOnly> KeptNoteDates);

    public static RouteGroupBuilder MapMerge(this RouteGroupBuilder api)
    {
        api.MapGet("/account/merge", async (HttpContext http, UserManager<User> users, AccountService accounts) =>
        {
            var user = await users.GetUserAsync(http.User);
            if (user is null) return Problems.Unauthenticated();

            if (PendingMerge.Read(http, user) is not { } pending
                || await accounts.GetMergePreviewAsync(user.Id, pending.SourceUserId, pending.DiscordId) is not { } preview)
                return Problems.NotFound();

            return Results.Ok(new MergePreviewDto(preview.Habits, preview.Logs, preview.DayMarks, preview.HabitNames,
                new KeptDto(user.Settings.Timezone, user.Settings.GraceDaysPerWeek), preview.FiresideDropped, preview.KeptNoteDates ?? []));
        }).Produces<MergePreviewDto>();

        api.MapPost("/account/merge", async (HttpContext http, UserManager<User> users, SignInManager<User> signIn,
            ReminderService reminders, AccountService accounts, ConsentService consent, AuthSessions sessions) =>
        {
            var user = await users.GetUserAsync(http.User);
            if (user is null) return Problems.Unauthenticated();
            if (!await consent.HasHealthDataConsentAsync(user.Id)) return Problems.ConsentRequired();
            if (PendingMerge.Read(http, user) is not { } pending) return Problems.NotFound();

            await sessions.EndSessionsAsync(pending.SourceUserId);
            switch ((await accounts.MergeBotOnlyAccountAsync(user.Id, pending.SourceUserId, pending.DiscordId, AuthSessions.IdOf(http.User))).Result)
            {
                case AccountMergeResult.Conflict or AccountMergeResult.Invalid:
                    return Problems.Conflict("This Discord account can no longer be merged into yours.");
                case AccountMergeResult.JournalConflict:
                    return Problems.Conflict("Both accounts have a private journal. Turn it off in one of them first.");
                case AccountMergeResult.ConsentRequired:
                    return Problems.ConsentRequired();
            }

            PendingMerge.Clear(http);
            if (await users.FindByIdAsync(user.Id.ToString()) is { } merged) await signIn.RefreshSignInAsync(merged);
            await reminders.RescheduleRemindersAsync(user.Id);
            return Results.NoContent();
        });

        api.MapDelete("/account/merge", (HttpContext http) =>
        {
            PendingMerge.Clear(http);
            return Results.NoContent();
        });

        return api;
    }
}
