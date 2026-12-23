using Discord;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using DayMark = Ember.Bot.Discord.Art.DayMark;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// The Sunday recap of the week ending <paramref name="weekEnd"/>. Discord refuses a message past 4000 characters and the user would
/// silently get no DM, so the lists have a length each and count what doesn't fit in an "and N more" line.
/// </summary>
internal sealed class WeekCard(Texts t, DayMarks marks, UserSettings settings, DateOnly weekEnd, string? webOrigin)
{
    /// <summary>The most characters of all habits together, with their days or as a plain list.</summary>
    private const int HabitsLength = 2600;

    /// <summary>The most characters of the let-go habits' lines.</summary>
    private const int LetGoLength = 800;

    /// <summary>
    /// The tone line, the habits with their seven days once anything was done, and the days free of the let-go habits. With more habits
    /// than fit with their days, a line each.
    /// </summary>
    internal Card Build(WeeklySummary.UserSummary summary)
    {
        var (headline, footer) = WeeklySummary.ToneLines(summary.TotalDone, summary.TotalPossible, t);
        var card = new EmberCard(CardColors.For(settings.Theme)).Heading(t.Get("weekly.title"), headline,
            summary.TotalDone == 0 ? FireState.Embers : summary.TotalDone >= summary.TotalPossible ? FireState.Full : FireState.Kindled);

        if (summary.TotalDone > 0) AddHabits(card.Divider(), summary.Habits);
        if (summary.LetGo.Count > 0)
        {
            var mark = marks.Text(DayMark.Without) + " ";
            card.Divider().Text(LineBudget.Join(t, summary.LetGo.Select(l => mark + WeeklySummary.LetGoLine(EmberCard.Plain(l.Habit.Name), l.DaysFree, t)).ToList(),
                LetGoLength, mark));
        }

        card.Small(footer);
        if (webOrigin is not null) card.Buttons(ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), $"{webOrigin}/today"));
        return card.Build();
    }

    private void AddHabits(EmberCard card, IReadOnlyList<WeeklySummary.HabitSummary> habits)
    {
        var rows = habits.Select(h => $"**{EmberCard.Plain(h.Habit.Name)}**\n{marks.Row(h.Days.Select(DayMarks.Of))}\n-# {Stats(h)}").ToList();
        if (rows.Count <= EmberCard.RowsPerPage && rows.Sum(r => r.Length) <= HabitsLength)
            foreach (var row in rows) card.Text(row);
        else
            card.Text(LineBudget.Join(t, habits.Select(h => $"**{EmberCard.Plain(h.Habit.Name)}** · {Stats(h)}").ToList(), HabitsLength));
    }

    /// <summary>
    /// The week's count, with the goal of a weekly habit, the progress in the period holding the last day for one due every few weeks or
    /// monthly, or the streak when the account shows streaks.
    /// </summary>
    private string Stats(WeeklySummary.HabitSummary h)
    {
        if (HabitRules.IsEveryWeek(h.Habit)) return t.Format("weekly.goal", h.Done, h.Possible, h.Habit.WeeklyTarget ?? HabitRules.DefaultWeeklyTarget);
        if (HabitRules.IsPeriodic(h.Habit)) return HabitText.PeriodProgressText(t, h.Habit, weekEnd);
        var count = $"**{h.Done}/{h.Possible}**";
        if (!settings.ShowStreaks || h.CurrentStreak == 0) return count;
        return $"{count} · {HabitText.StreakText(t, h.CurrentStreak)}{(h.GraceUsed > 0 ? " " + t.Plural("weekly.grace", h.GraceUsed) : "")}";
    }
}
