namespace Ember.Bot.Discord.CustomIds;

/// <summary>
/// The buttons of a DM reminder: <c>checkin:{done|skip|snooze}:{habitId}:{sentUnixSeconds}</c>, with the reminder's send time so a
/// tap logs the day the reminder was for. A routine reminder has one Done button per pending habit.
/// </summary>
internal static class CheckInIds
{
    public const string DonePattern = "checkin:done:*:*";
    public const string SkipPattern = "checkin:skip:*:*";
    public const string SnoozePattern = "checkin:snooze:*:*";

    /// <summary>The start of every Done id.</summary>
    public const string DonePrefix = "checkin:done:";

    public static string Done(Guid habitId, long sentUnixSeconds) => $"checkin:done:{habitId}:{sentUnixSeconds}";

    public static string Skip(Guid habitId, long sentUnixSeconds) => $"checkin:skip:{habitId}:{sentUnixSeconds}";

    public static string Snooze(Guid habitId, long sentUnixSeconds) => $"checkin:snooze:{habitId}:{sentUnixSeconds}";

    /// <summary>
    /// The habit id of a Done id (<see cref="Guid.Empty"/> when it is not a habit id, see <see cref="HabitRef"/>), or null when
    /// <paramref name="customId"/> is no Done id.
    /// </summary>
    public static Guid? DoneHabitId(string? customId)
        => customId?.Split(':') is ["checkin", "done", var habitId, _] ? HabitRef.TryParse(habitId, out var id) ? id : Guid.Empty : null;
}
