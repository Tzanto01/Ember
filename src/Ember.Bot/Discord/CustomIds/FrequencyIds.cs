namespace Ember.Bot.Discord.CustomIds;

/// <summary>The days-and-times menu of a habit: <c>freq:{action}:{habitId}[:{weeklyTarget or weeks}]</c>.</summary>
internal static class FrequencyIds
{
    public const string DailyPattern = "freq:daily:*";
    public const string WeeklyPattern = "freq:weekly:*:*";
    public const string EveryWeeksPattern = "freq:every:*:*";
    public const string MonthlyPattern = "freq:monthly:*";
    public const string MenuPattern = "freq:menu:*";
    public const string WeekdaysPattern = "freq:weekdays:*";
    public const string DaysPattern = "freq:days:*";
    public const string TimesPattern = "freq:times:*";
    public const string TimesPerDayPattern = "freq:tpd:*";

    public static string Daily(Guid habitId) => $"freq:daily:{habitId}";

    public static string Weekly(Guid habitId, int target) => $"freq:weekly:{habitId}:{target}";

    /// <summary>Once every <paramref name="weeks"/> weeks.</summary>
    public static string EveryWeeks(Guid habitId, int weeks) => $"freq:every:{habitId}:{weeks}";

    public static string Monthly(Guid habitId) => $"freq:monthly:{habitId}";

    public static string Menu(Guid habitId) => $"freq:menu:{habitId}";

    public static string Weekdays(Guid habitId) => $"freq:weekdays:{habitId}";

    /// <summary>The weekday select menu.</summary>
    public static string Days(Guid habitId) => $"freq:days:{habitId}";

    public static string Times(Guid habitId) => $"freq:times:{habitId}";

    /// <summary>The times-per-day select menu.</summary>
    public static string TimesPerDay(Guid habitId) => $"freq:tpd:{habitId}";
}
