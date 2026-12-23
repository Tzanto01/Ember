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
using Microsoft.Extensions.Configuration;

namespace Ember.Bot.Modules;

[Group("habit", "Track your habits")]
public class HabitModule : InteractionModuleBase<SocketInteractionContext>
{
    private readonly HabitService _habits;
    private readonly ConsentService _consent;
    private readonly UserSettingsService _settings;
    private readonly IConfiguration _config;

    public HabitModule(HabitService habits, ConsentService consent, UserSettingsService settings, IConfiguration config)
    {
        _habits = habits;
        _consent = consent;
        _settings = settings;
        _config = config;
    }

    // ── Habit picker (shared by several commands) ─────────────────────────────

    /// <summary>
    /// The habit picker: one select menu per 25 habits, so every habit up to <see cref="Limits.HabitsPerUser"/> fits in Discord's five
    /// rows. The first menu has <paramref name="selectId"/>, the next ones <see cref="HabitIds.SelectMore"/>; with more than one menu
    /// each placeholder names the habits it holds by number. A let-go habit shows its days free, any other its frequency.
    /// </summary>
    internal static ComponentBuilder BuildHabitPicker(
        Texts t,
        IReadOnlyList<Habit> habits,
        string selectId,
        string placeholder,
        DateOnly today = default,
        TimeZoneInfo? tz = null)
    {
        var builder = new ComponentBuilder();
        var menus = habits.Chunk(SelectMenuBuilder.MaxOptionCount).Take(ComponentBuilder.MaxActionRowCount).ToList();
        for (var part = 0; part < menus.Count; part++)
        {
            var from = part * SelectMenuBuilder.MaxOptionCount + 1;
            var menu = new SelectMenuBuilder()
                .WithCustomId(part == 0 ? selectId : HabitIds.SelectMore(selectId, part + 1))
                .WithPlaceholder(menus.Count > 1 ? $"{placeholder} ({from}–{from + menus[part].Length - 1})" : placeholder)
                .WithMinValues(1)
                .WithMaxValues(1);

            foreach (var h in menus[part])
            {
                var label = h.Name.Length > SelectMenuOptionBuilder.MaxSelectLabelLength
                    ? h.Name[..SelectMenuOptionBuilder.MaxSelectLabelLength]
                    : h.Name;
                menu.AddOption(label, h.Id.ToString(), h.Kind == HabitKind.LetGo && tz is not null
                    ? HabitText.DaysFreeText(t, LetGoRules.StatsOn(h, today, tz).DaysFree)
                    : HabitText.FrequencyLabel(t, h));
            }

            builder.WithSelectMenu(menu, row: part);
        }

        return builder;
    }

    /// <summary><see cref="BuildHabitPicker"/> for the user of this interaction, with days free on let-go habits.</summary>
    private async Task<MessageComponent> HabitPickerAsync(Texts t, Guid userId, IReadOnlyList<Habit> habits, string selectId, string placeholder)
        => BuildHabitPicker(t, habits, selectId, placeholder,
            await _settings.GetLocalTodayAsync(userId), await _settings.GetTimeZoneAsync(userId)).Build();

    /// <summary>Answers with <c>habit.limit</c> when the user has no room for another habit, before any form opens.</summary>
    private async Task<bool> RefusedAtLimitAsync(Texts t, Guid userId)
    {
        if (!await _habits.AtHabitLimitAsync(userId)) return false;
        await RespondAsync(t.Format("habit.limit", Limits.HabitsPerUser), ephemeral: true);
        return true;
    }

    // ── /habit add ────────────────────────────────────────────────────────────

