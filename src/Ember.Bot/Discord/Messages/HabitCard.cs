using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// One habit with everything that can be changed about it here. A let-go habit's name, days and reminder are changed only in the app; its
/// card has "Made it today" and "I slipped" instead.
/// </summary>
internal sealed class HabitCard(Texts t, UserSettings settings, DateOnly today, Habit habit, bool several)
{
    private readonly TimeZoneInfo _tz = TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc;

    /// <summary>
    /// The user's habit, or null when it isn't theirs. Loads in a scope of its own, so it reads what is stored and never what an earlier write
    /// of the same interaction still has in memory.
    /// </summary>
    internal static async Task<HabitCard?> LoadAsync(Texts t, IServiceProvider services, Guid userId, Guid habitId)
    {
        await using var scope = services.CreateAsyncScope();
        var habits = scope.ServiceProvider.GetRequiredService<HabitService>();
        var settings = scope.ServiceProvider.GetRequiredService<UserSettingsService>();
        return await habits.GetHabitAsync(userId, habitId) is { } habit
            ? new(t, await settings.GetAsync(userId), await settings.GetLocalTodayAsync(userId), habit, await habits.CountHabitsAsync(userId) > 1)
            : null;
    }

    /// <summary>The card, with what the last tap did as <paramref name="news"/> and a button for the <paramref name="suggested"/> reminder time.</summary>
    internal Card Build(string? news = null, TimeOnly? suggested = null)
    {
        var card = Heading(news);
        if (habit.Kind == HabitKind.LetGo) AddLetGo(card);
        else AddBuild(card, suggested);
        AddPause(card.Divider());

        var buttons = new List<ButtonBuilder>();
        if (habit.Kind == HabitKind.Build)
        {
            if (HabitRules.IsOpenDaily(habit, today, _tz)) buttons.Add(Button("habit.card.skip", HabitActionIds.Skip(habit.Id, today)));
            buttons.Add(Button("habit.card.rename", HabitActionIds.Rename(habit.Id)));
            if (habit.ReminderTimes.Count > 0) buttons.Add(Button("habit.card.remove-reminder", ReminderIds.Clear(habit.Id)));
        }
        buttons.Add(Button("habit.card.progress", ProgressIds.Open(habit.Id)));
        buttons.Add(Button("habit.card.delete", HabitActionIds.Delete(habit.Id)));
        if (several) buttons.Add(Button("habit.card.all", HabitActionIds.All));
        return card.Divider().Buttons(buttons).Build();
    }

    /// <summary>The question before the habit is deleted.</summary>
    internal Card BuildDelete() => Heading().Text(t.Get("habit.delete.confirm")).Buttons(
        Button("habit.delete.confirm-button", HabitActionIds.DeleteConfirm(habit.Id)), Button("common.cancel", HabitActionIds.Open(habit.Id))).Build();

    /// <summary>How often the habit is due, one button per schedule this card can set.</summary>
    internal Card BuildSchedules() => Heading().Text(t.Get("freq.question")).Buttons(
    [
        Button("freq.button.daily", FrequencyIds.Daily(habit.Id)),
        .. Enumerable.Range(1, 6).Select(n => ButtonBuilder.CreateSecondaryButton(t.Format("freq.button.weekly", n), FrequencyIds.Weekly(habit.Id, n))),
        Button("freq.button.every-2-weeks", FrequencyIds.EveryWeeks(habit.Id, 2)),
        Button("freq.button.monthly", FrequencyIds.Monthly(habit.Id)),
        Button("freq.button.weekdays", FrequencyIds.Weekdays(habit.Id)),
        .. HabitRules.IsPeriodic(habit) ? [] : new[] { Button("freq.button.times", FrequencyIds.Times(habit.Id)) },
        Back(),
    ]).Small(t.Get("freq.more-on-web")).Build();

    /// <summary>The menu of weekdays.</summary>
    internal Card BuildWeekdays() => Heading().Text(t.Get("freq.days.question"))
        .Menu(new SelectMenuBuilder(FrequencyIds.Days(habit.Id), [.. ScheduleDayNames.All.Select(d => new SelectMenuOptionBuilder(HabitText.DayName(t, d), d))],
            t.Get("freq.days.placeholder"), maxValues: 6))
        .Buttons(Back()).Build();

