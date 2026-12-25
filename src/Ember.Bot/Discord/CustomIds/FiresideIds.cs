namespace Ember.Bot.Discord.CustomIds;

/// <summary><c>/fireside</c> and the Fireside DMs. Friends are named by the clicking user's own link id, never by a user id.</summary>
internal static class FiresideIds
{
    /// <summary>Back to the fireside; it has no arguments, so the id is its own handler pattern, like <see cref="Code"/>, <see cref="Join"/> and <see cref="JoinModal"/>.</summary>
    public const string Home = "fireside:home";

    /// <summary>Makes a code for a friend.</summary>
    public const string Code = "fireside:code";

    /// <summary>Opens the form for a friend's code.</summary>
    public const string Join = "fireside:join";

    public const string JoinModal = "fireside:join:modal";

    /// <summary>The friend picker; it has no arguments, so the id is its own handler pattern.</summary>
    public const string To = "fireside:to";

    public const string MessagePattern = "fireside:msg:*";
    public const string BackPattern = "fireside:back:*";

    /// <summary>Matches both <c>fireside:ok:{linkId}</c> and <c>fireside:ok:{linkId}:{warmthId}</c>; the handler splits the rest.</summary>
    public const string OkPattern = "fireside:ok:*";

    public static string Message(int linkId) => $"fireside:msg:{linkId}";

    public static string Back(int linkId) => $"fireside:back:{linkId}";

    /// <summary>"Okay", which also dismisses <paramref name="warmthId"/> when there is one.</summary>
    public static string Ok(int linkId, int? warmthId) => warmthId is null ? $"fireside:ok:{linkId}" : $"fireside:ok:{linkId}:{warmthId}";
}
