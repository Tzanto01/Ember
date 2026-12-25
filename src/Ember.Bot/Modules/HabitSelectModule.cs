using Discord;
using Discord.Interactions;
using Discord.Net;
using Discord.WebSocket;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Bot.Modules;

/// <summary>
/// Handles habit:select:{action} select menus produced by HabitModule commands.
/// Routes to the appropriate follow-up buttons, modals, or immediate actions.
/// </summary>
public class HabitSelectModule : InteractionModuleBase<SocketInteractionContext>
{
    private readonly HabitService _habits;
    private readonly UserSettingsService _settings;
    private readonly DayMarks _marks;

    public HabitSelectModule(HabitService habits, UserSettingsService settings, DayMarks marks)
    {
        _habits = habits;
        _settings = settings;
        _marks = marks;
    }

    // ── habit:select:{action}:{part}: the picker's menus past its first 25 habits pick the same way ──

    [ComponentInteraction(HabitIds.SelectCheckIn + HabitIds.More)]
    public Task OnSelectCheckinMoreAsync(string part, string[] values) => OnSelectCheckinAsync(values);

    [ComponentInteraction(HabitIds.SelectShare + HabitIds.More)]
    public Task OnSelectShareMoreAsync(string part, string[] values) => OnSelectShareAsync(values);

    [ComponentInteraction(HabitIds.SelectDelete + HabitIds.More)]
    public Task OnSelectDeleteMoreAsync(string part, string[] values) => OnSelectDeleteAsync(values);

    [ComponentInteraction(HabitIds.SelectEdit + HabitIds.More)]
    public Task OnSelectEditMoreAsync(string part, string[] values) => OnSelectEditAsync(values);

    [ComponentInteraction(HabitIds.SelectPause + HabitIds.More)]
    public Task OnSelectPauseMoreAsync(string part, string[] values) => OnSelectPauseAsync(values);

    [ComponentInteraction(HabitIds.SelectFrequency + HabitIds.More)]
    public Task OnSelectFrequencyMoreAsync(string part, string[] values) => OnSelectFrequencyAsync(values);

    // ── habit:select:checkin ──────────────────────────────────────────────────

