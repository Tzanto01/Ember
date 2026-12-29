namespace Ember.Core.Rules;

/// <summary>
/// When a reminder for a user's day stops being usable: at <see cref="HourFor"/> local time on the next date, when the
/// "Log yesterday" check-in takes over. Its Discord buttons close then and its web push Done token expires.
/// </summary>
public static class ReminderExpiry
{
    /// <summary>Local hour on the date after a reminder's day at which the reminder expires, unless the user's day ends later.</summary>
    public const int LocalHour = 10;

    /// <summary>
    /// The local hour at which yesterday is over for good: <see cref="LocalHour"/>, or <paramref name="dayEndHour"/>
    /// (<see cref="Models.UserSettings.DayEndHour"/>) when that is later, so a day never closes while it is still running.
    /// </summary>
    public static int HourFor(int dayEndHour) => Math.Max(LocalHour, dayEndHour);

    /// <summary>The local wall-clock time at which a reminder for the user's <paramref name="day"/> expires.</summary>
    public static DateTime ExpiresLocal(DateOnly day, int dayEndHour)
        => day.AddDays(1).ToDateTime(new TimeOnly(HourFor(dayEndHour), 0));

    /// <summary>True once a reminder for the user's <paramref name="day"/> can no longer be used at the user's <paramref name="localNow"/>.</summary>
    public static bool IsExpired(DateOnly day, DateTime localNow, int dayEndHour)
        => localNow >= ExpiresLocal(day, dayEndHour);
}
