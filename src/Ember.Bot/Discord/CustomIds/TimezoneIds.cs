namespace Ember.Bot.Discord.CustomIds;

/// <summary>
/// Picking the time zone: the region menu <c>timezone:open:{from}</c> leads to, <c>timezone:region:{from}</c>, then the zone menu
/// <c>timezone:pick:{from}</c>. <c>from</c> is where it goes back to: a habit id, or <see cref="Settings"/>.
/// </summary>
internal static class TimezoneIds
{
    public const string Settings = "settings";

    public const string OpenPattern = "timezone:open:*";
    public const string RegionPattern = "timezone:region:*";
    public const string PickPattern = "timezone:pick:*";

    public static string Open(string from) => $"timezone:open:{from}";

    public static string Region(string from) => $"timezone:region:{from}";

    public static string Pick(string from) => $"timezone:pick:{from}";
}