    [ComponentInteraction(HabitIds.SelectCheckIn)]
    public async Task OnSelectCheckinAsync(string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(values[0], out var habitId)) { await BadIdAsync(t); return; }

        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }

        if (habit.Kind == HabitKind.LetGo)
        {
            var today = await _settings.GetLocalTodayAsync(userId);
            var tz = await _settings.GetTimeZoneAsync(userId);
            var daysFree = LetGoRules.StatsOn(habit, today, tz).DaysFree;
            await ((SocketMessageComponent)Context.Interaction)
                .UpdateAsync(m =>
                {
                    m.Content = t.Format("habit.letgo.question", habit.Name, HabitText.DaysFreeText(t, daysFree));
                    m.Components = LetGoButtons.Question(t, habit, LetGoRules.DayOn(habit, today, tz));
                });
            return;
        }

        var components = new ComponentBuilder()
            .WithButton(t.Get("habit.checkin.done-button"), HabitActionIds.CheckInDone(habitId), ButtonStyle.Success)
            .WithButton(ReminderDm.SkipLabel(t), HabitActionIds.CheckInSkip(habitId), ButtonStyle.Secondary)
            .Build();

        var progress = habit.TimesPerDay > 1
            ? " " + t.Format("habit.checkin.so-far", HabitText.DayMark(habit, await _settings.GetLocalTodayAsync(userId)))
            : "";
        await ((SocketMessageComponent)Context.Interaction)
            .UpdateAsync(m =>
            {
                m.Content = t.Format("habit.checkin.question", habit.Name) + progress;
                m.Components = components;
            });
    }

    // ── habit:select:share ────────────────────────────────────────────────────

    [ComponentInteraction(HabitIds.SelectShare)]
    public async Task OnSelectShareAsync(string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(values[0], out var habitId)) { await BadIdAsync(t); return; }

        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }

        var component = (SocketMessageComponent)Context.Interaction;
        var card = new ShareCard(t, _marks, await _settings.GetAsync(userId), await _settings.GetLocalTodayAsync(userId), await _habits.GetLowDaysAsync(userId))
            .Build(habit, Context.User.Username, picture: component.Permissions.AttachFiles);

        await component.DeferAsync();
        string reply;
        try
        {
            if (card.Files.Count == 0) await component.FollowupAsync(components: card.Components, allowedMentions: AllowedMentions.None);
            else await component.FollowupWithFilesAsync(card.Files, components: card.Components, allowedMentions: AllowedMentions.None);
            reply = t.Get("habit.share.posted");
        }
        catch (HttpException)
        {
            reply = t.Get("habit.share.failed");
        }
        finally
        {
            card.Release();
        }

        await component.ModifyOriginalResponseAsync(m =>
        {
            m.Content = reply;
            m.Components = new ComponentBuilder().Build();
        });
    }

    // ── habit:select:delete ───────────────────────────────────────────────────

    [ComponentInteraction(HabitIds.SelectDelete)]
    public async Task OnSelectDeleteAsync(string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(values[0], out var habitId)) { await BadIdAsync(t); return; }

        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }

        var components = new ComponentBuilder()
            .WithButton(t.Get("habit.delete.confirm-button"), HabitActionIds.DeleteConfirm(habitId), ButtonStyle.Danger)
            .WithButton(t.Get("common.cancel"), HabitActionIds.DeleteCancel, ButtonStyle.Secondary)
            .Build();

        await ((SocketMessageComponent)Context.Interaction)
            .UpdateAsync(m =>
            {
                m.Content = t.Format("habit.delete.confirm", habit.Name);
                m.Components = components;
            });
    }

    // ── habit:select:edit ─────────────────────────────────────────────────────

    [ComponentInteraction(HabitIds.SelectEdit)]
    public async Task OnSelectEditAsync(string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(values[0], out var habitId)) { await BadIdAsync(t); return; }

        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }
        if (habit.Kind == HabitKind.LetGo) { await LetGoWebOnlyAsync(t); return; }

        var components = new ComponentBuilder()
            .WithButton(t.Get("habit.edit.rename"), HabitActionIds.Rename(habitId), ButtonStyle.Primary, new Emoji("✏️"))
            .WithButton(t.Get("habit.edit.change-reminder"), ReminderIds.Set(habitId), ButtonStyle.Secondary, new Emoji("⏰"))
            .WithButton(t.Get("habit.edit.remove-reminder"), ReminderIds.Clear(habitId), ButtonStyle.Danger)
            .WithButton(t.Get("common.cancel"), ReminderIds.Cancel(habitId), ButtonStyle.Secondary)
            .Build();

        await ((SocketMessageComponent)Context.Interaction)
            .UpdateAsync(m =>
            {
                m.Content = t.Format("habit.edit.question", habit.Name);
                m.Components = components;
            });
    }

    // ── habit:select:pause ────────────────────────────────────────────────────

    [ComponentInteraction(HabitIds.SelectPause)]
    public async Task OnSelectPauseAsync(string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(values[0], out var habitId)) { await BadIdAsync(t); return; }

        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }

        var components = PauseComponents(t, habit, await _settings.GetLocalTodayAsync(userId));

        await ((SocketMessageComponent)Context.Interaction)
            .UpdateAsync(m =>
            {
                m.Content = t.Format("habit.pause.question", habit.Name);
                m.Components = components;
            });
    }

    /// <summary>
    /// The pause buttons (today, 3 days, 1 week), plus Resume while the habit is paused on the user's local <paramref name="today"/>
    /// (<see cref="HabitRules.IsPausedOn"/>), not before a pause that starts later.
    /// </summary>
    internal static MessageComponent PauseComponents(Texts t, Habit habit, DateOnly today)
    {
        var builder = new ComponentBuilder()
            .WithButton(t.Get("habit.pause.today"), HabitActionIds.Pause(habit.Id, "today"), ButtonStyle.Secondary)
            .WithButton(t.Get("habit.pause.3days"), HabitActionIds.Pause(habit.Id, "3days"), ButtonStyle.Secondary)
            .WithButton(t.Get("habit.pause.1week"), HabitActionIds.Pause(habit.Id, "1week"), ButtonStyle.Primary);

        if (HabitRules.IsPausedOn(habit, today))
            builder.WithButton(t.Get("habit.pause.resume-button"), HabitActionIds.Pause(habit.Id, "resume"), ButtonStyle.Success);
        return builder.Build();
    }

    // ── habit:select:frequency ────────────────────────────────────────────────

    [ComponentInteraction(HabitIds.SelectFrequency)]
    public async Task OnSelectFrequencyAsync(string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!HabitRef.TryParse(values[0], out var habitId)) { await BadIdAsync(t); return; }

        var habit = await _habits.GetHabitAsync(userId, habitId);
        if (habit is null) { await NotFoundAsync(t); return; }
        if (habit.Kind == HabitKind.LetGo) { await LetGoWebOnlyAsync(t); return; }

        var components = FrequencyMenu.Buttons(t, habitId);

        await ((SocketMessageComponent)Context.Interaction)
            .UpdateAsync(m =>
            {
                m.Content = FrequencyMenu.Question(t, habit.Name);
                m.Components = components;
            });
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private async Task BadIdAsync(Texts t) =>
        await RespondAsync(t.Get("common.retry.dash"), ephemeral: true);

    private async Task NotFoundAsync(Texts t) =>
        await RespondAsync(t.Get("common.not-found"), ephemeral: true);

    private async Task LetGoWebOnlyAsync(Texts t) =>
        await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
        {
            m.Content = HabitText.LetGoWebOnlyText(t);
            m.Components = new ComponentBuilder().Build();
        });
}
