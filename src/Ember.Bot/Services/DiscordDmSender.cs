using Discord;
using Discord.Net;
using Discord.WebSocket;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Notifications;

namespace Ember.Bot.Services;

public class DiscordDmSender : IDiscordDmSender
{
    private readonly DiscordSocketClient _client;

    public DiscordDmSender(DiscordSocketClient client)
    {
        _client = client;
    }

    public bool IsLoggedIn => _client.LoginState == LoginState.LoggedIn;

    public async Task<SentDm> SendAsync(ulong userId, Card card, CancellationToken cancellationToken = default)
    {
        var user = await _client.GetUserAsync(userId);
        if (user is null)
            return new SentDm(DeliveryOutcome.UserNotFound);

        try
        {
            var dm = await user.CreateDMChannelAsync();
            var message = card.Files.Count == 0
                ? await dm.SendMessageAsync(components: card.Components, allowedMentions: AllowedMentions.None)
                : await dm.SendFilesAsync(card.Files, components: card.Components, allowedMentions: AllowedMentions.None);
            return new SentDm(DeliveryOutcome.Delivered, dm.Id, message.Id);
        }
        catch (HttpException ex) when (ex.DiscordCode == DiscordErrorCode.CannotSendMessageToUser)
        {
            return new SentDm(DeliveryOutcome.Undeliverable);
        }
        finally
        {
            card.Release();
        }
    }

    public async Task<bool> CloseMessageAsync(ulong channelId, ulong messageId, string line, CancellationToken cancellationToken = default)
    {
        try
        {
            if (await _client.GetChannelAsync(channelId) is not IMessageChannel channel
                || await channel.GetMessageAsync(messageId) is not IUserMessage message)
                return false;

            var closed = SentMessage.Closed(message, line);
            await message.ModifyAsync(p => closed.ApplyTo(p, message));
            return true;
        }
        catch (HttpException)
        {
            return false;
        }
    }

    public async Task<bool> DeleteMessageAsync(ulong channelId, ulong messageId, CancellationToken cancellationToken = default)
    {
        try
        {
            if (await _client.GetChannelAsync(channelId) is not IMessageChannel channel) return false;
            await channel.DeleteMessageAsync(messageId);
            return true;
        }
        catch (HttpException)
        {
            return false;
        }
    }
}
