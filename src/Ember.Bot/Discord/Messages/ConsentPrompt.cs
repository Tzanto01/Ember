using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Core.Localization;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;

namespace Ember.Bot.Discord.Messages;

/// <summary>The health-data consent prompt (<see cref="ConsentIds"/>) and the answer to declining it.</summary>
internal static class ConsentPrompt
{
    internal const string PolicyUrlKey = "Ember:PrivacyPolicyUrl";

    /// <summary>
    /// The question with its two answers. With <paramref name="deletion"/>, the notice of when Ember deletes the user's data, that comes
    /// first and the card is about it.
    /// </summary>
    internal static Card Prompt(Texts t, Color edge, IConfiguration config, ulong userId, string? deletion = null)
    {
        var card = new EmberCard(edge).Heading(t.Get(deletion is null ? "consent.title" : "consent.deletion-title"), deletion);
        if (deletion is not null) card.Divider();
        card.Text(t.Get("consent.body"));
        if (config[PolicyUrlKey] is { Length: > 0 } url) card.Text(t.Format("consent.policy-link", url));
        return card.Buttons(
            ButtonBuilder.CreateSuccessButton(t.Get("consent.agree"), ConsentIds.Agree(userId)),
            ButtonBuilder.CreateSecondaryButton(t.Get("consent.decline"), ConsentIds.Decline(userId))).Build();
    }

    /// <summary>Answers the interaction with the consent prompt and notes that it was shown today.</summary>
    internal static async Task RespondAsync(IInteractionContext context, IConfiguration config, HabitService habits, ConsentService consent)
    {
        var t = await BotTexts.ForAsync(habits, context.Interaction);
        var card = Prompt(t, await CardColors.ForAsync(habits, context.User.Id), config, context.User.Id);
        await context.Interaction.RespondAsync(components: card.Components, allowedMentions: AllowedMentions.None, ephemeral: true);
        await consent.MarkConsentPromptedAsync(await habits.FindDiscordUserAsync(context.User.Id));
    }

    /// <summary>
    /// The answer to "No thanks": <c>consent.declined</c>, or for a user whose consent was already withdrawn (<paramref name="withdrawn"/>),
    /// <c>privacy.withdraw.done</c> with the deletion day (<see cref="ConsentService.DeletionDueUtc"/>) in <paramref name="tz"/>.
    /// </summary>
    internal static string DeclinedText(Texts t, (DateTime WithdrawnAt, DateTime? ReminderSentAt)? withdrawn, TimeZoneInfo tz)
        => withdrawn is { } w
            ? t.Format("privacy.withdraw.done", DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(
                    DateTime.SpecifyKind(ConsentService.DeletionDueUtc(w.WithdrawnAt, w.ReminderSentAt), DateTimeKind.Utc), tz))
                .ToString(t.Get("date.full"), t.Culture))
            : t.Get("consent.declined");
}
