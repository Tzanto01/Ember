namespace Ember.Bot.Discord.CustomIds;

/// <summary><c>/habit progress</c>: <c>progress:page:{page}</c>, <c>progress:open:{habitId}</c>, the day buttons <c>progress:day:{habitId}:{yyyyMMdd}</c> and the low-day menu <c>progress:low:{habitId}</c>.</summary>
internal static class ProgressIds
{
    public const string PagePattern = "progress:page:*";
    public const string OpenPattern = "progress:open:*";
    public const string DayPattern = "progress:day:*:*";
    public const string LowPattern = "progress:low:*";

    /// <summary>Shows page <paramref name="page"/> (from 0) of all habits.</summary>
    public static string Page(int page) => $"progress:page:{page}";

    public static string Open(Guid habitId) => $"progress:open:{habitId}";

    public static string Day(Guid habitId, DateOnly date) => $"progress:day:{habitId}:{TodayIds.Day(date)}";

    /// <summary>The menu that marks or clears a low day; its values are days like in <see cref="Day"/>.</summary>
    public static string Low(Guid habitId) => $"progress:low:{habitId}";
}
