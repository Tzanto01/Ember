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
            card.Release();
        }
    }

    /// <summary>The message whose button or menu was used, also when that opened the form this interaction submits.</summary>
    internal virtual IMessage Clicked => Context.Interaction is SocketModal form ? form.Message : ((SocketMessageComponent)Context.Interaction).Message;

    /// <summary>Turns <see cref="Clicked"/> into <paramref name="card"/>.</summary>
    internal virtual async Task UpdateAsync(Card card)
    {
        void Apply(MessageProperties message) => card.ApplyTo(message, Clicked);
        try
        {
            if (Context.Interaction is SocketModal form) await form.UpdateAsync(Apply);
            else await ((SocketMessageComponent)Context.Interaction).UpdateAsync(Apply);
        }
        finally
        {
            card.Release();
        }
    }
}
