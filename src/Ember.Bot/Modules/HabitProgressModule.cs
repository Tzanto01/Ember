using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Services;

namespace Ember.Bot.Modules;

/// <summary>The buttons of <c>/habit progress</c> (<see cref="ProgressCard"/>, <see cref="ProgressIds"/>). A day button takes the day one step along <see cref="CycleDayAsync"/>.</summary>
public class HabitProgressModule(IServiceProvider services) : HabitCardModule(services)
{
    [ComponentInteraction(ProgressIds.PagePattern)]
    public async Task OnPageAsync(int page)
    {
        var (t, userId) = await UserAsync();
        await UpdateAsync(await ProgressCard.StartAsync(t, Services, userId, page));
    }

    [ComponentInteraction(ProgressIds.OpenPattern)]
    public async Task OnOpenAsync(string habitId)
    {
        if (await HabitAsync(habitId) is var (t, userId, habit)) await ShowAsync(t, userId, habit.Id);
    }

    [ComponentInteraction(ProgressIds.DayPattern)]
    public Task OnDayAsync(string habitId, string day)
        => ChangeAsync(habitId, day, (userId, id, date) => CycleDayAsync(Habits, Settings, userId, id, date, Context.Guild?.Id));

    [ComponentInteraction(ProgressIds.LowPattern)]
    public Task OnLowDayAsync(string habitId, string[] values)
        => ChangeAsync(habitId, values[0], (userId, _, date) => ToggleLowDayAsync(Habits, userId, date));

    private async Task ChangeAsync(string habitId, string day, Func<Guid, Guid, DateOnly, Task<DayEditResult>> change)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        if (!TodayIds.TryParseDay(day, out var date)) { await AnswerAsync(t.Get("common.retry")); return; }
        switch (await change(userId, habit.Id, date))
        {
            case DayEditResult.Saved: await ShowAsync(t, userId, habit.Id); break;
            case DayEditResult.ConsentRequired: await AskConsentAsync(); break;
            case DayEditResult.BeforeHabitStart: await AnswerAsync(t.Get("progress.before-start")); break;
            case DayEditResult.InFuture: await AnswerAsync(t.Get("progress.in-future")); break;
            default: await AnswerAsync(t.Get("common.not-found")); break;
        }
    }

    private async Task ShowAsync(Texts t, Guid userId, Guid habitId)
    {
        if (await ProgressCard.OpenAsync(t, Services, userId, habitId) is { } card) await UpdateAsync(card);
        else await AnswerAsync(t.Get("common.not-found"));
    }

    /// <summary>Moves the day's log one step along not logged → one more check-in (until done) → not done → not logged.</summary>
    internal static async Task<DayEditResult> CycleDayAsync(HabitService habits, UserSettingsService settings, Guid userId, Guid habitId, DateOnly date, ulong? guildId)
    {
        var today = await settings.GetLocalTodayAsync(userId);
        if (date > today) return DayEditResult.InFuture;

        var days = await habits.GetHabitDaysAsync(userId, habitId, today.DayNumber - date.DayNumber + 1);
        if (days is null) return DayEditResult.HabitNotFound;

        return days[0].Completed switch
        {
            null => await habits.AddCheckInAsync(userId, habitId, date, guildId),
            true => await habits.CheckInAsync(userId, habitId, date, completed: false, guildId),
            false => await habits.ClearDayAsync(userId, habitId, date),
        };
    }

    /// <summary>Sets a low day on <paramref name="date"/>, or removes it when it is already one.</summary>
    internal static async Task<DayEditResult> ToggleLowDayAsync(HabitService habits, Guid userId, DateOnly date)
    {
        if (!(await habits.GetLowDaysAsync(userId)).Contains(date)) return await habits.SetLowDayAsync(userId, date);
        await habits.ClearLowDayAsync(userId, date);
        return DayEditResult.Saved;
    }
}
