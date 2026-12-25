namespace Ember.Bot.Discord.CustomIds;

/// <summary>
/// The buttons of a habit's card: <c>habitaction:{action}:{habitId}[:{arg}]</c>. What changes today names the local day it is for, so a card
/// from yesterday changes nothing.
/// </summary>
internal static class HabitActionIds
{
    /// <summary>Back to the picker; it has no arguments, so the id is its own handler pattern.</summary>
    public const string All = "habitaction:all";

    public const string OpenPattern = "habitaction:open:*";
    public const string RenamePattern = "habitaction:rename:*";
    public const string PausePattern = "habitaction:pause:*:*";
    public const string DeletePattern = "habitaction:remove:*";
    public const string DeleteConfirmPattern = "habitaction:remove-yes:*";
    public const string SkipPattern = "habitaction:skip:*:*";
    public const string SlipPattern = "habitaction:slip:*:*";
    public const string MadeItPattern = "habitaction:madeit:*:*:*";

    /// <summary>Shows the habit's card.</summary>
    public static string Open(Guid habitId) => $"habitaction:open:{habitId}";

    public static string Rename(Guid habitId) => $"habitaction:rename:{habitId}";

    /// <summary>Pauses for <paramref name="duration"/>: <c>today</c>, <c>3days</c>, <c>1week</c>, or <c>resume</c>.</summary>
    public static string Pause(Guid habitId, string duration) => $"habitaction:pause:{habitId}:{duration}";

    /// <summary>Asks before deleting; <see cref="DeleteConfirm"/> deletes.</summary>
    public static string Delete(Guid habitId) => $"habitaction:remove:{habitId}";

    public static string DeleteConfirm(Guid habitId) => $"habitaction:remove-yes:{habitId}";

    public static string Skip(Guid habitId, DateOnly day) => $"habitaction:skip:{habitId}:{TodayIds.Day(day)}";

    public static string Slip(Guid habitId, DateOnly day) => $"habitaction:slip:{habitId}:{TodayIds.Day(day)}";

    /// <summary>Marks a let-go habit's <paramref name="day"/> as made it, or takes the mark back.</summary>
    public static string MadeIt(Guid habitId, DateOnly day, bool on) => $"habitaction:madeit:{habitId}:{TodayIds.Day(day)}:{TodayIds.Switch(on)}";
}
