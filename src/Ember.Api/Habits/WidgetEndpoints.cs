using System.Net.Http.Headers;
using Ember.Api.Auth;
using Ember.Api.Hosting;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.AspNetCore.Identity;

namespace Ember.Api.Habits;

/// <summary>
/// The home screen widget's check-in, its rows for today and tomorrow and the phone's weekly cheer, authorized by the <c>Widget</c> key of a live session
/// alone (issued by <c>POST /api/me/widget-key</c>). Nothing else accepts the key, and using it doesn't extend the session.
/// </summary>
internal static class WidgetEndpoints
{
    private const string Scheme = "Widget";

    /// <summary>Longer than any key the API issues (43 characters); longer input is unknown without hashing it.</summary>
    private const int MaxKeyLength = 128;

    public sealed record CheckInRequest(Guid? HabitId, string? Date);

    /// <summary>The habit's day after the check-in: <c>done</c>, <c>rest</c> (a low day), <c>partial</c> or <c>open</c>.</summary>
    public sealed record CheckInDto(string State, int Count, int TimesPerDay);

    /// <summary>
    /// The widget's snapshot for the key's user: <see cref="WidgetDays.On"/> on their local today, with <c>Next</c> for the day
    /// after. <c>UserId</c>, <c>TimeZone</c>, <c>DayEndHour</c> and the order are those of <c>GET /api/me</c>.
    /// </summary>
    public sealed record TodayDto(Guid UserId, string TimeZone, DateOnly Date, IReadOnlyList<WidgetRow> Habits, int More, int Done,
        int Total, WidgetDay Next, int DayEndHour);

    /// <summary>
    /// The weekly cheer for the key's user on their local <c>Date</c> in their <c>TimeZone</c> with their <c>DayEndHour</c>: the "Last 7 days" numbers and lines of
    /// <c>GET /api/stats/weekly</c> without habit names. <c>Show</c> is true when Today shows that card: something to summarise and a
    /// build habit started at least 7 days before <c>Date</c>.
    /// </summary>
    public sealed record WeeklyCheerDto(DateOnly Date, string TimeZone, bool Show, int TotalDone, int TotalPossible, string Headline,
        string Footer, int DayEndHour);

    public static RouteGroupBuilder MapWidget(this RouteGroupBuilder api)
    {
        api.MapGet("/widget/weekly", async (HttpContext http, AuthSessions sessions, ConsentService consent, HabitService habits,
            TimeProvider time) =>
        {
            if (await WidgetUserAsync(http, sessions) is not { } userId) return Problems.Unauthenticated();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();
            if ((await habits.GetUsersWithHabitsAsync([userId])).SingleOrDefault() is not { } user) return Problems.Unauthenticated();

            var tz = TimeZones.Find(user.Settings.Timezone) ?? TimeZoneInfo.Utc;
            var today = TimeZones.LocalToday(user.Settings, time.GetUtcNow());
            var weekly = StatsEndpoints.Weekly(user, today);
            var show = weekly.TotalPossible > 0
                && user.Habits.Any(h => h.Kind == HabitKind.Build && HabitRules.StartDate(h, tz) <= today.AddDays(-7));
            return Results.Ok(new WeeklyCheerDto(today, user.Settings.Timezone, show, weekly.TotalDone, weekly.TotalPossible, weekly.Headline, weekly.Footer,
                user.Settings.DayEndHour));
        }).Produces<WeeklyCheerDto>().RequireRateLimiting(RateLimits.WidgetPolicy);

        api.MapGet("/widget/today", async (HttpContext http, AuthSessions sessions, ConsentService consent, UserManager<User> users,
            HabitService habits, TimeProvider time) =>
        {
            if (await WidgetUserAsync(http, sessions) is not { } userId
                || await users.FindByIdAsync(userId.ToString()) is not { } user)
                return Problems.Unauthenticated();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();

            var tz = TimeZones.Find(user.Settings.Timezone) ?? TimeZoneInfo.Utc;
            var today = TimeZones.LocalToday(user.Settings, time.GetUtcNow());
            var list = await habits.GetHabitsWithLogsFromAsync(userId, HabitRules.PeriodLogsFrom(today));
            var routines = await habits.GetRoutinesAsync(userId);
            var lowDays = await habits.GetLowDaysAsync(userId);
            WidgetDay On(DateOnly date) => WidgetDays.On(list, routines, user.Settings.TodayOrder, date, today, tz, lowDays);
            var day = On(today);
            return Results.Ok(new TodayDto(user.Id, user.Settings.Timezone, day.Date, day.Habits, day.More, day.Done, day.Total, On(today.AddDays(1)),
                user.Settings.DayEndHour));
        }).RequireRateLimiting(RateLimits.WidgetPolicy);

        api.MapPost("/widget/check-in", async (CheckInRequest request, HttpContext http, AuthSessions sessions, HabitService habits,
            UserSettingsService settings) =>
        {
            if (await WidgetUserAsync(http, sessions) is not { } userId) return Problems.Unauthenticated();

            if (request.HabitId is not { } habitId) return Problems.Validation("habitId", "Required.");
            if (!Formats.TryParseDate(request.Date, out var day)) return Problems.Validation("date", Formats.DateMessage);
            if (day != await settings.GetLocalTodayAsync(userId)) return Problems.Validation("date", "Must be today.");

            if (Problems.DayEdit(await habits.AddCheckInAsync(userId, habitId, day)) is { } problem) return problem;

            if (await habits.GetHabitAsync(userId, habitId) is not { } habit) return Problems.NotFound();
            var count = habit.Logs.FirstOrDefault(l => l.Date == day)?.Count ?? 0;
            var state = count >= habit.TimesPerDay ? "done"
                : (await habits.GetLowDaysAsync(userId)).Contains(day) ? "rest"
                : count > 0 ? "partial"
                : "open";
            return Results.Ok(new CheckInDto(state, count, habit.TimesPerDay));
        }).RequireRateLimiting(RateLimits.WidgetPolicy);

        return api;
    }

    /// <summary>The user of the live session whose key the <c>Authorization: Widget &lt;key&gt;</c> header carries, or null.</summary>
    private static async Task<Guid?> WidgetUserAsync(HttpContext http, AuthSessions sessions)
        => AuthenticationHeaderValue.TryParse(http.Request.Headers.Authorization.ToString(), out var header)
            && string.Equals(header.Scheme, Scheme, StringComparison.OrdinalIgnoreCase)
            && header.Parameter is { Length: > 0 and <= MaxKeyLength } key
                ? await sessions.FindWidgetUserAsync(key)
                : null;
}