    /// <summary>The menu of times a day.</summary>
    internal Card BuildTimes() => Heading().Text(t.Get("freq.times.question"))
        .Menu(new SelectMenuBuilder(FrequencyIds.TimesPerDay(habit.Id), [.. Enumerable.Range(1, Limits.TimesPerDay).Select(n => new SelectMenuOptionBuilder(
            n == 1 ? t.Get("freq.times.once") : t.Format("freq.times.option", n), n.ToString(System.Globalization.CultureInfo.InvariantCulture), isDefault: n == habit.TimesPerDay))]))
        .Buttons(Back()).Build();

    /// <summary>Before the first reminder of an account without a time zone.</summary>
    internal Card BuildTimezoneFirst() => Heading().Text(t.Get("reminder.need-timezone")).Buttons(
        Button("reminder.set-timezone", TimezoneIds.Open(habit.Id.ToString())), Button("reminder.on-utc", ReminderIds.Time(habit.Id)), Back()).Build();

    private EmberCard Heading(string? news = null) => new EmberCard(CardColors.For(settings.Theme)).Heading(habit.Name, news);

    private void AddBuild(EmberCard card, TimeOnly? suggested)
    {
        if (suggested is { } time)
            card.Buttons(ButtonBuilder.CreateSuccessButton(t.Format("habit.card.remind-at", HabitText.FormatTimes([time])), ReminderIds.Preset(habit.Id, time)));
        card.Row(t.Get("habit.card.schedule"), HabitText.FrequencyLabel(t, habit), Button("common.change", FrequencyIds.Menu(habit.Id)))
            .Row(t.Get("habit.card.reminder"), habit.ReminderTimes.Count == 0 ? t.Get("habit.card.no-reminder") : t.Format("habit.card.reminder-at", HabitText.FormatTimes(habit.ReminderTimes)),
                Button(habit.ReminderTimes.Count == 0 ? "habit.card.set-reminder" : "common.change", ReminderIds.Set(habit.Id)));
    }

    private void AddLetGo(EmberCard card)
    {
        var day = LetGoRules.DayOn(habit, today, _tz);
        var buttons = new List<ButtonBuilder>();
        if (day.State == LetGoDayState.Free)
            buttons.Add(day.MadeIt
                ? Button("today.undo-button", HabitActionIds.MadeIt(habit.Id, today, on: false))
                : ButtonBuilder.CreateSuccessButton(t.Get("habit.letgo.made-it-button"), HabitActionIds.MadeIt(habit.Id, today, on: true)));
        buttons.Add(Button("habit.letgo.slip-button", HabitActionIds.Slip(habit.Id, today)));
        card.Text(HabitText.DaysFreeText(t, LetGoRules.StatsOn(habit, today, _tz).DaysFree)).Buttons(buttons).Small(t.Get("habit.letgo.web-only"));
    }

    private void AddPause(EmberCard card)
    {
        if (HabitRules.IsPausedOn(habit, today))
            card.Row(t.Get("habit.card.pause"), t.Format("habit.card.paused", habit.PausedUntil!.Value.ToString(t.Get("date.month-day"), t.Culture)),
                Button("habit.pause.resume-button", HabitActionIds.Pause(habit.Id, "resume")));
        else
            card.Row(t.Get("habit.card.pause"), t.Get("habit.card.pause-hint")).Buttons(Button("habit.pause.today", HabitActionIds.Pause(habit.Id, "today")),
                Button("habit.pause.3days", HabitActionIds.Pause(habit.Id, "3days")), Button("habit.pause.1week", HabitActionIds.Pause(habit.Id, "1week")));
    }

    private ButtonBuilder Back() => Button("common.back", HabitActionIds.Open(habit.Id));

    private ButtonBuilder Button(string key, string id) => ButtonBuilder.CreateSecondaryButton(t.Get(key), id);
}
