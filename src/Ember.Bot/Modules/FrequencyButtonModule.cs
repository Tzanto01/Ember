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

        var habit = await _habits.SetScheduleAsync(userId, habitId, FrequencyType.Weekly, target, null, 1);

        if (habit is null)
        {
            await NotFoundAsync(t);
            return;
        }

        await ((SocketMessageComponent)Context.Interaction)
            .UpdateAsync(m =>
            {
                m.Content = t.Format("freq.weekly-set", habit.Name, target);
                m.Components = new ComponentBuilder().Build();
            });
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

        await RespondAsync(t.Format("habit.frequency.question", habit.Name),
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
        if (habit.FrequencyType == FrequencyType.Weekly) { await WeeklyOnlyOnceAsync(t); return; }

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
        if (current.FrequencyType == FrequencyType.Weekly) { await WeeklyOnlyOnceAsync(t); return; }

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

    private async Task WeeklyOnlyOnceAsync(Texts t) =>
        await RespondAsync(t.Get("freq.times.weekly"), ephemeral: true);

    private async Task BadIdAsync(Texts t) =>
        await RespondAsync(t.Get("freq.retry"), ephemeral: true);

    private async Task NotFoundAsync(Texts t) =>
        await RespondAsync(t.Get("common.not-found"), ephemeral: true);
}
