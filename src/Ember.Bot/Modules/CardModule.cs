using Discord;
using Discord.Interactions;
using Discord.WebSocket;
using Ember.Bot.Discord.Messages;

namespace Ember.Bot.Modules;

/// <summary>A module that answers with an <see cref="EmberCard"/>, visible only to the user.</summary>
public abstract class CardModule : InteractionModuleBase<SocketInteractionContext>
{
    /// <summary>Answers with <paramref name="card"/> as a new message.</summary>
    internal virtual async Task SendAsync(Card card)
    {
        try
        {
            if (card.Files.Count == 0)
                await RespondAsync(components: card.Components, allowedMentions: AllowedMentions.None, ephemeral: true);
            else
                await RespondWithFilesAsync(card.Files, components: card.Components, allowedMentions: AllowedMentions.None, ephemeral: true);
        }
        finally
        {
            foreach (var file in card.Files) file.Dispose();
        }
    }

    /// <summary>Turns the message whose button or menu was used into <paramref name="card"/>.</summary>
    internal virtual async Task UpdateAsync(Card card)
    {
        try
        {
            await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
            {
                m.Components = card.Components;
                m.Flags = MessageFlags.ComponentsV2;
                m.AllowedMentions = AllowedMentions.None;
                if (card.Files.Count > 0) m.Attachments = new(card.Files);
            });
        }
        finally
        {
            foreach (var file in card.Files) file.Dispose();
        }
    }
}
