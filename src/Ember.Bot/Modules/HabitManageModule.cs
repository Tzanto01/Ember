using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>
/// A habit's card (<see cref="HabitCard"/>): opening it, renaming, pausing, deleting, skipping today and a let-go habit's day. Every change
/// answers with the card as it is afterwards. The schedule is in <see cref="FrequencyModule"/>, the reminder in <see cref="ReminderSetupModule"/>.
/// </summary>
public class HabitManageModule(IServiceProvider services) : HabitCardModule(services)
{
    /// <summary>Where <c>/habit manage</c> starts: the picker, or with a single habit its card.</summary>
    internal static async Task<Card> StartAsync(Texts t, IServiceProvider services, Guid userId, string? news = null)
    {
        await using var scope = services.CreateAsyncScope();
        var habits = await scope.ServiceProvider.GetRequiredService<HabitService>().GetHabitsWithSlipsAsync(userId);
        var service = scope.ServiceProvider.GetRequiredService<UserSettingsService>();
        var settings = await service.GetAsync(userId);
        var today = await service.GetLocalTodayAsync(userId);
        return habits.Count switch
        {
            0 => EmberCard.Notice(CardColors.For(settings.Theme), news ?? t.Get("habit.none")),
            1 => new HabitCard(t, settings, today, habits[0], several: false).Build(news),
            _ => HabitPicker.Build(t, settings, today, habits, HabitIds.SelectManage, t.Get("habit.manage.question"), news),
        };
    }

    [ComponentInteraction(HabitActionIds.All)]
    public async Task OnAllAsync()
    {
        var (t, userId) = await UserAsync();
        await UpdateAsync(await StartAsync(t, Services, userId));
    }

    [ComponentInteraction(HabitIds.SelectManage)]
    public Task OnPickAsync(string[] values) => OnOpenAsync(values[0]);

    [ComponentInteraction(HabitIds.SelectManage + HabitIds.More)]
    public Task OnPickMoreAsync(string part, string[] values) => OnOpenAsync(values[0]);

    [ComponentInteraction(HabitActionIds.OpenPattern)]
    public async Task OnOpenAsync(string habitId)
    {
        if (await HabitAsync(habitId) is var (t, userId, habit)) await ShowHabitAsync(t, userId, habit.Id);
    }

