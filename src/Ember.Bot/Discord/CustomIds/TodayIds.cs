using System.Globalization;

namespace Ember.Bot.Discord.CustomIds;

/// <summary>
/// Custom ids of the <c>/today</c> card. Every change names the local day it is for, and a check-in the count it was offered at, so a
/// double tap, a card from yesterday or one that is behind the app changes nothing. The last segment is the page to show again.
/// </summary>
internal static class TodayIds
{
    public const string CountPattern = "today:count:*:*:*:*:*";
    public const string MadeItPattern = "today:madeit:*:*:*:*";
    public const string LowDayPattern = "today:low:*:*:*";
    public const string SlipPattern = "today:slip:*:*";
    public const string PagePattern = "today:page:*";

    private const string On = "on", DateFormat = "yyyyMMdd";

    /// <summary>Takes the habit's check-ins of <paramref name="day"/> from <paramref name="from"/> to <paramref name="to"/>.</summary>
    public static string Count(Guid habitId, DateOnly day, int from, int to, int page) => $"today:count:{habitId}:{Day(day)}:{from}:{to}:{page}";

    /// <summary>Marks a let-go habit's <paramref name="day"/> as made it, or takes the mark back.</summary>
    public static string MadeIt(Guid habitId, DateOnly day, bool on, int page) => $"today:madeit:{habitId}:{Day(day)}:{Switch(on)}:{page}";

    /// <summary>Marks <paramref name="day"/> as a low day, or clears it.</summary>
    public static string LowDay(DateOnly day, bool on, int page) => $"today:low:{Day(day)}:{Switch(on)}:{page}";

    /// <summary>The menu that notes a slip on <paramref name="day"/> for the picked let-go habit.</summary>
    public static string Slip(DateOnly day, int page) => $"today:slip:{Day(day)}:{page}";

    public static string Page(int page) => $"today:page:{page}";

    /// <summary>Whether the segment is this local <paramref name="day"/>.</summary>
    public static bool IsDay(string segment, DateOnly day) => segment == Day(day);

    public static bool IsOn(string segment) => segment == On;

    /// <summary>The day as a segment or a menu value.</summary>
    public static string Day(DateOnly day) => day.ToString(DateFormat, CultureInfo.InvariantCulture);

    /// <summary>Reads what <see cref="Day"/> wrote.</summary>
    public static bool TryParseDay(string segment, out DateOnly day)
        => DateOnly.TryParseExact(segment, DateFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out day);

    public static string Switch(bool on) => on ? On : "off";
}
