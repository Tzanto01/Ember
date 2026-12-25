namespace Ember.Bot.Discord.CustomIds;

/// <summary><c>/settings</c>: <c>settings:home</c>, the choices of one setting <c>settings:open:{setting}</c> and <c>settings:set:{setting}:{value}</c>.</summary>
internal static class SettingsIds
{
    public const string Reminders = "reminders", WeeklyRecap = "recap", SecondReminder = "nudge", Streaks = "streaks", FlexDays = "flex", Language = "language";

    /// <summary>Back to the panel; it has no arguments, so the id is its own handler pattern.</summary>
    public const string Home = "settings:home";

    public const string OpenPattern = "settings:open:*";
    public const string SetPattern = "settings:set:*:*";

    public static string Open(string setting) => $"settings:open:{setting}";

    public static string Set(string setting, string value) => $"settings:set:{setting}:{value}";

    public static string Set(string setting, bool on) => Set(setting, TodayIds.Switch(on));

    public static string Set(string setting, int value) => Set(setting, value.ToString(System.Globalization.CultureInfo.InvariantCulture));
}
