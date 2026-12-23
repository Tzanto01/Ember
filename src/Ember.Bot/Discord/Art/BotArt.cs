using Discord;

namespace Ember.Bot.Discord.Art;

/// <summary>How the campfire on a card burns; the web app's <c>FireState</c>.</summary>
internal enum FireState
{
    /// <summary>Coals at rest: nothing checked in yet.</summary>
    Embers,

    /// <summary>A first flame: something is done, something is still open.</summary>
    Kindled,

    /// <summary>The whole fire: everything due is done.</summary>
    Full,

    /// <summary>Banked for a low day.</summary>
    Banked,
}

/// <summary>The pictures in this folder, embedded in the assembly. <c>bun run bot:art</c> in <c>web/</c> draws them from the app's own art.</summary>
internal static class BotArt
{
    /// <summary>The campfire's file name in a message, also its <c>attachment://</c> name.</summary>
    internal static string FireFile(FireState state) => state switch
    {
        FireState.Kindled => "fire-kindled.png",
        FireState.Full => "fire-full.png",
        FireState.Banked => "fire-banked.png",
        _ => "fire-embers.png",
    };

    /// <summary>A circle that grows and shrinks at the pace of the app's slow breathing, in a loop.</summary>
    internal const string BreathingFile = "breathing.gif";

    /// <summary>The picture <paramref name="file"/> as an upload for the message that shows it.</summary>
    internal static FileAttachment Attachment(string file) => new(Open(file), file);

    /// <summary>The embedded picture <paramref name="file"/>.</summary>
    internal static Stream Open(string file)
        => typeof(BotArt).Assembly.GetManifestResourceStream($"{typeof(BotArt).Namespace}.{file}")
            ?? throw new InvalidOperationException($"The picture {file} is not embedded.");
}
