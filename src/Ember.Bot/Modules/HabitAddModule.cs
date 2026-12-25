using Discord;
using Discord.Interactions;
using Ember.Bot.Discord;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.Logging;

namespace Ember.Bot.Modules;

/// <summary>The <c>/habit add</c> form and what follows a new habit: its card, a DM for the first one and the one-time streaks question.</summary>
public class HabitAddModule(IServiceProvider services, ILogger<HabitAddModule> logger) : HabitCardModule(services)
{
    /// <summary>The form's name field and ready-made list. "My own idea" is picked from the start, because Discord sends no value for a list left empty.</summary>
    internal static Modal Form(Texts t)
    {
        var ready = new SelectMenuBuilder().WithCustomId("habit_template").AddOption(t.Get("habit.add.modal.own"), HabitAddModal.Own, isDefault: true);
        foreach (var template in HabitTemplates.All)
            ready.AddOption(HabitText.TemplateName(t, template), template.Key, $"{HabitText.TemplateDescription(t, template)} · {(template.Frequency == HabitTemplates.FrequencyHint.Weekly
                ? t.Format("habit.freq.weekly", template.WeeklyTarget)
                : t.Get("habit.freq.daily"))}");

        return new ModalBuilder().WithTitle(t.Get("habit.add.modal.title")).WithCustomId(HabitIds.AddModal)
            .AddTextInput(t.Get("habit.add.modal.label"), "habit_name", placeholder: t.Get("habit.add.modal.placeholder"), maxLength: Limits.HabitNameLength, required: false)
            .AddSelectMenu(t.Get("habit.add.modal.ready"), ready, t.Get("habit.add.modal.ready-hint"))
            .Build();
    }

    [ModalInteraction(HabitIds.AddModal)]
    public async Task OnAddAsync(HabitAddModal form)
    {
        var (t, userId) = await UserAsync();
        var template = HabitTemplates.Find(form.Template);
        var name = form.HabitName?.Trim() is { Length: > 0 } typed ? typed : template is null ? "" : NameOf(t, template);
        if (name.Length == 0) { await AnswerAsync(t.Get("habit.add.empty")); return; }

        var (result, habit) = await Habits.AddHabitAsync(userId, name, reminderTime: null,
            template?.Frequency == HabitTemplates.FrequencyHint.Weekly ? FrequencyType.Weekly : FrequencyType.Daily, template?.WeeklyTarget ?? HabitRules.DefaultWeeklyTarget);
        if (result == HabitWriteResult.ConsentRequired) { await AskConsentAsync(); return; }
        if (result == HabitWriteResult.LimitReached) { await AnswerAsync(t.Format("habit.limit", Limits.HabitsPerUser)); return; }

        var suggested = await Settings.HasTimezoneSetAsync(userId) ? template?.SuggestedReminderTime : null;
        await SendAsync((await HabitCard.LoadAsync(t, Services, userId, habit!.Id))!.Build(t.Get("habit.add.started"), suggested));

        if (await Habits.CountHabitsAsync(userId) == 1) await WelcomeAsync(t, habit);
        await AskAboutStreaksAsync(t, userId);
    }

    /// <summary>The template's name without the emoji before it.</summary>
    private static string NameOf(Texts t, HabitTemplates.Template template)
    {
        var name = HabitText.TemplateName(t, template);
        return name[(name.IndexOf(' ') + 1)..].Trim();
    }

    private async Task WelcomeAsync(Texts t, Habit habit)
    {
        try
        {
            await SendDmAsync(new EmberCard(await CardColors.ForAsync(Habits, Context.User.Id))
                .Heading(t.Get("habit.welcome.title"), t.Format("habit.welcome.body", EmberCard.Plain(habit.Name)), FireState.Kindled).Build());
        }
        catch (Exception ex) when (DiscordFailures.IsRequestFailure(ex))
        {
            logger.LogDebug(ex, "Could not send the first-habit welcome DM for interaction {InteractionId}.", Context.Interaction.Id);
        }
    }

    /// <summary>Asks once whether to show streaks, when <see cref="UserSettingsService.NeedsStreaksQuestionAsync"/> says the account needs it.</summary>
    private async Task AskAboutStreaksAsync(Texts t, Guid userId)
    {
        if (!await Settings.NeedsStreaksQuestionAsync(userId)) return;
        var card = new EmberCard(await CardColors.ForAsync(Habits, Context.User.Id)).Heading(t.Get("habit.streaks-tip.title"), t.Get("habit.streaks-tip.question")).Buttons(
            ButtonBuilder.CreateSecondaryButton(t.Get("habit.streaks-tip.show"), TipIds.Streaks(show: true)),
            ButtonBuilder.CreateSecondaryButton(t.Get("habit.streaks-tip.not-for-me"), TipIds.Streaks(show: false))).Build();
        await FollowupAsync(components: card.Components, allowedMentions: AllowedMentions.None, ephemeral: true);
    }

    [ComponentInteraction(TipIds.StreaksPattern)]
    public async Task OnStreaksTipAsync(string state)
    {
        if (state is not ("on" or "off")) { await AnswerAsync((await UserAsync()).Texts.Get("common.retry")); return; }

        await Settings.UpdateAsync(await Habits.ResolveOrCreateDiscordUserAsync(Context.User.Id, Languages.FromLocale(Context.Interaction.UserLocale)),
            new SettingsChange(ShowStreaks: state == "on"));
        var (t, _) = await UserAsync();
        await UpdateAsync(EmberCard.Notice(SentMessage.EdgeOf(Clicked), t.Get(state == "on" ? "habit.streaks-tip.on" : "habit.streaks-tip.off")));
    }

    internal virtual async Task SendDmAsync(Card card)
    {
        try
        {
            var dm = await Context.User.CreateDMChannelAsync();
            await dm.SendFilesAsync(card.Files, components: card.Components, allowedMentions: AllowedMentions.None);
        }
        finally
        {
            card.Release();
        }
    }
}

public class HabitAddModal : IModal
{
    /// <summary>The value of "My own idea" in the ready-made list.</summary>
    internal const string Own = "own";

    public string Title => "Add a new habit";

    [InputLabel("Your habit")]
    [RequiredInput(false)]
    [ModalTextInput("habit_name")]
    public string? HabitName { get; set; }

    [InputLabel("Or a ready-made one")]
    [ModalSelectMenu("habit_template")]
    [ModalSelectMenuOption("My own idea", Own, isDefault: true)]
    public string Template { get; set; } = Own;
}
