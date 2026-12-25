using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Core.Localization;

namespace Ember.Bot.Discord.Messages;

/// <summary>The notice that DM reminders were paused, with its "Try again" button (<see cref="DmRetryIds"/>).</summary>
internal static class DmRetryNotice
{
    internal static Card Notice(Texts t, Color edge, ulong userId) => EmberCard.Notice(edge, t.Get("dmretry.notice"),
        ButtonBuilder.CreateSecondaryButton(t.Get("dmretry.try-again"), DmRetryIds.Retry(userId)));
}