    [SlashCommand("add", "Add a new habit to track")]
    public async Task AddAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!await _consent.HasHealthDataConsentAsync(userId))
        {
            await ConsentPrompt.RespondAsync(Context, _config, _habits, _consent);
            return;
        }
        if (await RefusedAtLimitAsync(t, userId)) return;

        var modal = new ModalBuilder()
            .WithTitle(t.Get("habit.add.modal.title"))
            .WithCustomId(HabitIds.AddModal)
            .AddTextInput(t.Get("habit.add.modal.label"), "habit_name",
                placeholder: t.Get("habit.add.modal.placeholder"),
                minLength: 1, maxLength: Limits.HabitNameLength, required: true)
            .Build();

        await RespondWithModalAsync(modal);
    }

    // ── /habit template ───────────────────────────────────────────────────────

    [SlashCommand("template", "Start a habit from a pre-built template")]
    public async Task TemplateAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!await _consent.HasHealthDataConsentAsync(userId))
        {
            await ConsentPrompt.RespondAsync(Context, _config, _habits, _consent);
            return;
        }
        if (await RefusedAtLimitAsync(t, userId)) return;

        var menu = new SelectMenuBuilder()
            .WithCustomId(HabitIds.TemplateSelect)
            .WithPlaceholder(t.Get("habit.template.placeholder"))
            .WithMinValues(1)
            .WithMaxValues(1);

        foreach (var template in HabitTemplates.All)
        {
            var freqHint = " · " + (template.Frequency == HabitTemplates.FrequencyHint.Weekly
                ? t.Format("habit.freq.weekly", template.WeeklyTarget)
                : t.Get("habit.freq.daily"));
            menu.AddOption(
                label: HabitText.TemplateName(t, template),
                value: template.Key,
                description: $"{HabitText.TemplateDescription(t, template)}{freqHint}");
        }

        var components = new ComponentBuilder().WithSelectMenu(menu).Build();

        await RespondAsync(
            t.Get("habit.template.prompt"),
            components: components,
            ephemeral: true);
    }

    // ── /habit list ───────────────────────────────────────────────────────────

    [SlashCommand("list", "See all your habits and their recent progress")]
    public async Task ListAsync()
    {
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (await ListReply.RenderAsync(t, _habits, _settings, await _habits.FindDiscordUserAsync(Context.User.Id), page: 0) is not { } reply)
        {
            await RespondAsync(t.Get("habit.none.start-both"), ephemeral: true);
            return;
        }

        await RespondAsync(embed: reply.Page, components: reply.Components, ephemeral: true);
    }

    // ── /habit checkin ────────────────────────────────────────────────────────

    [SlashCommand("checkin", "Log today's check-in for a habit")]
    public async Task CheckInAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.none.start"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectCheckIn, t.Get("habit.checkin.placeholder"));
        await RespondAsync(t.Get("habit.checkin.prompt"), components: components, ephemeral: true);
    }

    // ── /habit history ────────────────────────────────────────────────────────

    [SlashCommand("history", "See and fill in the last two weeks of a habit, and mark low days")]
    public async Task HistoryAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.none.start"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectHistory, t.Get("habit.history.placeholder"));
        await RespondAsync(t.Get("habit.history.prompt"), components: components, ephemeral: true);
    }

    // ── /habit streak ─────────────────────────────────────────────────────────

    [SlashCommand("streak", "See your personal habit stats")]
    public async Task StreakAsync()
    {
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (await StatsReply.RenderAsync(t, _habits, _settings, await _habits.FindDiscordUserAsync(Context.User.Id)) is not { } reply)
        {
            await RespondAsync(t.Get("habit.stats.none"), ephemeral: true);
            return;
        }

        await RespondAsync(embed: reply.Page, components: reply.Components, ephemeral: true);
    }

    // ── /habit share ──────────────────────────────────────────────────────────

    [SlashCommand("share", "Share a habit card publicly in this channel")]
    public async Task ShareAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.none.start"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectShare, t.Get("habit.share.prompt"));
        await RespondAsync(t.Get("habit.share.prompt"), components: components, ephemeral: true);
    }

    // ── /habit delete ─────────────────────────────────────────────────────────

    [SlashCommand("delete", "Remove a habit and stop tracking it")]
    public async Task DeleteAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.delete.none"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectDelete, t.Get("habit.delete.placeholder"));
        await RespondAsync(t.Get("habit.delete.prompt"), components: components, ephemeral: true);
    }

    // ── /habit edit ───────────────────────────────────────────────────────────

    [SlashCommand("edit", "Edit a habit's name or reminder time")]
    public async Task EditAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.edit.none"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectEdit, t.Get("habit.edit.prompt"));
        await RespondAsync(t.Get("habit.edit.prompt"), components: components, ephemeral: true);
    }

    // ── /habit frequency ──────────────────────────────────────────────────────

    [SlashCommand("frequency", "Change how often a habit needs to be done")]
    public async Task FrequencyAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.none"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectFrequency, t.Get("habit.frequency.placeholder"));
        await RespondAsync(t.Get("habit.frequency.prompt"), components: components, ephemeral: true);
    }

    // ── /habit pause ──────────────────────────────────────────────────────────

    [SlashCommand("pause", "Pause a habit temporarily — reminders stop while it's paused")]
    public async Task PauseAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var habits = await _habits.GetHabitsWithSlipsAsync(userId);

        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (habits.Count == 0)
        {
            await RespondAsync(t.Get("habit.pause.none"), ephemeral: true);
            return;
        }

        var components = await HabitPickerAsync(t, userId, habits, HabitIds.SelectPause, t.Get("habit.pause.prompt"));
        await RespondAsync(t.Get("habit.pause.prompt"), components: components, ephemeral: true);
    }

    // ── /habit grace ──────────────────────────────────────────────────────────

    [SlashCommand("grace", "Set how many flex days per week you get before a streak breaks")]
    public async Task GraceAsync()
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var current = await _settings.GetGraceDaysAsync(userId);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        var components = new ComponentBuilder()
            .WithButton(t.Get("habit.grace.strict"), HabitIds.Grace(0), current == 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .WithButton(t.Plural("habit.grace.button", 1), HabitIds.Grace(1), current == 1 ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .WithButton(t.Plural("habit.grace.button", 2), HabitIds.Grace(2), current == 2 ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .WithButton(t.Plural("habit.grace.button", 3), HabitIds.Grace(3), current == 3 ? ButtonStyle.Primary : ButtonStyle.Secondary)
            .Build();

        await RespondAsync(
            t.Plural("habit.grace.current", current),
            components: components,
            ephemeral: true);
    }

    // ── /habit second-reminder ────────────────────────────────────────────────

    [SlashCommand("second-reminder", "Get one more nudge after a reminder if you haven't checked in yet")]
    public async Task SecondReminderAsync([Summary("delay", "How long after a reminder")] SecondReminderDelay delay)
    {
        var minutes = (int)delay;
        await _settings.UpdateAsync(await _habits.ResolveOrCreateDiscordUserAsync(Context.User.Id, Languages.FromLocale(Context.Interaction.UserLocale)),
            new SettingsChange(SecondReminderMinutes: minutes));
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        await RespondAsync(minutes == 0
                ? t.Get("habit.second-reminder.off")
                : t.Format("habit.second-reminder.on", SecondReminderLabel(t, delay)),
            ephemeral: true);
    }

    private static string SecondReminderLabel(Texts t, SecondReminderDelay delay) => t.Get(delay switch
    {
        SecondReminderDelay.FifteenMinutes => "duration.15m",
        SecondReminderDelay.ThirtyMinutes => "duration.30m",
        SecondReminderDelay.OneHour => "duration.1h",
        _ => "duration.2h",
    });
}

/// <summary>The <c>/habit second-reminder</c> choices; each value is <see cref="UserSettings.SecondReminderMinutes"/>.</summary>
public enum SecondReminderDelay
{
    [ChoiceDisplay("Off")] Off = 0,
    [ChoiceDisplay("15 minutes")] FifteenMinutes = 15,
    [ChoiceDisplay("30 minutes")] ThirtyMinutes = 30,
    [ChoiceDisplay("1 hour")] OneHour = 60,
    [ChoiceDisplay("2 hours")] TwoHours = 120,
}
