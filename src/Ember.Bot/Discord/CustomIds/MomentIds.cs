namespace Ember.Bot.Discord.CustomIds;

/// <summary>
/// Custom ids of <c>/moment</c>. A step is <see cref="Home"/>, <see cref="Breathe"/> or a step of the grounding exercise (its number from
/// 0). Urgent help carries the step it was opened from, so Back returns there.
/// </summary>
internal static class MomentIds
{
    public const string Home = "home";
    public const string Breathe = "breathe";

    /// <summary>The "I need a moment" button on other messages: it opens a message of its own and leaves the one it is on alone.</summary>
    public const string Start = "moment:start";

    public const string GoPattern = "moment:go:*";
    public const string HelpPattern = "moment:help:*";
    public const string RegionPattern = "moment:region:*";

    public static string Go(string step) => $"moment:go:{step}";
    public static string Help(string step) => $"moment:help:{step}";
    public static string Region(string step) => $"moment:region:{step}";
}
