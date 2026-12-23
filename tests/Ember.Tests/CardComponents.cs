using Discord;
using Ember.Bot.Discord.Messages;

namespace Ember.Tests;

/// <summary>Reads what a card shows, however deep it is nested.</summary>
internal static class CardComponents
{
    /// <summary>Discord's limits for one message with layout components.</summary>
    public const int MaxText = 4000, MaxComponents = 40;

    /// <summary>Every component of the message, the ones inside containers, sections and rows included.</summary>
    public static IEnumerable<IMessageComponent> Flatten(this MessageComponent message) => SentMessage.Flatten(message.Components);

    /// <summary>All text of the message, one text display per line.</summary>
    public static string AllText(this MessageComponent message) => string.Join('\n', message.Flatten().OfType<TextDisplayComponent>().Select(t => t.Content));

    /// <summary>The card's buttons, wherever they stand.</summary>
    public static IEnumerable<ButtonComponent> Buttons(this MessageComponent message) => SentMessage.Buttons(message.Components);
}
