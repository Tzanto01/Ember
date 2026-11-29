using System.Security.Claims;
using System.Text.RegularExpressions;
using Ember.Api.Hosting;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Api.Habits;

/// <summary>The weekly summary the bot sends as a DM, as plain data, and the per-day stats for the year view.</summary>
internal static partial class StatsEndpoints
{
    public sealed record WeeklyHabitDto(int HabitId, string Name, int Done, int Possible, int? Streak);
    public sealed record WeeklyDto(int TotalDone, int TotalPossible, string Headline, string Footer, List<WeeklyHabitDto> Habits);

    /// <summary>One local day across all habits; <see cref="ShowedUp"/> is any check-in that day, offdays included.</summary>
    public sealed record DayStatDto(DateOnly Date, int Scheduled, int Done, int Partial, bool ShowedUp);

    public static RouteGroupBuilder MapStats(this RouteGroupBuilder api)
    {
        api.MapGet("/stats/weekly", async (ClaimsPrincipal principal, AccountService accounts, TimeProvider time) =>
        {
            var user = await accounts.GetUserForExportAsync(principal.UserId());
            if (user is null) return Problems.NotFound();

            var summary = WeeklySummary.Build(user, TimeZones.LocalToday(user.Timezone, time.GetUtcNow()).AddDays(-1));
            var (headline, footer) = summary.HasSummarableWeek ? WeeklySummary.ToneLines(summary.TotalDone, summary.TotalPossible, new Ember.Core.Localization.Texts(user.Language, Ember.Core.Localization.Texts.CoreResources)) : ("", "");
            return Results.Ok(new WeeklyDto(summary.TotalDone, summary.TotalPossible, PlainText(headline), PlainText(footer),
                summary.Habits.Select(h => new WeeklyHabitDto(h.Habit.Id, h.Habit.Name, h.Done, h.Possible,
                    h.Habit.FrequencyType != FrequencyType.Weekly ? (int?)h.CurrentStreak : null)).ToList()));
        }).Produces<WeeklyDto>();

        api.MapGet("/stats/days", async (string? from, string? to, ClaimsPrincipal principal, HabitService habits, UserSettingsService settings) =>
        {
            var userId = principal.UserId();
            var today = await settings.GetLocalTodayAsync(userId);
            var (start, end, errors) = Formats.DayRange(from, to, today, defaultDays: Formats.MaxRangeDays - 1);
            if (errors.Count > 0) return Problems.Validation(errors);

            return Results.Ok((await habits.GetDayStatsAsync(userId, start, end))
                .Select(day => new DayStatDto(day.Date, day.Scheduled, day.Done, day.Partial, day.ShowedUp)).ToList());
        }).Produces<List<DayStatDto>>();

        return api;
    }

    private static string PlainText(string discordMarkdown) => DiscordMarkdown().Replace(discordMarkdown, "");

    [GeneratedRegex(@"\*\*|__|~~|\|\||`")]
    private static partial Regex DiscordMarkdown();
}
