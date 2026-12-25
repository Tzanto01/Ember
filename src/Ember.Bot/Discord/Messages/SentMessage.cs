using Discord;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// Works on a message the bot sent earlier, of which only what Discord gives back is known: its components, and its text when it is from
/// before the cards. Either way the result is a card. The messages edited here show no pictures, so there is nothing to upload again.
/// </summary>
internal static class SentMessage
{
    private const string HeadingMark = "## ";

    /// <summary>Every component of a message, the ones inside boxes, sections and rows included.</summary>
    internal static IEnumerable<IMessageComponent> Flatten(IEnumerable<IMessageComponent> components)
        => components.SelectMany(c => new[] { c }
            .Concat(c is INestedComponent nested ? Flatten(nested.Components) : [])
            .Concat(c is SectionComponent section ? [section.Accessory] : []));

    /// <summary>The message's buttons, wherever they stand.</summary>
    internal static IEnumerable<ButtonComponent> Buttons(IEnumerable<IMessageComponent> components) => Flatten(components).OfType<ButtonComponent>();

    /// <summary>The edge colour the message has; the default one for a message from before the cards.</summary>
    internal static Color EdgeOf(IMessage message) => EdgeOf(message.Components);

    /// <summary>
    /// The message without buttons, folded to its first line (a card's heading, or all the text of an older message) and the small
    /// <paramref name="line"/>.
    /// </summary>
    internal static Card Closed(IMessage message, string line)
    {
        var heading = Flatten(message.Components).OfType<TextDisplayComponent>().FirstOrDefault()?.Content.Split('\n')[0];
        var text = heading is null ? PlainText(message)
            : heading.StartsWith(HeadingMark, StringComparison.Ordinal) ? $"**{heading[HeadingMark.Length..]}**"
            : heading;
        var card = new EmberCard(EdgeOf(message));
        if (text.Length > 0) card.Text(text);
        return card.Small(line).Build();
    }

    /// <summary>
    /// The message with every button replaced by what <paramref name="map"/> gives for it, or dropped for null; a row that loses its button
    /// keeps its text, with <paramref name="mark"/> before it. <paramref name="note"/> is added at the end.
    /// </summary>
    internal static Card Edited(IMessage message, Func<ButtonComponent, ButtonBuilder?> map, string? mark = null, string? note = null)
    {
        var box = new ContainerBuilder().WithAccentColor(EdgeOf(message));
        if (PlainText(message) is { Length: > 0 } text) box.WithTextDisplay(text);
        foreach (var part in message.Components.SelectMany(c => c is ContainerComponent card ? card.Components : [c]))
        {
            switch (part)
            {
                case ActionRowComponent row when row.Components.All(c => c is ButtonComponent):
                    var buttons = row.Components.Cast<ButtonComponent>().Select(map).OfType<ButtonBuilder>().ToList();
                    if (buttons.Count > 0) box.WithActionRow(buttons);
                    break;
                case SectionComponent { Accessory: ButtonComponent button } section:
                    var texts = section.Components.OfType<TextDisplayComponent>().ToList();
                    if (map(button) is { } kept) box.WithSection(texts.Select(t => new TextDisplayBuilder(t.Content)), kept);
                    else box.WithTextDisplay((mark is null ? "" : mark + " ") + string.Join('\n', texts.Select(t => t.Content)));
                    break;
                default:
                    box.AddComponent(part.ToBuilder());
                    break;
            }
        }
        if (note is not null) box.WithTextDisplay(note);
        return new Card(new ComponentBuilderV2([box]).Build(), []);
    }

    /// <summary>What a message from before the cards says: its text, or its embeds' titles and descriptions. "" for a card.</summary>
    private static string PlainText(IMessage message)
        => !string.IsNullOrWhiteSpace(message.Content) ? message.Content
            : string.Join('\n', message.Embeds.SelectMany(e => new[] { e.Title is null ? null : $"**{e.Title}**", e.Description }).OfType<string>());

    private static Color EdgeOf(IEnumerable<IMessageComponent> components)
        => components.OfType<ContainerComponent>().FirstOrDefault()?.AccentColor ?? CardColors.For(null);
}
