using Discord;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using DayMark = Ember.Bot.Discord.Art.DayMark;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// The public card of one habit. Its "last 30 days" count the user's <paramref name="lowDays"/> as kept and its days show them exactly like
/// a kept day, so no viewer can tell them apart; a day without a check-in is an empty ring, whatever the reason. Only a daily or weekdays
/// habit has a streak, and only when the account shows streaks.
/// </summary>
internal sealed class ShareCard(Texts t, DayMarks marks, UserSettings settings, DateOnly today, IReadOnlySet<DateOnly> lowDays)
{
    private const int Days = 30, DaysPerLine = 10;

    private readonly TimeZoneInfo _tz = TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc;

    /// <summary>The card, with the campfire when <paramref name="picture"/>: not every channel takes files.</summary>
    internal Card Build(Habit habit, string username, bool picture)
    {
        var (title, stats) = Lines(habit);
        var card = new EmberCard(CardColors.For(settings.Theme)).Heading(habit.Name, HabitText.FrequencyLabel(t, habit), picture ? FireState.Kindled : null).Text(title);
        if (habit.Kind != HabitKind.LetGo) card.Text(string.Join('\n', DaysOf(habit).Chunk(DaysPerLine).Select(marks.Row)));
        return card.Text(stats).Small(t.Format("habit.share.footer", EmberCard.Plain(username))).Build();
    }

    private IEnumerable<DayMark> DaysOf(Habit habit)
    {
        var kept = HabitRules.KeptDays(habit, today, Days, HabitRules.IsPeriodic(habit) ? null : lowDays, _tz);
        return Enumerable.Range(0, Days).Select(i => today.AddDays(i - Days + 1))
            .Select(d => kept.Contains(d) ? DayMark.Done : HabitRules.IsScheduledOn(habit, d) ? DayMark.Open : DayMark.Rest);
    }

    private (string Title, string Stats) Lines(Habit habit)
    {
        if (habit.Kind == HabitKind.LetGo)
        {
            var stats = LetGoRules.StatsOn(habit, today, _tz);
            return ($"**{HabitText.DaysFreeText(t, stats.DaysFree)}**", t.Format("habit.letgo.share.stats", stats.LongestStretch, stats.FreeDaysThisMonth));
        }

        var total = habit.Logs.Count(l => l.Completed);
        if (HabitRules.IsEveryWeek(habit))
        {
            var (_, _, done, target) = HabitRules.PeriodProgress(habit, today);
            return (t.Format("habit.share.weekly.title", done, target),
                t.Format("habit.share.weekly.stats", HabitRules.FlexibleStreak(habit, today, 28, lowDays: null, TimeZoneInfo.Utc), total));
        }
        if (HabitRules.IsPeriodic(habit)) return (HabitText.PeriodProgressText(t, habit, today), t.Format("habit.share.period.stats", total));

        var last30 = HabitRules.FlexibleStreak(habit, today, Days, lowDays, _tz);
        if (!settings.ShowStreaks) return (t.Format("habit.share.flexible.title", last30), t.Format("habit.share.flexible.stats", last30, total));

        var (streak, graceUsed) = HabitRules.ConsecutiveStreak(habit, today, settings.GraceDaysPerWeek, lowDays);
        var grace = graceUsed > 0 ? " " + t.Plural("habit.progress.grace", graceUsed) : "";
        return (t.Format("habit.share.streak", streak) + grace,
            t.Format("habit.share.streak.stats", last30, HabitRules.BestStreak(habit, today, settings.GraceDaysPerWeek, lowDays), total));
    }
}
