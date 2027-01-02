using System.Text.Json.Serialization;
using Ember.Core.Localization;

namespace Ember.Core.Models;

/// <summary>
/// Everything an account chooses for itself, each with its default: a new account starts as <c>new UserSettings()</c>. Stored on
/// <see cref="User.Settings"/>, one column per setting with the setting's name. Account state (consent, Fireside, reminder delivery,
/// sign-in) stays on <see cref="User"/>. <see cref="Rules.SettingsValidation"/> holds the rules a change must pass.
/// </summary>
public sealed record UserSettings
{
    /// <summary>The account's time zone id; UTC until the user sets one.</summary>
    public string Timezone { get; init; } = "UTC";

    /// <summary>
    /// The local hour (0 to <see cref="MaxDayEndHour"/>) at which the account's day ends: until then the time after midnight counts as the
    /// day before (<see cref="Rules.TimeZones.LocalDay"/>). 0 is midnight, for every account that never set one. A data document names it
    /// only when it isn't 0, so other accounts' files read as before v1.51.
    /// </summary>
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public int DayEndHour { get; init; }

    /// <summary>Number of missed days per week that are forgiven before breaking a streak (0 to 3).</summary>
    public int GraceDaysPerWeek { get; init; } = 1;

    /// <summary>The account's app theme id (one of <see cref="Themes"/>); null until the user picks one. It also colours the edge of the bot's cards.</summary>
    public string? Theme { get; init; }

    /// <summary>
    /// Minutes after a sent habit or routine reminder that one second reminder follows while the day is still open; 0 turns it off.
    /// One of <see cref="SecondReminderChoices"/>.
    /// </summary>
    public int SecondReminderMinutes { get; init; }

    /// <summary>
    /// Whether streak counts are shown to the user (app and bot). False for new accounts; the migration that added it set it true
    /// for every account that existed then.
    /// </summary>
    public bool ShowStreaks { get; init; }

    /// <summary>
    /// The account's language (one of <see cref="Languages.All"/>) for the app, emails, notifications and the bot.
    /// A new account takes it from the sign-up request or the Discord interaction's locale.
    /// </summary>
    public string Language { get; init; } = Languages.English;

    /// <summary>Whether the app shows its calm mode. False for new accounts and for every account that existed when it was added.</summary>
    public bool CalmMode { get; init; }

    /// <summary>
    /// The ids (from <see cref="TipIds"/>) of the one-time tips this account has answered or dismissed. Empty for new accounts; the
    /// migration that added it set <see cref="StreaksTip"/> for every account that existed then. Only
    /// <see cref="Services.UserSettingsService.MarkTipSeenAsync"/> adds to it.
    /// </summary>
    public List<string> TipsSeen { get; init; } = [];

    /// <summary>
    /// The account's own order of the Today list: <c>h:&lt;habitId&gt;</c> for a habit outside a routine and <c>r:&lt;routineId&gt;</c>
    /// for a routine, at most <see cref="MaxTodayOrderEntries"/>. Null means automatic (by reminder time, then name).
    /// </summary>
    public List<string>? TodayOrder { get; init; }

    /// <summary>Whether the app offers a habit note after a check-in. Off by default.</summary>
    public bool OfferHabitNote { get; init; }

    /// <summary>Whether the app suggests pictures for habits (the new-habit offer and the Today tip). On by default, also for accounts that existed when it was added.</summary>
    public bool SuggestPictures { get; init; } = true;

    /// <summary>How portions and totals are shown. Display only: portions are always stored in canonical units.</summary>
    public UnitSystem Units { get; init; } = UnitSystem.Metric;

    /// <summary>Whether a linked Discord account gets the Sunday weekly summary DM. On by default, also for accounts that existed when it was added.</summary>
    public bool DiscordWeeklySummary { get; init; } = true;

    /// <summary>The tip that asks whether to show streaks.</summary>
    public const string StreaksTip = "streaks";

    /// <summary>The tip ids <see cref="TipsSeen"/> may hold.</summary>
    public static readonly IReadOnlySet<string> TipIds = new HashSet<string> { StreaksTip, "private-journal", "routines", "android", "discord" };

    /// <summary>The values <see cref="SecondReminderMinutes"/> may hold.</summary>
    public static readonly IReadOnlySet<int> SecondReminderChoices = new HashSet<int> { 0, 15, 30, 60, 120 };

    /// <summary>The latest <see cref="DayEndHour"/>: noon.</summary>
    public const int MaxDayEndHour = 12;

    /// <summary>The theme ids <see cref="Theme"/> may hold.</summary>
    public static readonly IReadOnlySet<string> Themes = new HashSet<string> { "hearthlight", "fieldnotes", "tidepool", "marigold" };

    /// <summary>Most entries <see cref="TodayOrder"/> may hold.</summary>
    public const int MaxTodayOrderEntries = 500;
}
