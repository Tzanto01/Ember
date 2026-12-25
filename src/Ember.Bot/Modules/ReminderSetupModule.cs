using System.Globalization;
using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>A habit's reminder (<see cref="ReminderIds"/>), one time a day; several times are set in the app only. A let-go habit's reminder is too.</summary>
public class ReminderSetupModule(IServiceProvider services) : HabitCardModule(services)
{
    private readonly ReminderService _reminders = services.GetRequiredService<ReminderService>();

    [ComponentInteraction(ReminderIds.SetPattern)]
    public async Task OnSetReminderAsync(string habitId)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        if (await Settings.HasTimezoneSetAsync(userId)) await RespondWithModalAsync(Form(t, habit));
        else if (await HabitCard.LoadAsync(t, Services, userId, habit.Id) is { } card) await UpdateAsync(card.BuildTimezoneFirst());
    }

    /// <summary>"I'm on UTC": the time form without asking for a time zone first.</summary>
    [ComponentInteraction(ReminderIds.TimePattern)]
    public async Task OnKeepUtcAsync(string habitId)
    {
        if (await HabitAsync(habitId, build: true) is var (t, _, habit)) await RespondWithModalAsync(Form(t, habit));
    }

    private static Modal Form(Texts t, Habit habit) => new ModalBuilder().WithTitle(t.Get("reminder.modal.title")).WithCustomId(ReminderIds.Modal(habit.Id))
        .AddTextInput(t.Get("reminder.modal.label"), "reminder_time", placeholder: t.Get("reminder.modal.placeholder"), minLength: 3, maxLength: 8, required: true)
        .Build();

    [ModalInteraction(ReminderIds.ModalPattern)]
    public async Task OnReminderModalAsync(string habitId, ReminderModal form)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        if (TryParseTime(form.ReminderTime, out var time)) await SetAsync(t, userId, habit, time);
        else await ShowHabitAsync(t, userId, habit.Id, t.Get("reminder.bad-time"));
    }

    /// <summary>The time a ready-made habit suggests.</summary>
    [ComponentInteraction(ReminderIds.PresetPattern)]
    public async Task OnPresetReminderAsync(string habitId, string hour, string minute)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        if (TimeOnly.TryParseExact($"{hour}:{minute}", "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var time)) await SetAsync(t, userId, habit, time);
        else await AnswerAsync(t.Get("common.retry"));
    }

    [ComponentInteraction(ReminderIds.ClearPattern)]
    public async Task OnClearReminderAsync(string habitId)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        await Habits.EditHabitAsync(userId, habit.Id, newName: null, newReminderTime: null, clearReminder: true);
        await ShowHabitAsync(t, userId, habit.Id, t.Get("reminder.removed"));
    }

    private async Task SetAsync(Texts t, Guid userId, Habit habit, TimeOnly time)
    {
        var replaced = habit.ReminderTimes.ToList();
        var (result, changed) = await Habits.EditHabitAsync(userId, habit.Id, newName: null, time, clearReminder: false);
        if (result == HabitWriteResult.ConsentRequired) { await AskConsentAsync(); return; }
        if (changed is null) { await AnswerAsync(t.Get("common.not-found")); return; }

        var discord = await _reminders.DefaultDiscordRemindersOnAsync(userId) ? "" : "\n" + t.Get("discordreminders.off");
        await ShowHabitAsync(t, userId, habit.Id, t.Format("reminder.set", ScheduleText(t, changed), HabitText.FormatTimes([time]))
            + ReminderDayHint(t, changed) + ReplacedText(t, replaced) + discord);
    }

    /// <summary>
    /// For a reminder set from Discord, which keeps one time: a note naming the earlier times it replaced, when there were several.
    /// </summary>
    internal static string ReplacedText(Texts t, IReadOnlyList<TimeOnly> replaced)
        => replaced.Count > 1
            ? "\n" + t.Format("reminder.replaced", HabitText.FormatTimes(replaced))
            : "";

    /// <summary>
    /// "every day", "on Mon, Wed" for a habit on set weekdays, or for a periodic habit its reminder days
    /// (<see cref="HabitRules.IsReminderDay"/>) until its period is done: every open day of the week, or its reminder weekday, for a
    /// weekly habit; its reminder weekday (Monday without one) for one due every few weeks; its day of the month (the 1st without
    /// one) for a monthly one.
    /// </summary>
    internal static string ScheduleText(Texts t, Habit habit)
    {
        if (habit.FrequencyType == FrequencyType.Weekdays)
            return t.Format("reminder.schedule.weekdays", string.Join(", ", ScheduleDayNames.ToNames(habit.Days.GetValueOrDefault())
                .Select(n => HabitText.DayName(t, n))));
        if (habit.FrequencyType == FrequencyType.Monthly)
        {
            var day = habit.ReminderDay ?? 1;
            return t.Format(day > 28 ? "reminder.schedule.monthly.late" : "reminder.schedule.monthly", HabitText.DayOfMonth(t, day));
        }
        if (!HabitRules.IsPeriodic(habit)) return t.Get("reminder.schedule.daily");

        var weekday = t.Culture.DateTimeFormat.GetDayName((DayOfWeek)((habit.ReminderDay ?? 1) % 7));
        if (!HabitRules.IsEveryWeek(habit)) return t.Format("reminder.schedule.weeks", weekday, habit.PeriodWeeks);
        var target = HabitRules.PeriodTarget(habit);
        return habit.ReminderDay is null
            ? t.Plural("reminder.schedule.weekly", target)
            : t.Plural("reminder.schedule.weekly-day", target, weekday);
    }

    /// <summary>For a periodic habit: a new line saying its reminder day is chosen in the web app. "" for other habits.</summary>
    internal static string ReminderDayHint(Texts t, Habit habit)
        => HabitRules.IsPeriodic(habit) ? "\n" + t.Get("reminder.day-on-web") : "";

    /// <summary>A reminder time typed as 24-hour (<c>21:30</c>, <c>9:05</c>) or 12-hour (<c>9pm</c>, <c>9:30 PM</c>) clock time.</summary>
    internal static bool TryParseTime(string input, out TimeOnly time)
        => TimeOnly.TryParseExact(input.Trim().ToUpperInvariant(), ["H:mm", "h:mmtt", "h:mm tt", "htt", "h tt"],
            CultureInfo.InvariantCulture, DateTimeStyles.None, out time);
}

public class ReminderModal : IModal
{
    public string Title => "Set a daily reminder";

    [InputLabel("What time? (your local time)")]
    [ModalTextInput("reminder_time", placeholder: "e.g. 09:00, 21:30 or 9pm")]
    public string ReminderTime { get; set; } = "";
}
