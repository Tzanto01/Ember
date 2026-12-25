using Discord;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;
using DayMark = Ember.Bot.Discord.Art.DayMark;

namespace Ember.Bot.Discord.Messages;

/// <summary>What the last tap did, shown on the card it answers with: a line above the day's status, and the check-in it can take back.</summary>
internal sealed record TodayNews(string? Text = null, Guid? Undo = null);

/// <summary>
/// The <c>/today</c> card: the habits that are for today, by the web app's Today rules (<see cref="WidgetDays.HabitsFor"/>), then the let-go
/// habits (<see cref="WidgetDays.LetGoHabits"/>), one button each. Slips and made-it days of <paramref name="habits"/> are loaded, and their
/// logs of today's longest period, or all of them when the account shows streaks.
/// </summary>
internal sealed class TodayCard(Texts t, DayMarks marks, UserSettings settings, DateOnly today, IReadOnlyList<Habit> habits,
    IReadOnlyList<Routine> routines, IReadOnlySet<DateOnly> lowDays, string? webOrigin)
{
    /// <summary>The longest part of a routine's name a row shows, so a full page stays inside a message's text limit.</summary>
    private const int MaxRoutineName = 30;

    private readonly TimeZoneInfo _tz = TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc;
    private readonly bool _lowDay = lowDays.Contains(today);

    /// <summary>
    /// Loads everything the card shows in a scope of its own, so it reads what is stored and never what an earlier write of the same
    /// interaction still has in memory.
    /// </summary>
    internal static async Task<TodayCard> LoadAsync(Texts t, IServiceProvider services, Guid userId, string? webOrigin)
    {
        await using var scope = services.CreateAsyncScope();
        var habits = scope.ServiceProvider.GetRequiredService<HabitService>();
        var service = scope.ServiceProvider.GetRequiredService<UserSettingsService>();
        var settings = await service.GetAsync(userId);
        var today = await service.GetLocalTodayAsync(userId);
        return new(t, services.GetRequiredService<DayMarks>(), settings, today,
            await habits.GetHabitsAsync(userId, settings.ShowStreaks ? default : HabitRules.PeriodLogsFrom(today)),
            await habits.GetRoutinesAsync(userId), await habits.GetLowDaysAsync(userId), webOrigin);
    }

    /// <summary>The user's local day the card shows.</summary>
    internal DateOnly Today => today;

    /// <summary>The user's habits, the ones that aren't for today included.</summary>
    internal IReadOnlyList<Habit> Habits => habits;

    /// <summary>The habits on the card, in its order.</summary>
    internal IReadOnlyList<Habit> Rows { get; } =
    [
        .. WidgetDays.HabitsFor(habits, routines, settings.TodayOrder, today, today, TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc),
        .. WidgetDays.LetGoHabits(habits, settings.TodayOrder).Where(h => !HabitRules.IsPausedOn(h, today)),
    ];

    /// <summary>The page <paramref name="habitId"/> is on, the first one for a habit that isn't on the card.</summary>
    internal int PageOf(Guid habitId) => Math.Max(0, Rows.ToList().FindIndex(h => h.Id == habitId)) / EmberCard.RowsPerPage;

    /// <summary>Whether there is nothing left to log for the habit today.</summary>
    internal bool IsDone(Habit habit) => habit.Kind == HabitKind.LetGo
        ? LetGoRules.DayOn(habit, today, _tz) is not { State: LetGoDayState.Free, MadeIt: false }
        : LogOf(habit) is { } log && (log.Completed || log.Count >= habit.TimesPerDay);

    /// <summary>Today's check-ins of the habit; a day that counts as done has at least one.</summary>
    internal int CountOf(Habit habit) => CountOn(habit, today);

    /// <summary><see cref="CountOf"/> for any <paramref name="day"/>.</summary>
    internal static int CountOn(Habit habit, DateOnly day)
        => habit.Logs.FirstOrDefault(l => l.Date == day) is { } log ? Math.Clamp(log.Count, log.Completed ? 1 : 0, habit.TimesPerDay) : 0;

    /// <summary>Page <paramref name="page"/> (from 0, clamped to the last one).</summary>
    internal Card Build(int page = 0, TodayNews? news = null)
    {
        (page, var pages) = PageButtons.Clamp(page, Rows.Count, EmberCard.RowsPerPage);
        var shown = Rows.Skip(page * EmberCard.RowsPerPage).Take(EmberCard.RowsPerPage).ToList();

        var status = pages > 1 ? $"{Status()} · {t.Format("today.page", page + 1, pages)}" : Status();
        var card = new EmberCard(CardColors.For(settings.Theme))
            .Heading(t.Get("today.title"), news?.Text is { } text ? $"{text}\n{status}" : status, Fire());
        if (shown.Count > 0) card.Divider();
        else card.Text(t.Get(habits.Count == 0 ? "today.empty" : "today.nothing-planned"));

        foreach (var habit in shown)
        {
            if (habit.Kind == HabitKind.LetGo) AddLetGoRow(card, habit, page);
            else AddRow(card, habit, page);
        }
        if (SlipMenu(shown, page) is { } slips) card.Menu(slips);

        return card.Buttons(Footer(page, pages, news?.Undo)).Build();
    }

    private void AddRow(EmberCard card, Habit habit, int page)
    {
        var count = CountOf(habit);
        var done = IsDone(habit);
        var mark = done ? DayMark.Done : count > 0 ? DayMark.Partly : _lowDay ? DayMark.Low : DayMark.Open;
        var button = done
            ? ButtonBuilder.CreateSecondaryButton(t.Get("today.undo-button"), TodayIds.Count(habit.Id, today, count, count - 1, page))
            : ButtonBuilder.CreateSuccessButton(t.Get("today.done-button"), TodayIds.Count(habit.Id, today, count, count + 1, page));
        card.Row(habit.Name, Detail(habit, count), button, marks.Text(mark));
    }

    private string? Detail(Habit habit, int count)
    {
        var parts = new List<string>();
        if (habit.TimesPerDay > 1) parts.Add(t.Format("today.count", count, habit.TimesPerDay));
        if (HabitRules.IsPeriodic(habit)) parts.Add(HabitText.PeriodProgressText(t, habit, today));
        else if (settings.ShowStreaks && HabitRules.ConsecutiveStreak(habit, today, settings.GraceDaysPerWeek, lowDays).streak is > 0 and var streak)
            parts.Add(HabitText.StreakText(t, streak));
        if (count == 0 && _lowDay) parts.Add(t.Get("today.resting"));
        if (habit.RoutineId is { } id && routines.FirstOrDefault(r => r.Id == id) is { } routine)
            parts.Add(EmberCard.Plain(HabitText.Shortened(routine.Name, MaxRoutineName)));
        return parts.Count == 0 ? null : string.Join(" · ", parts);
    }

    private void AddLetGoRow(EmberCard card, Habit habit, int page)
    {
        var day = LetGoRules.DayOn(habit, today, _tz);
        var free = LetGoRules.StatsOn(habit, today, _tz).DaysFree;
        var detail = free == 0 ? t.Get("today.letgo.zero") : HabitText.DaysFreeText(t, free);
        var mark = marks.Text(day.MadeIt ? DayMark.Done : day.State == LetGoDayState.Free ? DayMark.Without : DayMark.Open);
        if (day.State != LetGoDayState.Free)
        {
            card.Row(habit.Name, detail, mark);
            return;
        }
        card.Row(habit.Name, detail, day.MadeIt
            ? ButtonBuilder.CreateSecondaryButton(t.Get("today.undo-button"), TodayIds.MadeIt(habit.Id, today, on: false, page))
            : ButtonBuilder.CreateSuccessButton(t.Get("habit.letgo.made-it-button"), TodayIds.MadeIt(habit.Id, today, on: true, page)), mark);
    }

    private SelectMenuBuilder? SlipMenu(IEnumerable<Habit> shown, int page)
    {
        var options = shown.Where(h => h.Kind == HabitKind.LetGo)
            .Select(h => new SelectMenuOptionBuilder(HabitText.Shortened(h.Name, SelectMenuOptionBuilder.MaxSelectLabelLength), h.Id.ToString()))
            .ToList();
        return options.Count == 0 ? null : new SelectMenuBuilder(TodayIds.Slip(today, page), options, t.Get("today.slip-menu"));
    }

    /// <summary>Undo for a check-in whose row has none (a part of the day's count, or a habit that isn't for today), paging and the ways on. At most six buttons: a full page of <see cref="EmberCard.RowsPerPage"/> rows with the slip menu leaves no room for more.</summary>
    private List<ButtonBuilder> Footer(int page, int pages, Guid? undo)
    {
        var buttons = new List<ButtonBuilder>();
        if (undo is { } id && habits.FirstOrDefault(h => h.Id == id) is { } habit && CountOf(habit) is > 0 and var count
            && !(IsDone(habit) && Rows.Contains(habit)))
            buttons.Add(ButtonBuilder.CreateSecondaryButton(
                HabitText.Shortened(t.Format("today.undo-button.named", habit.Name), ButtonBuilder.MaxButtonLabelLength), TodayIds.Count(id, today, count, count - 1, page)));
        if (pages > 1)
        {
            buttons.Add(ButtonBuilder.CreateSecondaryButton(t.Get("common.page.back"), TodayIds.Page(Math.Max(page - 1, 0))).WithDisabled(page == 0));
            buttons.Add(ButtonBuilder.CreateSecondaryButton(t.Get("common.page.next"), TodayIds.Page(Math.Min(page + 1, pages - 1))).WithDisabled(page == pages - 1));
        }
        if (habits.Count > 0)
            buttons.Add(ButtonBuilder.CreateSecondaryButton(t.Get(_lowDay ? "today.low-button.clear" : "today.low-button"), TodayIds.LowDay(today, !_lowDay, page)));
        buttons.Add(ButtonBuilder.CreateSecondaryButton(t.Get("moment.door"), MomentIds.Start));
        if (webOrigin is not null) buttons.Add(ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), $"{webOrigin}/today"));
        return buttons;
    }

    private int CheckedIn => habits.Count(h => h.Kind == HabitKind.Build && CountOf(h) > 0);

    /// <summary>The web app's rule: something is done, and nothing due today is still open (a low day leaves nothing due).</summary>
    private bool AllDone
    {
        get
        {
            var build = habits.Where(h => h.Kind == HabitKind.Build).ToList();
            return build.Any(IsDone) && (_lowDay || build.All(h => HabitRules.DayOn(h, today, today, _tz, lowDays).State is var state
                && (state is DayState.Done or DayState.Offday or DayState.Paused or DayState.BeforeStart || HabitRules.IsPeriodic(h) && state == DayState.Pending)));
        }
    }

    private FireState Fire() => CheckedIn > 0 ? AllDone ? FireState.Full : FireState.Kindled : _lowDay ? FireState.Banked : FireState.Embers;

    private string Status() => CheckedIn > 0 ? AllDone ? t.Get("today.status.all-done") : t.Format("today.status.count", CheckedIn)
        : t.Get(_lowDay ? "today.status.resting" : "today.status.none");

    private HabitLog? LogOf(Habit habit) => habit.Logs.FirstOrDefault(l => l.Date == today);
}
