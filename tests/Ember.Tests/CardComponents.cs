using Discord;

namespace Ember.Tests;

/// <summary>Reads what a card shows, however deep it is nested.</summary>
internal static class CardComponents
{
    /// <summary>Every component of the message, the ones inside containers, sections and rows included.</summary>
    public static IEnumerable<IMessageComponent> Flatten(this MessageComponent message) => Flatten(message.Components);

    /// <summary>All text of the message, one text display per line.</summary>
    public static string AllText(this MessageComponent message) => string.Join('\n', message.Flatten().OfType<TextDisplayComponent>().Select(t => t.Content));

    private static IEnumerable<IMessageComponent> Flatten(IEnumerable<IMessageComponent> components)
        => components.SelectMany(c => new[] { c }
            .Concat(c is INestedComponent nested ? Flatten(nested.Components) : [])
            .Concat(c is SectionComponent section ? [section.Accessory] : []));
}
