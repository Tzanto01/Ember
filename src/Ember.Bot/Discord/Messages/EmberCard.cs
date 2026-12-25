using Discord;
using Ember.Bot.Discord.Art;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// A finished card. <paramref name="Components"/> is the whole message: Discord takes no text or embed beside it. <paramref name="Files"/>
/// are the pictures and files it shows and go with it. Send it with <see cref="AllowedMentions.None"/>, because its text would ping, unlike an embed's.
/// </summary>
public sealed record Card(MessageComponent Components, IReadOnlyList<FileAttachment> Files)
{
    /// <summary>
    /// Turns the message <paramref name="was"/> into this card. A message from before the cards gives up its text and embeds, which Discord
    /// doesn't take beside one.
    /// </summary>
    internal void ApplyTo(MessageProperties message, IMessage was)
    {
        message.Components = Components;
        message.Flags = MessageFlags.ComponentsV2;
        message.AllowedMentions = AllowedMentions.None;
        if (was.Flags?.HasFlag(MessageFlags.ComponentsV2) != true)
        {
            message.Content = null!;
            message.Embeds = Array.Empty<Embed>();
        }
        if (Files.Count > 0) message.Attachments = new(Files);
    }

    /// <summary>Lets go of the files once the card is sent.</summary>
    internal void Release()
    {
        foreach (var file in Files) file.Dispose();
    }
}

/// <summary>
/// Builds a message in Ember's look with Discord's layout components: one box with the edge colour from <see cref="CardColors"/>, a heading
/// with the campfire beside it, and rows with a button each. Names and headings are plain text and get escaped here; every other text is
/// Discord markdown. Discord allows 40 components in a message, a row being three, so a page holds <see cref="RowsPerPage"/> rows.
/// </summary>
internal sealed class EmberCard(Color edge)
{
    /// <summary>The habit rows of one page. They leave room for a heading with the campfire, two dividers, a small line and at most seven buttons.</summary>
    internal const int RowsPerPage = 8;

    /// <summary>Discord's markdown for a small line.</summary>
    internal const string SmallMark = "-# ";

    private readonly ContainerBuilder _box = new ContainerBuilder().WithAccentColor(edge);
    private readonly HashSet<string> _files = [];
    private readonly List<FileAttachment> _attached = [];

    /// <summary>A card with one text and, when there are any, buttons under it.</summary>
    internal static Card Notice(Color edge, string text, params IEnumerable<ButtonBuilder> buttons) => new EmberCard(edge).Text(text).Buttons(buttons).Build();

    /// <summary>The card's title with an optional line under it, and the campfire beside them when <paramref name="fire"/> is given.</summary>
    internal EmberCard Heading(string title, string? line = null, FireState? fire = null)
    {
        var text = "## " + Plain(title) + (line is null ? "" : "\n" + line);
        if (fire is not { } state)
        {
            _box.WithTextDisplay(text);
            return this;
        }
        _box.WithSection([new TextDisplayBuilder(text)], new ThumbnailBuilder(Media(BotArt.FireFile(state))));
        return this;
    }

    /// <summary>The picture <paramref name="file"/> of <see cref="BotArt"/> over the card's full width; <paramref name="alt"/> says what it shows.</summary>
    internal EmberCard Picture(string file, string alt)
    {
        _box.WithMediaGallery([new MediaGalleryItemProperties(Media(file), alt)]);
        return this;
    }

    /// <summary>A habit, or anything else with a name and one action: the name after its <paramref name="mark"/>, a small line and the button.</summary>
    internal EmberCard Row(string name, string? detail, ButtonBuilder button, string? mark = null)
    {
        _box.WithSection([new TextDisplayBuilder(RowText(name, detail, mark))], button);
        return this;
    }

    /// <summary>A row without an action.</summary>
    internal EmberCard Row(string name, string? detail, string? mark = null)
    {
        _box.WithTextDisplay(RowText(name, detail, mark));
        return this;
    }

    /// <summary>A paragraph.</summary>
    internal EmberCard Text(string text)
    {
        _box.WithTextDisplay(text);
        return this;
    }

    /// <summary>Small, quiet text.</summary>
    internal EmberCard Small(string text)
    {
        _box.WithTextDisplay(SmallMark + text.Replace("\n", "\n" + SmallMark));
        return this;
    }

    /// <summary>A thin line between two parts.</summary>
    internal EmberCard Divider()
    {
        _box.WithSeparator(SeparatorSpacingSize.Small, isDivider: true);
        return this;
    }

    /// <summary>A file to download.</summary>
    internal EmberCard File(FileAttachment file)
    {
        _attached.Add(file);
        _box.WithFile(new UnfurledMediaItemProperties($"attachment://{file.FileName}"));
        return this;
    }

    /// <summary>Buttons side by side, five in a row.</summary>
    internal EmberCard Buttons(params IEnumerable<ButtonBuilder> buttons)
    {
        foreach (var row in buttons.Chunk(ActionRowBuilder.MaxChildCount))
            _box.WithActionRow(row);
        return this;
    }

    /// <summary>A select menu over the card's full width.</summary>
    internal EmberCard Menu(SelectMenuBuilder menu)
    {
        _box.WithActionRow([menu]);
        return this;
    }

    internal Card Build() => new(new ComponentBuilderV2([_box]).Build(), [.. _files.Select(BotArt.Attachment), .. _attached]);

    private UnfurledMediaItemProperties Media(string file)
    {
        _files.Add(file);
        return new UnfurledMediaItemProperties($"attachment://{file}");
    }

    private static string RowText(string name, string? detail, string? mark)
        => $"{(mark is null ? "" : mark + " ")}**{Plain(name)}**{(detail is null ? "" : "\n" + SmallMark + detail)}";

    /// <summary>The text on one line and without markdown. A line break, or a "#" or "-" at the start, would make it a heading or a list.</summary>
    internal static string Plain(string text)
    {
        var plain = Format.Sanitize(text.ReplaceLineEndings(" "));
        return plain.StartsWith('#') || plain.StartsWith('-') ? "\\" + plain : plain;
    }
}