    [ComponentInteraction(HabitActionIds.RenamePattern)]
    public async Task OnRenameAsync(string habitId)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, _, habit)) return;
        await RespondWithModalAsync(new ModalBuilder().WithTitle(t.Get("habit.rename.modal.title")).WithCustomId(HabitIds.RenameModal(habit.Id))
            .AddTextInput(t.Get("habit.rename.modal.label"), "habit_name", value: habit.Name, minLength: 1, maxLength: Limits.HabitNameLength, required: true)
            .Build());
    }

    [ModalInteraction(HabitIds.RenameModalPattern)]
    public async Task OnRenamedAsync(string habitId, HabitRenameModal form)
    {
        if (await HabitAsync(habitId, build: true) is not var (t, userId, habit)) return;
        var name = form.HabitName.Trim();
        if (name.Length == 0) { await AnswerAsync(t.Get("habit.rename.empty")); return; }

        var (result, _) = await Habits.EditHabitAsync(userId, habit.Id, newName: name, newReminderTime: null, clearReminder: false);
        if (result == HabitWriteResult.ConsentRequired) await AskConsentAsync();
        else await ShowHabitAsync(t, userId, habit.Id, t.Get("habit.rename.done"));
    }

    [ComponentInteraction(HabitActionIds.PausePattern)]
    public async Task OnPauseAsync(string habitId, string duration)
    {
        if (await HabitAsync(habitId) is not var (t, userId, habit)) return;
        var today = await Settings.GetLocalTodayAsync(userId);
        DateOnly? until = duration switch
        {
            "today" => today,
            "3days" => today.AddDays(2),
            "1week" => today.AddDays(6),
            _ => null,
        };
        if (until is null && duration != "resume") { await AnswerAsync(t.Get("common.retry")); return; }

        await Habits.PauseHabitAsync(userId, habit.Id, until);
        await ShowHabitAsync(t, userId, habit.Id, t.Get(until is null ? "habit.pause.resumed" : "habit.pause.done"));
    }

    [ComponentInteraction(HabitActionIds.DeletePattern)]
    public async Task OnDeleteAsync(string habitId)
    {
        if (await HabitAsync(habitId) is var (t, userId, habit) && await HabitCard.LoadAsync(t, Services, userId, habit.Id) is { } card)
            await UpdateAsync(card.BuildDelete());
    }

    [ComponentInteraction(HabitActionIds.DeleteConfirmPattern)]
    public async Task OnDeleteConfirmAsync(string habitId)
    {
        if (await HabitAsync(habitId) is not var (t, userId, habit)) return;
        await Habits.DeleteHabitAsync(userId, habit.Id);
        await UpdateAsync(await StartAsync(t, Services, userId, t.Format("habit.delete.done", EmberCard.Plain(habit.Name))));
    }

    [ComponentInteraction(HabitActionIds.SkipPattern)]
    public Task OnSkipAsync(string habitId, string day) => ChangeTodayAsync(habitId, day, async (t, userId, id, today) =>
        await Habits.SkipDayAsync(userId, id, today, Context.Guild?.Id) switch
        {
            DayEditResult.ConsentRequired => null,
            DayEditResult.Saved => t.Get("common.skipped-today"),
            _ => t.Get("common.retry"),
        });

    [ComponentInteraction(HabitActionIds.SlipPattern)]
    public Task OnSlipAsync(string habitId, string day) => ChangeTodayAsync(habitId, day, async (t, userId, id, today) =>
    {
        var result = await Habits.AddSlipAsync(userId, id, today);
        if (result == SlipResult.ConsentRequired) return null;
        if (result != SlipResult.Saved || await Habits.GetHabitAsync(userId, id) is not { } habit) return t.Get("common.retry");
        return HabitText.SlipNotedText(t, LetGoRules.StatsOn(habit, today, await Settings.GetTimeZoneAsync(userId)).LongestStretch);
    });

    [ComponentInteraction(HabitActionIds.MadeItPattern)]
    public Task OnMadeItAsync(string habitId, string day, string on) => ChangeTodayAsync(habitId, day, async (t, userId, id, today) =>
        await (TodayIds.IsOn(on) ? Habits.MarkMadeItAsync(userId, id, today) : Habits.RemoveMadeItAsync(userId, id, today)) switch
        {
            MadeItResult.ConsentRequired => null,
            MadeItResult.Saved => t.Get(TodayIds.IsOn(on) ? "habit.letgo.made-it.ack" : "habit.letgo.made-it.undone"),
            _ => t.Get("habit.letgo.made-it.not-free"),
        });

    /// <summary>
    /// Runs <paramref name="change"/> and shows the card with the news it gives. A card from an earlier <paramref name="day"/> changes nothing.
    /// A change that gives null needs the health-data consent, which is asked for.
    /// </summary>
    private async Task ChangeTodayAsync(string habitId, string day, Func<Texts, Guid, Guid, DateOnly, Task<string?>> change)
    {
        if (await HabitAsync(habitId) is not var (t, userId, habit)) return;
        var today = await Settings.GetLocalTodayAsync(userId);
        var news = TodayIds.IsDay(day, today) ? await change(t, userId, habit.Id, today) : t.Get("today.new-day");
        if (news is null) await AskConsentAsync();
        else await ShowHabitAsync(t, userId, habit.Id, news);
    }
}

public class HabitRenameModal : IModal
{
    public string Title => "Rename habit";

    [InputLabel("New name")]
    [ModalTextInput("habit_name")]
    public string HabitName { get; set; } = "";
}
