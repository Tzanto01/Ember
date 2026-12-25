using System.Globalization;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Models;
using Ember.Core.Rules;

namespace Ember.Bot.Modules;

/// <summary>How often a habit is due (<see cref="FrequencyIds"/>): the choices on its card, and setting one. Every 3 or 4 weeks is set in the app only.</summary>
public class FrequencyModule(IServiceProvider services) : HabitCardModule(services)
{
    [ComponentInteraction(FrequencyIds.MenuPattern)]
    public Task ShowMenuAsync(string habitId) => ShowAsync(habitId, card => card.BuildSchedules());

    [ComponentInteraction(FrequencyIds.WeekdaysPattern)]
    public Task ShowWeekdaysAsync(string habitId) => ShowAsync(habitId, card => card.BuildWeekdays());

    [ComponentInteraction(FrequencyIds.TimesPattern)]
    public Task ShowTimesAsync(string habitId) => ShowAsync(habitId, card => card.BuildTimes());

    [ComponentInteraction(FrequencyIds.DailyPattern)]
    public Task SetDailyAsync(string habitId) => SetAsync(habitId, h => new(FrequencyType.Daily, TimesPerDay: h.TimesPerDay));

    [ComponentInteraction(FrequencyIds.WeeklyPattern)]
    public Task SetWeeklyTargetAsync(string habitId, string target)
        => SetAsync(habitId, _ => int.TryParse(target, out var n) && n is >= 1 and <= 6 ? new(FrequencyType.Weekly, WeeklyTarget: n) : null);

    [ComponentInteraction(FrequencyIds.EveryWeeksPattern)]
    public Task SetEveryWeeksAsync(string habitId, string weeks)
        => SetAsync(habitId, _ => int.TryParse(weeks, out var n) && n is >= 2 and <= Limits.PeriodWeeks ? new(FrequencyType.Weekly, PeriodWeeks: n) : null);

    [ComponentInteraction(FrequencyIds.MonthlyPattern)]
    public Task SetMonthlyAsync(string habitId) => SetAsync(habitId, _ => new(FrequencyType.Monthly));

    [ComponentInteraction(FrequencyIds.DaysPattern)]
    public Task SetWeekdaysAsync(string habitId, string[] values) => SetAsync(habitId, h =>
        values.Length is >= 1 and <= 6 && ScheduleDayNames.TryParse(values, out var days) ? new(FrequencyType.Weekdays, Days: days, TimesPerDay: h.TimesPerDay) : null);

    /// <summary>Only a daily or weekdays habit can be due several times a day.</summary>
    [ComponentInteraction(FrequencyIds.TimesPerDayPattern)]
    public Task SetTimesAsync(string habitId, string[] values) => SetAsync(habitId, h =>
        !HabitRules.IsPeriodic(h) && int.TryParse(values[0], CultureInfo.InvariantCulture, out var n) && n is >= 1 and <= Limits.TimesPerDay
            ? new(h.FrequencyType, Days: h.Days, TimesPerDay: n) : null);

    private sealed record Schedule(FrequencyType Type, int? WeeklyTarget = null, int? PeriodWeeks = null, ScheduleDays? Days = null, int TimesPerDay = 1);

    private async Task ShowAsync(string habitId, Func<HabitCard, Card> build)
    {
        if (await HabitAsync(habitId, build: true) is var (t, userId, habit) && await HabitCard.LoadAsync(t, Services, userId, habit.Id) is { } card)
            await UpdateAsync(build(card));
    }

    /// <summary>
    /// Sets the schedule <paramref name="choose"/> gives for the habit, null being one this card doesn't offer. The day its reminder comes on is
    /// kept while it stays weekly or stays monthly.
    /// </summary>
    private async Task SetAsync(string habitId, Func<Habit, Schedule?> choose)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        if (choose(habit) is not { } to) { await AnswerAsync(t.Get("common.retry")); return; }

        var reminderDay = habit.FrequencyType == to.Type && to.Type is FrequencyType.Weekly or FrequencyType.Monthly ? habit.ReminderDay : null;
        var changed = await Habits.SetScheduleAsync(userId, habit.Id, to.Type, to.WeeklyTarget, to.Days, to.TimesPerDay, to.PeriodWeeks, reminderDay);
        await ShowHabitAsync(t, userId, habit.Id, changed is null ? t.Get("common.retry") : t.Format("freq.set", HabitText.FrequencyLabel(t, changed)));
    }
}
