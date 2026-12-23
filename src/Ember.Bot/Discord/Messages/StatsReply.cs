using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Bot.Discord.Messages;

/// <summary>The <c>/habit streak</c> stats, shared by the command, its streaks toggle (<see cref="HabitIds.Streaks"/>) and its page buttons (<see cref="HabitIds.StatsPage"/>).</summary>
internal static class StatsReply
{
    /// <summary>Habits per page, so one page stays inside an embed's size.</summary>
    internal const int PageSize = 6;

    /// <summary>
    /// Page <paramref name="page"/> (from 0, clamped to the last page) of the <c>/habit streak</c> stats as one embed, the button that
    /// flips <see cref="UserSettings.ShowStreaks"/> ("habit:streaks:on" / "habit:streaks:off"), and back and next on their own row once
    /// there is more than one page. With streaks off the stats have no streak lines. Null without habits.
    /// </summary>
    internal static async Task<(Embed Page, MessageComponent Components)?> RenderAsync(Texts t, HabitService service, UserSettingsService settings,
        Guid userId, int page = 0)
    {
        var habits = await service.GetHabitsAsync(userId);
        if (habits.Count == 0) return null;

        var grace = await settings.GetGraceDaysAsync(userId);
        var today = await settings.GetLocalTodayAsync(userId);
        var lowDays = await service.GetLowDaysAsync(userId);
        var tz = await settings.GetTimeZoneAsync(userId);
        var showStreaks = await settings.GetShowStreaksAsync(userId);

        (page, var pages) = PageButtons.Clamp(page, habits.Count, PageSize);
        var slice = habits.Skip(page * PageSize).Take(PageSize).ToList();

        var embed = new EmbedBuilder()
            .WithColor(0xF4845F)
            .WithTitle(pages > 1 ? t.Format("habit.stats.title.paged", page + 1, pages) : t.Get("habit.stats.title"));

        foreach (var h in slice)
            embed.AddField(
                $"{(h.Kind == HabitKind.LetGo ? "🌿" : "🔥")} {h.Name} _({HabitText.FrequencyLabel(t, h)})_",
                HabitStatsText(t, h, today, grace, lowDays, tz, showStreaks),
                inline: true);

        embed.WithFooter(showStreaks ? t.Format("habit.stats.footer.grace", grace) : t.Get("habit.stats.footer"));

        var components = new ComponentBuilder()
            .WithButton(t.Get(showStreaks ? "habit.stats.hide-streaks" : "habit.stats.show-streaks"), HabitIds.Streaks(show: !showStreaks), ButtonStyle.Secondary);
        return (embed.Build(), PageButtons.Add(components, t, page, pages, HabitIds.StatsPage).Build());
    }

    /// <summary>
    /// One habit's stats on the user's local <paramref name="today"/>: days free for a let-go habit, the week's progress for a weekly
    /// one, the period's progress and total for one due every few weeks or monthly, else the last 7 and 30 days with the streak only
    /// when <paramref name="showStreaks"/>.
    /// </summary>
    internal static string HabitStatsText(Texts t, Habit h, DateOnly today, int grace, IReadOnlySet<DateOnly> lowDays, TimeZoneInfo tz,
        bool showStreaks)
    {
        var total = h.Logs.Count(l => l.Completed);
        if (h.Kind == HabitKind.LetGo)
        {
            var stats = LetGoRules.StatsOn(h, today, tz);
            return t.Format("habit.letgo.stats", stats.DaysFree, stats.LongestStretch, stats.FreeDaysThisMonth);
        }
        if (HabitRules.IsEveryWeek(h))
        {
            var (_, _, done, target) = HabitRules.PeriodProgress(h, today);
            var last28 = HabitRules.FlexibleStreak(h, today, 28, lowDays: null, TimeZoneInfo.Utc);
            return t.Format("habit.stats.weekly", done, target, last28, total);
        }
        if (HabitRules.IsPeriodic(h))
            return t.Format("habit.stats.period", HabitText.PeriodProgressText(t, h, today), total);

        var last7 = HabitRules.FlexibleStreak(h, today, 7, lowDays, tz);
        var last30 = HabitRules.FlexibleStreak(h, today, 30, lowDays, tz);
        if (!showStreaks) return t.Format("habit.stats.flexible", last7, last30, total);

        var (streak, graceUsed) = HabitRules.ConsecutiveStreak(h, today, grace, lowDays);
        var best = HabitRules.BestStreak(h, today, grace, lowDays);
        var graceStr = graceUsed > 0 ? "\n" + t.Plural("habit.stats.grace-used", graceUsed) : "";
        return t.Format("habit.stats.streak", HabitText.StreakText(t, streak), graceStr, last7, last30, best, total);
    }
}
