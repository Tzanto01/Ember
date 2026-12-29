using Ember.Core.Models;

namespace Ember.Core.Rules;

/// <summary>Time zone lookup, a user's local day and the UTC instants of local wall-clock times.</summary>
public static class TimeZones
{
    /// <summary>
    /// Tries to find a TimeZoneInfo from an IANA or Windows timezone id.
    /// Returns null if not found.
    /// </summary>
    public static TimeZoneInfo? Find(string tzId)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(tzId); }
        catch { return null; }
    }

    /// <summary>
    /// The day Ember switched from UTC days to each user's local day. Logs from before
    /// were dated in UTC, so a user far from UTC can see one artificial gap around it;
    /// a gap on this date is treated as covered (like a paused day) so no streak breaks.
    /// </summary>
    public static readonly DateOnly SwitchoverDate = new(2026, 10, 11);

    /// <summary>
    /// <paramref name="utcNow"/> in the user's timezone (IANA or Windows id).
    /// Unknown or missing ids fall back to UTC.
    /// </summary>
    public static DateTimeOffset LocalNow(string? timezoneId, DateTimeOffset utcNow)
        => TimeZoneInfo.ConvertTime(utcNow, Find(timezoneId ?? "UTC") ?? TimeZoneInfo.Utc);

    /// <summary>
    /// The user's day at the UTC instant <paramref name="utc"/>: the calendar day in <paramref name="tz"/>, or the day before while the
    /// wall clock there shows an hour before <paramref name="dayEndHour"/> (<see cref="UserSettings.DayEndHour"/>). The one rule for "which
    /// day is it for this user"; the web app and the Android widget follow the same cases (<c>docs/contracts/fixtures/day-end-v1.json</c>).
    /// </summary>
    public static DateOnly LocalDay(DateTime utc, TimeZoneInfo tz, int dayEndHour)
    {
        var local = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz);
        var date = DateOnly.FromDateTime(local);
        return local.Hour < dayEndHour ? date.AddDays(-1) : date;
    }

    /// <summary>
    /// The user's day (<see cref="LocalDay"/>) at <paramref name="utcNow"/>. Every "today", streak and weekly calculation for a user is
    /// based on this, never on the UTC date.
    /// </summary>
    public static DateOnly LocalToday(UserSettings settings, DateTimeOffset utcNow)
        => LocalToday(settings.Timezone, settings.DayEndHour, utcNow);

    /// <inheritdoc cref="LocalToday(UserSettings, DateTimeOffset)"/>
    public static DateOnly LocalToday(string? timezoneId, int dayEndHour, DateTimeOffset utcNow)
        => LocalDay(utcNow.UtcDateTime, Find(timezoneId ?? "UTC") ?? TimeZoneInfo.Utc, dayEndHour);

    /// <summary>
    /// The date on the calendar in the user's timezone at <paramref name="utcNow"/>, whenever their day ends. Only for real dates, such as
    /// a deletion date; a habit day is <see cref="LocalToday(UserSettings, DateTimeOffset)"/>.
    /// </summary>
    public static DateOnly CalendarToday(string? timezoneId, DateTimeOffset utcNow)
        => DateOnly.FromDateTime(LocalNow(timezoneId, utcNow).DateTime);

    /// <summary>The UTC instant at which the user's <paramref name="day"/> (<see cref="LocalDay"/>) starts.</summary>
    public static DateTime DayStartUtc(DateOnly day, TimeZoneInfo tz, int dayEndHour)
        => LocalToUtc(day.ToDateTime(new TimeOnly(dayEndHour, 0)), tz);

    /// <summary>The earliest <see cref="NextOccurrenceUtc(TimeOnly, TimeZoneInfo, DateTime)"/> of any of <paramref name="localTimes"/>; null when there are none.</summary>
    public static DateTime? NextOccurrenceUtc(IEnumerable<TimeOnly> localTimes, TimeZoneInfo tz, DateTime afterUtc)
        => localTimes.Select(t => (DateTime?)NextOccurrenceUtc(t, tz, afterUtc)).Min();

    /// <summary>
    /// The first UTC instant strictly after <paramref name="afterUtc"/> at which the wall clock
    /// in <paramref name="tz"/> shows <paramref name="localTime"/>. A time inside a spring-forward
    /// gap moves to the first valid local time after the gap; an ambiguous fall-back time uses
    /// its first occurrence (the earlier UTC instant).
    /// </summary>
    public static DateTime NextOccurrenceUtc(TimeOnly localTime, TimeZoneInfo tz, DateTime afterUtc)
    {
        afterUtc = DateTime.SpecifyKind(afterUtc, DateTimeKind.Utc);
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(afterUtc, tz)).AddDays(-1);
        while (true)
        {
            var candidate = LocalToUtc(day.ToDateTime(localTime), tz);
            if (candidate > afterUtc) return candidate;
            day = day.AddDays(1);
        }
    }

    /// <summary>
    /// The UTC instant at which the wall clock in <paramref name="tz"/> shows <paramref name="local"/>. A time inside a
    /// spring-forward gap moves to the first valid local time after the gap; an ambiguous fall-back time uses its first occurrence.
    /// </summary>
    internal static DateTime LocalToUtc(DateTime local, TimeZoneInfo tz)
    {
        local = DateTime.SpecifyKind(local, DateTimeKind.Unspecified);
        while (tz.IsInvalidTime(local))
            local = local.AddMinutes(1);

        if (tz.IsAmbiguousTime(local))
            return DateTime.SpecifyKind(local - tz.GetAmbiguousTimeOffsets(local).Max(), DateTimeKind.Utc);

        return TimeZoneInfo.ConvertTimeToUtc(local, tz);
    }
}
