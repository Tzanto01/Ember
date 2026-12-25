using Ember.Bot.Discord.Messages;
using Ember.Bot.Notifications;

namespace Ember.Bot.Services;

/// <summary>The outcome of a DM send and, when delivered, the DM channel and message it created.</summary>
public sealed record SentDm(DeliveryOutcome Outcome, ulong ChannelId = 0, ulong MessageId = 0);

public interface IDiscordDmSender
{
    /// <summary>
    /// Whether the Discord client is logged in. Until it is, every send and edit fails, so jobs leave due Discord DMs, one-time asks and
    /// notices waiting instead of using them up.
    /// </summary>
    bool IsLoggedIn { get; }

    /// <summary>Sends <paramref name="card"/> as a DM. Users who can't receive DMs from Ember yield <see cref="DeliveryOutcome.Undeliverable"/> instead of an exception.</summary>
    Task<SentDm> SendAsync(ulong userId, Card card, CancellationToken cancellationToken = default);

    /// <summary>Folds the message to its first line and <paramref name="line"/>, without buttons (<see cref="SentMessage.Closed"/>). False when Discord refused or the message is gone.</summary>
    Task<bool> CloseMessageAsync(ulong channelId, ulong messageId, string line, CancellationToken cancellationToken = default);

    /// <summary>Deletes the message. False when Discord refused or the message is gone.</summary>
    Task<bool> DeleteMessageAsync(ulong channelId, ulong messageId, CancellationToken cancellationToken = default);
}
