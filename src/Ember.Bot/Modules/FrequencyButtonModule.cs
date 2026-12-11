using System.Globalization;
using Discord;
using Discord.Interactions;
using Discord.WebSocket;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Bot.Modules;

/// <summary>
/// Handles the schedule components from <see cref="FrequencyMenu.Buttons"/>:
///   freq:menu:{habitId}          (button: shows the schedule buttons)
///   freq:weekly:{habitId}:{target}
///   freq:every:{habitId}:{weeks}  (once every 2 weeks; 3 and 4 are set in the web app)
///   freq:monthly:{habitId}
///   freq:weekdays:{habitId}      (button: shows the freq:days select)
///   freq:days:{habitId}          (select, 1–6 of mon…sun)
///   freq:times:{habitId}         (button: shows the freq:tpd select)
///   freq:tpd:{habitId}           (select, 1–10)
/// </summary>
public class FrequencyButtonModule : InteractionModuleBase<SocketInteractionContext>
{
    private readonly HabitService _habits;

    public FrequencyButtonModule(HabitService habits)
    {
        _habits = habits;
    }

    [ComponentInteraction(FrequencyIds.WeeklyPattern)]
    public async Task SetWeeklyTargetAsync(string habitIdStr, string targetStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId) || !int.TryParse(targetStr, out var target))
        {
            await BadIdAsync(t);
            return;
        }

        var current = await _habits.GetHabitAsync(userId, habitId);
        var habit = current is null ? null
            : await _habits.SetScheduleAsync(userId, habitId, FrequencyType.Weekly, target, null, 1,
                reminderDay: KeptReminderDay(current, FrequencyType.Weekly));

        if (habit is null)
        {
            await NotFoundAsync(t);
            return;
        }

        await DoneAsync(t.Format("freq.weekly-set", habit.Name, target));
    }

    [ComponentInteraction(FrequencyIds.EveryWeeksPattern)]
    public async Task SetEveryWeeksAsync(string habitIdStr, string weeksStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId) || !int.TryParse(weeksStr, out var weeks) || weeks is < 2 or > Limits.PeriodWeeks)
        {
            await BadIdAsync(t);
            return;
        }

        var current = await _habits.GetHabitAsync(userId, habitId);
        var habit = current is null ? null
            : await _habits.SetScheduleAsync(userId, habitId, FrequencyType.Weekly, null, null, 1, weeks,
                KeptReminderDay(current, FrequencyType.Weekly));
        if (habit is null) { await NotFoundAsync(t); return; }

        await DoneAsync(t.Format("freq.every-weeks-set", habit.Name, weeks));
    }

    [ComponentInteraction(FrequencyIds.MonthlyPattern)]
    public async Task SetMonthlyAsync(string habitIdStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId)) { await BadIdAsync(t); return; }

        var current = await _habits.GetHabitAsync(userId, habitId);
        var habit = current is null ? null
            : await _habits.SetScheduleAsync(userId, habitId, FrequencyType.Monthly, null, null, 1,
                reminderDay: KeptReminderDay(current, FrequencyType.Monthly));
        if (habit is null) { await NotFoundAsync(t); return; }

        await DoneAsync(t.Format("freq.monthly-set", habit.Name));
    }

    [ComponentInteraction(FrequencyIds.MenuPattern)]
    public async Task ShowMenuAsync(string habitIdStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId)) { await BadIdAsync(t); return; }
        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }
        if (habit.Kind == HabitKind.LetGo) { await RespondAsync(HabitText.LetGoWebOnlyText(t), ephemeral: true); return; }

        await RespondAsync(FrequencyMenu.Question(t, habit.Name),
            components: FrequencyMenu.Buttons(t, habitId), ephemeral: true);
    }

    [ComponentInteraction(FrequencyIds.WeekdaysPattern)]
    public async Task ShowWeekdaysAsync(string habitIdStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId)) { await BadIdAsync(t); return; }
        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }
        if (habit.Kind == HabitKind.LetGo) { await DoneAsync(HabitText.LetGoWebOnlyText(t)); return; }

        var menu = new SelectMenuBuilder()
            .WithCustomId(FrequencyIds.Days(habitId))
            .WithPlaceholder(t.Get("freq.days.placeholder"))
            .WithMinValues(1)
            .WithMaxValues(6);
        foreach (var name in ScheduleDayNames.All)
            menu.AddOption(HabitText.DayName(t, name), name);

        await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
        {
            m.Content = t.Format("freq.days.question", habit.Name);
            m.Components = new ComponentBuilder().WithSelectMenu(menu).Build();
        });
    }

    [ComponentInteraction(FrequencyIds.DaysPattern)]
    public async Task SetWeekdaysAsync(string habitIdStr, string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId) || values.Length is < 1 or > 6
            || !ScheduleDayNames.TryParse(values, out var days))
        {
            await BadIdAsync(t);
            return;
        }

        var current = await _habits.GetHabitAsync(userId, habitId);
        var habit = current is null ? null
            : await _habits.SetScheduleAsync(userId, habitId, FrequencyType.Weekdays, null, days, current.TimesPerDay);
        if (habit is null) { await NotFoundAsync(t); return; }

        await DoneAsync(t.Format("freq.days.set", habit.Name, HabitText.FrequencyLabel(t, habit)));
    }

    [ComponentInteraction(FrequencyIds.TimesPattern)]
    public async Task ShowTimesAsync(string habitIdStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId)) { await BadIdAsync(t); return; }
        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }
        if (habit.Kind == HabitKind.LetGo) { await DoneAsync(HabitText.LetGoWebOnlyText(t)); return; }
        if (HabitRules.IsPeriodic(habit)) { await PeriodicOnlyOnceAsync(t); return; }

        var menu = new SelectMenuBuilder()
            .WithCustomId(FrequencyIds.TimesPerDay(habitId))
            .WithPlaceholder(t.Get("freq.times.placeholder"))
            .WithMinValues(1)
            .WithMaxValues(1);
        for (var n = 1; n <= Limits.TimesPerDay; n++)
            menu.AddOption(n == 1 ? t.Get("freq.times.once") : t.Format("freq.times.option", n), n.ToString(CultureInfo.InvariantCulture), isDefault: n == habit.TimesPerDay);

        await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
        {
            m.Content = t.Format("freq.times.question", habit.Name);
            m.Components = new ComponentBuilder().WithSelectMenu(menu).Build();
        });
    }

    [ComponentInteraction(FrequencyIds.TimesPerDayPattern)]
    public async Task SetTimesAsync(string habitIdStr, string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(habitIdStr, out var habitId) || !int.TryParse(values[0], out var times)
            || times is < 1 or > Limits.TimesPerDay)
        {
            await BadIdAsync(t);
            return;
        }

        var current = await _habits.GetHabitAsync(userId, habitId);
        if (current is null) { await NotFoundAsync(t); return; }
        if (HabitRules.IsPeriodic(current)) { await PeriodicOnlyOnceAsync(t); return; }

        var habit = await _habits.SetScheduleAsync(userId, habitId, current.FrequencyType, null, current.Days, times);
        if (habit is null) { await NotFoundAsync(t); return; }

        await DoneAsync(times == 1
            ? t.Format("freq.times.once-set", habit.Name)
            : t.Format("freq.times.set", habit.Name, times));
    }

    private async Task DoneAsync(string text) =>
        await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
        {
            m.Content = text;
            m.Components = new ComponentBuilder().Build();
        });

    /// <summary>
    /// The habit's <see cref="Habit.ReminderDay"/> to keep when its schedule becomes <paramref name="type"/>: kept while it stays weekly or
    /// stays monthly, cleared on any other change.
    /// </summary>
    private static int? KeptReminderDay(Habit current, FrequencyType type)
        => current.FrequencyType == type ? current.ReminderDay : null;

    private async Task PeriodicOnlyOnceAsync(Texts t) =>
        await RespondAsync(t.Get("freq.times.weekly"), ephemeral: true);

    private async Task BadIdAsync(Texts t) =>
        await RespondAsync(t.Get("freq.retry"), ephemeral: true);

    private async Task NotFoundAsync(Texts t) =>
        await RespondAsync(t.Get("common.not-found"), ephemeral: true);
}
