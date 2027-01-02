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

/// <summary><c>/habit progress</c>: all habits with their stats, and one habit with its last <see cref="Days"/> days, which can be filled in or fixed.</summary>
internal sealed class ProgressCard(Texts t, DayMarks marks, UserSettings settings, DateOnly today, IReadOnlySet<DateOnly> lowDays)
{
    internal const int Days = 14;

    /// <summary>A day the user marked as not done, unlike one nothing was logged for.</summary>
    private const string NotDone = "➖";

    private readonly TimeZoneInfo _tz = TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc;

    /// <summary>Page <paramref name="page"/> of all habits, or with a single habit its days.</summary>
    internal static Task<Card> StartAsync(Texts t, IServiceProvider services, Guid userId, int page = 0) => InScopeAsync(t, services, userId, async (card, habits) =>
    {
        var all = await habits.GetHabitsAsync(userId);
        return all.Count == 1 ? await card.OfAsync(habits, userId, all[0], several: false) : card.BuildAll(all, page);
    });

    /// <summary>The user's habit with its days, or null when it isn't theirs.</summary>
    internal static Task<Card?> OpenAsync(Texts t, IServiceProvider services, Guid userId, Guid habitId) => InScopeAsync(t, services, userId, async (card, habits) =>
        await habits.GetHabitAsync(userId, habitId) is { } habit ? await card.OfAsync(habits, userId, habit, await habits.CountHabitsAsync(userId) > 1) : null);

    /// <summary>Loads in a scope of its own, so it reads what is stored and never what an earlier write of the same interaction still has in memory.</summary>
    private static async Task<T> InScopeAsync<T>(Texts t, IServiceProvider services, Guid userId, Func<ProgressCard, HabitService, Task<T>> build)
    {
        await using var scope = services.CreateAsyncScope();
        var habits = scope.ServiceProvider.GetRequiredService<HabitService>();
        var settings = scope.ServiceProvider.GetRequiredService<UserSettingsService>();
        return await build(new(t, services.GetRequiredService<DayMarks>(), await settings.GetAsync(userId), await settings.GetLocalTodayAsync(userId),
            await habits.GetLowDaysAsync(userId)), habits);
    }

    private async Task<Card> OfAsync(HabitService habits, Guid userId, Habit habit, bool several)
        => habit.Kind == HabitKind.LetGo ? BuildLetGo(habit, several) : BuildOne(habit, await habits.GetHabitDaysAsync(userId, habit.Id, Days) ?? [], several);

    /// <summary>A page of habits with today's mark, how often each is due and its stats.</summary>
    internal Card BuildAll(IReadOnlyList<Habit> habits, int page)
    {
        if (habits.Count == 0) return EmberCard.Notice(CardColors.For(settings.Theme), t.Get("habit.none"));

        (page, var pages) = PageButtons.Clamp(page, habits.Count, EmberCard.RowsPerPage);
        var card = new EmberCard(CardColors.For(settings.Theme))
            .Heading(t.Get("progress.title"), pages > 1 ? t.Format("today.page", page + 1, pages) : null).Divider();
        foreach (var habit in habits.Skip(page * EmberCard.RowsPerPage).Take(EmberCard.RowsPerPage))
            card.Row(habit.Name, $"{HabitText.FrequencyLabel(t, habit)} · {Stats(habit).Replace("\n", " · ")}",
                ButtonBuilder.CreateSecondaryButton(t.Get("progress.open"), ProgressIds.Open(habit.Id)), marks.Text(TodayOf(habit)));
        return card.Small(t.Get("progress.footer")).Buttons(PageButtons.For(t, page, pages, ProgressIds.Page)).Build();
    }

    /// <summary>A habit with a button per day, oldest first, and the low-day menu.</summary>
    internal Card BuildOne(Habit habit, IReadOnlyList<HabitDay> days, bool several)
    {
        var lowDayMenu = new SelectMenuBuilder(ProgressIds.Low(habit.Id), [.. days.Reverse().Select(d => new SelectMenuOptionBuilder(
            d.Date.ToString(t.Get("date.short"), t.Culture), TodayIds.Day(d.Date), lowDays.Contains(d.Date) ? t.Get("progress.low.marked") : null))], t.Get("progress.low.placeholder"));
        return Heading(habit).Divider()
            .Text(t.Format("progress.days", Days)).Buttons(days.Select(d => DayButton(habit, d))).Menu(lowDayMenu)
            .Small(t.Format("progress.legend", marks.Text(DayMark.Done), marks.Text(DayMark.Partly), marks.Text(DayMark.Open), NotDone, marks.Text(DayMark.Low), marks.Text(DayMark.Rest)))
            .Buttons(Footer(habit, several)).Build();
    }

    /// <summary>A let-go habit with its days as marks to look at; they are changed in the app.</summary>
    internal Card BuildLetGo(Habit habit, bool several) => Heading(habit).Divider()
        .Text(t.Format("progress.days", Days) + "\n" + marks.Row(Enumerable.Range(0, Days).Select(i => MarkOf(LetGoRules.DayOn(habit, today.AddDays(i + 1 - Days), _tz)))))
        .Small(t.Format("progress.legend.letgo", marks.Text(DayMark.Without), marks.Text(DayMark.Done), marks.Text(DayMark.Open), marks.Text(DayMark.Paused)))
        .Buttons(Footer(habit, several)).Build();

    private EmberCard Heading(Habit habit)
        => new EmberCard(CardColors.For(settings.Theme)).Heading(habit.Name, $"{HabitText.FrequencyLabel(t, habit)}\n{Stats(habit)}");

    private string Stats(Habit habit) => HabitText.StatsText(t, habit, today, settings.GraceDaysPerWeek, lowDays, _tz, settings.ShowStreaks);

    private ButtonBuilder DayButton(Habit habit, HabitDay day)
    {
        var date = day.Date.ToString(t.Get("date.button"), t.Culture);
        return ButtonBuilder.CreateSecondaryButton(habit.TimesPerDay > 1 && day.Count > 0 ? $"{date} · {day.Count}/{habit.TimesPerDay}" : date, ProgressIds.Day(habit.Id, day.Date),
            day.Completed == false ? new Emoji(NotDone) : marks.Emote(DayMarks.Of(day))).WithDisabled(day.State == DayState.BeforeStart);
    }

    private IEnumerable<ButtonBuilder> Footer(Habit habit, bool several)
    {
        if (several) yield return ButtonBuilder.CreateSecondaryButton(t.Get("habit.card.all"), ProgressIds.Page(0));
        yield return ButtonBuilder.CreateSecondaryButton(t.Get("progress.manage"), HabitActionIds.Open(habit.Id));
    }

    private DayMark TodayOf(Habit habit) => habit.Kind == HabitKind.LetGo ? MarkOf(LetGoRules.DayOn(habit, today, _tz))
        : DayMarks.Of(HabitRules.DayOn(habit, today, today, _tz, lowDays));

    private static DayMark MarkOf(LetGoDay day) => day switch
    {
        { MadeIt: true } => DayMark.Done,
        { State: LetGoDayState.Free } => DayMark.Without,
        { State: LetGoDayState.Paused } => DayMark.Paused,
        { State: LetGoDayState.BeforeStart } => DayMark.Rest,
        _ => DayMark.Open,
    };
}
