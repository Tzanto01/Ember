using Ember.Core.Models;

namespace Ember.Core.Rules;

/// <summary>
/// Habit rules shared by Core, the API and the bot. The web app's local mode mirrors them in <c>web/src/lib/local/rules.ts</c>,
/// checked by <c>docs/contracts/fixtures/rules-v1.json</c>.
/// </summary>
public static class HabitRules
{
    /// <summary>Check-ins per week a weekly habit needs when <see cref="Models.Habit.WeeklyTarget"/> is not set.</summary>
    public const int DefaultWeeklyTarget = 3;

    /// <summary>
    /// The habit's <see cref="DayState"/> and raw log on the user's local <paramref name="date"/>, given the user's local
    /// <paramref name="today"/>, timezone and low days. Needs the habit's log of that date loaded, if there is one.
    /// State precedence: before start, paused, low day, done, partial (some check-ins, not done), offday (not
    /// <see cref="IsScheduledOn"/>), pending (open), not done.
    /// </summary>
    public static HabitDay DayOn(Habit habit, DateOnly date, DateOnly today, TimeZoneInfo tz, IReadOnlySet<DateOnly> lowDays)
    {
        var log = habit.Logs.FirstOrDefault(l => l.Date == date);
        var partial = log is { Completed: false, Count: > 0 };
        var state = date < StartDate(habit, tz) ? DayState.BeforeStart
            : IsPausedOn(habit, date) ? DayState.Paused
            : lowDays.Contains(date) ? DayState.LowDay
            : log?.Completed == true ? DayState.Done
            : partial ? DayState.Partial
            : !IsScheduledOn(habit, date) ? DayState.Offday
            : IsOpen(date, today) ? DayState.Pending
            : DayState.NotDone;
        return new HabitDay(date, state, partial ? null : log?.Completed, log?.Count ?? 0, log?.Skipped ?? false, DaySlots.MaskOf(log));
    }

    /// <summary>
    /// One local day across <paramref name="habits"/> (with that day's logs loaded): <c>Scheduled</c> counts the habits expected
    /// that day (from their <see cref="StartDate"/>, not paused, <see cref="IsScheduledOn"/>; low days don't change it, and a periodic
    /// habit counts only on a day it has a check-in, since any day can serve its target), <c>Done</c> and <c>Partial</c> the habits
    /// whose log reached each state (offdays included),
    /// and <c>ShowedUp</c> is true when any habit has a check-in that day. <see cref="HabitKind.LetGo"/> habits are left out.
    /// </summary>
    public static DayStats DayStatsOn(IEnumerable<Habit> habits, DateOnly date, TimeZoneInfo tz)
    {
        int scheduled = 0, done = 0, partial = 0;
        var showedUp = false;
        foreach (var habit in habits.Where(h => h.Kind == HabitKind.Build))
        {
            var log = habit.Logs.FirstOrDefault(l => l.Date == date);
            if (date >= StartDate(habit, tz) && !IsPausedOn(habit, date) && IsScheduledOn(habit, date)
                && (!IsPeriodic(habit) || log is { Completed: true } or { Count: > 0 }))
                scheduled++;
            if (log is null) continue;
            if (log.Completed) done++;
            else if (log.Count > 0) partial++;
            showedUp |= log.Completed || log.Count > 0;
        }
        return new DayStats(date, scheduled, done, partial, showedUp);
    }

    /// <summary>
    /// Returns how many of the last <paramref name="days"/> days were kept (<see cref="KeptDays"/>), using a rolling window ending on the
    /// user's local <paramref name="today"/>.
    /// </summary>
    public static int FlexibleStreak(Habit habit, DateOnly today, int days, IReadOnlySet<DateOnly>? lowDays, TimeZoneInfo tz)
        => KeptDays(habit, today, days, lowDays, tz).Count;

    /// <summary>
    /// The kept days among the last <paramref name="days"/> days, a rolling window ending on the user's local <paramref name="today"/>.
    /// A day is kept when it was completed (offdays included) or is one of the user's <paramref name="lowDays"/> (null keeps completed
    /// days only); low days only count from the habit's local start day (<see cref="StartDate"/> in <paramref name="tz"/>), outside its
    /// paused range and on scheduled days (<see cref="IsScheduledOn"/>).
    /// </summary>
    public static HashSet<DateOnly> KeptDays(Habit habit, DateOnly today, int days, IReadOnlySet<DateOnly>? lowDays, TimeZoneInfo tz)
    {
        var cutoff = today.AddDays(-(days - 1));
        var kept = habit.Logs.Where(l => l.Completed && l.Date >= cutoff).Select(l => l.Date).ToHashSet();
        if (lowDays is not null)
        {
            var start = StartDate(habit, tz);
            var from = start > cutoff ? start : cutoff;
            kept.UnionWith(lowDays.Where(d => d >= from && d <= today && !IsPausedOn(habit, d) && IsScheduledOn(habit, d)));
        }
        return kept;
    }

    /// <summary>
    /// How many local days stay open: today and yesterday. An open day that isn't done yet is pending,
    /// never missed; a day only counts as a gap once it has closed.
    /// </summary>
    public const int OpenDays = 2;

    /// <summary>Whether <paramref name="date"/> is still open (see <see cref="OpenDays"/>) on the user's local <paramref name="today"/>.</summary>
    public static bool IsOpen(DateOnly date, DateOnly today)
        => date <= today && date > today.AddDays(-OpenDays);

    /// <summary>
    /// Returns the current streak of completed days ending at the user's local <paramref name="today"/>,
    /// with up to <paramref name="graceDays"/> forgiven gaps, and how many grace days that streak used.
    /// Open days (<see cref="OpenDays"/>: today and yesterday) that aren't done yet are pending: they never
    /// break the streak and use no grace. Paused days, the user's <paramref name="lowDays"/> and an unlogged
    /// <see cref="TimeZones.SwitchoverDate"/> are protected: they neither break nor extend the streak. So is an offday
    /// (not <see cref="IsScheduledOn"/>) that isn't done, so grace only ever covers scheduled days; a done offday extends it.
    /// A partial day counts as not done. Streaks are computed from the logs, never stored, so backfilling an older day heals the streak retroactively.
    /// </summary>
    public static (int streak, int graceUsed) ConsecutiveStreak(Habit habit, DateOnly today, int graceDays,
        IReadOnlySet<DateOnly>? lowDays)
    {
        var completed = CompletedDays(habit);
        return completed.Count == 0 ? (0, 0) : StreakEndingAt(habit, today, today, graceDays, lowDays, completed);
    }

    /// <summary>Returns whether the habit is paused on the given date: inside [<see cref="Habit.PausedFrom"/>, <see cref="Habit.PausedUntil"/>].</summary>
    public static bool IsPausedOn(Habit habit, DateOnly date)
        => habit.PausedUntil.HasValue && date <= habit.PausedUntil.Value
            && (habit.PausedFrom is null || date >= habit.PausedFrom.Value);

    /// <summary>Returns whether the habit is scheduled on the given date: always, unless it is a <see cref="FrequencyType.Weekdays"/> habit and the date's weekday isn't in <see cref="Habit.Days"/>.</summary>
    public static bool IsScheduledOn(Habit habit, DateOnly date)
        => habit.FrequencyType != FrequencyType.Weekdays
            || (habit.Days.GetValueOrDefault() & (ScheduleDays)(1 << (((int)date.DayOfWeek + 6) % 7))) != 0;

    private static bool IsCoveredOn(Habit habit, DateOnly date, HashSet<DateOnly> completed, IReadOnlySet<DateOnly>? lowDays)
        => IsPausedOn(habit, date) || lowDays?.Contains(date) == true
            || (!completed.Contains(date) && (date == TimeZones.SwitchoverDate || !IsScheduledOn(habit, date)));

    /// <summary>
    /// Returns the longest streak the habit ever had, by the same rules as <see cref="ConsecutiveStreak"/>:
    /// grace days per rolling 7-day window, open days, low days, pauses and the switchover date. Never below the current streak.
    /// </summary>
    public static int BestStreak(Habit habit, DateOnly today, int graceDays, IReadOnlySet<DateOnly>? lowDays)
    {
        var completed = CompletedDays(habit);
        return completed
            .Where(d => d == today || (d < today && !completed.Contains(d.AddDays(1))))
            .Select(end => StreakEndingAt(habit, end, today, graceDays, lowDays, completed).streak)
            .DefaultIfEmpty(0)
            .Max();
    }

    private static HashSet<DateOnly> CompletedDays(Habit habit)
        => habit.Logs.Where(l => l.Completed).Select(l => l.Date).ToHashSet();

    /// <summary>
    /// Walks back from <paramref name="end"/> to the earliest completed day. A closed gap is forgiven only while no
    /// 7-day window would hold more than <paramref name="graceDays"/> forgiven gaps; the first gap that can't be forgiven ends the streak.
    /// </summary>
    private static (int streak, int graceUsed) StreakEndingAt(Habit habit, DateOnly end, DateOnly today, int graceDays,
        IReadOnlySet<DateOnly>? lowDays, HashSet<DateOnly> completed)
    {
        var floor = completed.Min();
        var streak = 0;
        var forgiven = new List<DateOnly>();

        for (var day = end; day >= floor; day = day.AddDays(-1))
        {
            if (IsCoveredOn(habit, day, completed, lowDays) || (IsOpen(day, today) && !completed.Contains(day)))
                continue;

            if (completed.Contains(day))
                streak++;
            else if (forgiven.Count(g => g.DayNumber - day.DayNumber < 7) < graceDays)
                forgiven.Add(day);
            else
                break;
        }

        return (streak, forgiven.Count);
    }

    /// <summary>
    /// Whether habits of <paramref name="frequency"/> are done once per period (<see cref="PeriodOf"/>) instead of every scheduled day:
    /// weekly and monthly ones. They have no streak, one check-in a day and at most one reminder time.
    /// </summary>
    public static bool IsPeriodic(FrequencyType? frequency) => frequency is FrequencyType.Weekly or FrequencyType.Monthly;

    /// <summary>Whether the habit is done once per period (<see cref="IsPeriodic(FrequencyType?)"/>).</summary>
    public static bool IsPeriodic(Habit habit) => IsPeriodic(habit.FrequencyType);

    /// <summary>Whether the habit is weekly and due every week: no <see cref="Habit.PeriodWeeks"/> of 2 or more.</summary>
    public static bool IsEveryWeek(Habit habit) => habit.FrequencyType == FrequencyType.Weekly && !(habit.PeriodWeeks >= 2);

    /// <summary>The most days one period spans (<see cref="PeriodOf"/>): a 31-day month; every 4 weeks is 28.</summary>
    public const int LongestPeriodDays = 31;

    /// <summary>
    /// The earliest day whose logs any period holding <paramref name="today"/> or a later day can need: load logs from here to judge
    /// periods (<see cref="PeriodProgress"/>, <see cref="IsPeriodDone"/>).
    /// </summary>
    public static DateOnly PeriodLogsFrom(DateOnly today) => today.AddDays(-(LongestPeriodDays - 1));

    /// <summary>
    /// The first and last day of the period of a periodic habit that holds <paramref name="date"/>. Every week: the Monday–Sunday week.
    /// Every N weeks (<see cref="Habit.PeriodWeeks"/>): the block of 7N days, counted from <see cref="Habit.PeriodAnchor"/> forwards and
    /// backwards; a row without an anchor counts from the Monday of its creation week. Monthly: the calendar month. Any other habit
    /// gets the Monday–Sunday week.
    /// </summary>
    public static (DateOnly Start, DateOnly End) PeriodOf(Habit habit, DateOnly date)
    {
        if (habit.FrequencyType == FrequencyType.Monthly)
        {
            var first = new DateOnly(date.Year, date.Month, 1);
            return (first, first.AddMonths(1).AddDays(-1));
        }

        if (habit.FrequencyType != FrequencyType.Weekly || habit.PeriodWeeks is not (>= 2 and var weeks))
        {
            var monday = WeekStart(date);
            return (monday, monday.AddDays(6));
        }

        var length = 7 * weeks;
        var anchor = WeekStart(habit.PeriodAnchor ?? DateOnly.FromDateTime(habit.CreatedAt));
        var into = ((date.DayNumber - anchor.DayNumber) % length + length) % length;
        var start = date.AddDays(-into);
        return (start, start.AddDays(length - 1));
    }

    /// <summary>
    /// Completed check-ins a periodic habit needs per period: for every week its <see cref="Habit.WeeklyTarget"/> or
    /// <see cref="DefaultWeeklyTarget"/>, for every few weeks and monthly one.
    /// </summary>
    public static int PeriodTarget(Habit habit) => IsEveryWeek(habit) ? habit.WeeklyTarget ?? DefaultWeeklyTarget : 1;

    /// <summary>
    /// Whether a reminder of the habit is for <paramref name="date"/>. Always for a habit that isn't periodic. A weekly habit due every
    /// week: on its <see cref="Habit.ReminderDay"/> weekday, or every day without one. Every few weeks: on its reminder weekday, Monday
    /// without one, in each week of the period. Monthly: on its reminder day of the month (the 1st without one), the month's last day
    /// when the month is shorter.
    /// </summary>
    public static bool IsReminderDay(Habit habit, DateOnly date)
    {
        if (!IsPeriodic(habit)) return true;
        if (habit.FrequencyType == FrequencyType.Monthly)
            return date.Day == Math.Min(habit.ReminderDay ?? 1, DateTime.DaysInMonth(date.Year, date.Month));
        var weekday = ((int)date.DayOfWeek + 6) % 7 + 1;
        return IsEveryWeek(habit)
            ? habit.ReminderDay is not { } day || weekday == day
            : weekday == (habit.ReminderDay ?? 1);
    }

    /// <summary>
    /// For periodic habits: the period (<see cref="PeriodOf"/>) holding the user's local <paramref name="today"/>, its completed
    /// check-ins and its <see cref="PeriodTarget"/>. A check-in counts on any day, a low or paused one too.
    /// </summary>
    public static (DateOnly From, DateOnly To, int Done, int Target) PeriodProgress(Habit habit, DateOnly today)
    {
        var (from, to) = PeriodOf(habit, today);
        var done = habit.Logs.Count(l => l.Completed && l.Date >= from && l.Date <= to);
        return (from, to, done, PeriodTarget(habit));
    }

    /// <summary>
    /// True for a periodic habit whose <see cref="PeriodTarget"/> is reached by <paramref name="completedInPeriod"/>, the completed logs
    /// of its current period (<see cref="PeriodOf"/>).
    /// </summary>
    public static bool IsPeriodDone(Habit habit, int completedInPeriod)
        => IsPeriodic(habit) && completedInPeriod >= PeriodTarget(habit);

    /// <summary>
    /// The habit's stats on the user's local <paramref name="today"/>: <see cref="FlexibleStreak"/> over the last 7 days, plus
    /// <see cref="PeriodProgress"/> for periodic habits, or <see cref="ConsecutiveStreak"/> and <see cref="BestStreak"/> for the others.
    /// </summary>
    public static HabitStats StatsOn(Habit habit, DateOnly today, int graceDays, IReadOnlySet<DateOnly> lowDays, TimeZoneInfo tz)
    {
        var last7 = FlexibleStreak(habit, today, 7, lowDays, tz);
        if (IsPeriodic(habit))
        {
            var period = PeriodProgress(habit, today);
            return new HabitStats(null, null, null, last7, IsEveryWeek(habit) ? (period.Done, period.Target) : null, period);
        }

        var (streak, graceUsed) = ConsecutiveStreak(habit, today, graceDays, lowDays);
        return new HabitStats(streak, graceUsed, BestStreak(habit, today, graceDays, lowDays), last7, null, null);
    }

    /// <summary>Returns the Monday of the Monday–Sunday week containing <paramref name="day"/>.</summary>
    public static DateOnly WeekStart(DateOnly day)
        => day.AddDays(-(((int)day.DayOfWeek + 6) % 7));

    /// <summary>
    /// Whether <paramref name="date"/> lies strictly after the habit's <see cref="StartDate"/> in the user's <paramref name="tz"/>.
    /// The weekly summary and the missed-day reflection count a habit only from then: on its creation day the user had no full
    /// day to complete it. Logging and the day states use the inclusive <see cref="StartDate"/> instead.
    /// </summary>
    public static bool IsAfterStartDay(Habit habit, DateOnly date, TimeZoneInfo tz)
        => StartDate(habit, tz) < date;

    /// <summary>
    /// The first day that can be logged: the day the user chose to start from (<see cref="Habit.StartedOn"/>), else the habit's creation
    /// day in <paramref name="tz"/> (the user's current timezone).
    /// </summary>
    public static DateOnly StartDate(Habit habit, TimeZoneInfo tz) => habit.StartedOn ?? CreationDay(habit.CreatedAt, tz);

    /// <summary>The local day in <paramref name="tz"/> of a habit's <see cref="Habit.CreatedAt"/>.</summary>
    public static DateOnly CreationDay(DateTime createdAt, TimeZoneInfo tz)
        => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(createdAt, DateTimeKind.Utc), tz));

    /// <summary>
    /// The reminder times sorted ascending without repeats, keeping the earliest <paramref name="max"/>
    /// (a habit's <see cref="Habit.TimesPerDay"/>).
    /// </summary>
    public static List<TimeOnly> NormalizeReminderTimes(IEnumerable<TimeOnly> times, int max)
        => times.Distinct().Order().Take(max).ToList();

    /// <summary>The habit's next reminder after <paramref name="nowUtc"/> among its <see cref="Habit.ReminderTimes"/> in <paramref name="tz"/>, or null without any.</summary>
    public static DateTime? NextReminderUtc(Habit habit, TimeZoneInfo tz, DateTime nowUtc)
        => TimeZones.NextOccurrenceUtc(habit.ReminderTimes, tz, nowUtc);

    /// <summary>
    /// The habit's first reminder after <paramref name="nowUtc"/> that falls on a user's day (<see cref="TimeZones.LocalDay"/>) after
    /// <paramref name="day"/>, or null without any reminder time: once the user skipped <paramref name="day"/>, nothing left of it is reminded of.
    /// </summary>
    public static DateTime? NextReminderAfterDayUtc(Habit habit, TimeZoneInfo tz, int dayEndHour, DateOnly day, DateTime nowUtc)
    {
        var next = NextReminderUtc(habit, tz, nowUtc);
        while (next is { } at && TimeZones.LocalDay(at, tz, dayEndHour) <= day) next = NextReminderUtc(habit, tz, at);
        return next;
    }

    /// <summary>The routine's next reminder after <paramref name="nowUtc"/> at its <see cref="Routine.ReminderTime"/> in <paramref name="tz"/>, or null without one.</summary>
    public static DateTime? NextReminderUtc(Routine routine, TimeZoneInfo tz, DateTime nowUtc)
        => routine.ReminderTime is { } time
            ? TimeZones.NextOccurrenceUtc(time, tz, nowUtc)
            : null;

    /// <summary>
    /// The routine members a reminder on the user's local <paramref name="today"/> is for: those whose day (<see cref="DayOn"/>)
    /// is pending or partial, in <see cref="Habit.RoutinePosition"/> order. Done, skipped (<see cref="HabitLog.Skipped"/>), offday, paused,
    /// low and not-started days and let-go habits are left out, and so are periodic habits whose period is done or that aren't on a
    /// reminder day (<see cref="IsPeriodSettledOn"/>). Needs each habit's logs of <paramref name="today"/>'s period
    /// (<see cref="PeriodLogsFrom"/>) loaded.
    /// </summary>
    public static List<Habit> PendingRoutineHabits(IEnumerable<Habit> members, DateOnly today, TimeZoneInfo tz, IReadOnlySet<DateOnly> lowDays)
        => members
            .OrderBy(h => h.RoutinePosition)
            .Where(h => h.Kind == HabitKind.Build
                && !IsPeriodSettledOn(h, today)
                && DayOn(h, today, today, tz, lowDays) is { State: DayState.Pending or DayState.Partial, Skipped: false })
            .ToList();

    /// <summary>
    /// Whether a routine reminder for the user's local <paramref name="date"/> has nothing left to remind of, given the user's local
    /// <paramref name="today"/>: the routine has build members and every one is settled that day. A member is settled when its day
    /// (<see cref="DayOn"/>) is done, offday, paused, low or not started, when its log of <paramref name="date"/> is a skip
    /// (<see cref="HabitLog.Skipped"/>) whatever its state, or when it is a periodic habit settled that day
    /// (<see cref="IsPeriodSettledOn"/>); a pending, partial or not-done day that isn't skipped is still due.
    /// Needs each habit's logs of <paramref name="date"/>'s period (<see cref="PeriodLogsFrom"/>) loaded.
    /// </summary>
    public static bool IsRoutineDone(IEnumerable<Habit> members, DateOnly date, DateOnly today, TimeZoneInfo tz, IReadOnlySet<DateOnly> lowDays)
        => members.Where(h => h.Kind == HabitKind.Build).ToList() is { Count: > 0 } build
            && build.All(h => IsPeriodSettledOn(h, date)
                || DayOn(h, date, today, tz, lowDays) is { Skipped: true }
                    or { State: not (DayState.Pending or DayState.Partial or DayState.NotDone) });

    /// <summary>
    /// Whether a periodic habit has nothing to be reminded of on <paramref name="date"/>: its period holding that day is done
    /// (<see cref="IsPeriodDone"/>), or the day is no reminder day (<see cref="IsReminderDay"/>). False for other habits.
    /// </summary>
    public static bool IsPeriodSettledOn(Habit habit, DateOnly date)
        => IsPeriodic(habit) && (!IsReminderDay(habit, date) || IsPeriodDone(habit, PeriodProgress(habit, date).Done));

    /// <summary>
    /// Whether a daily or weekdays habit is active, scheduled and unpaused on <paramref name="date"/> but not logged as done yet
    /// (a partial day is still open) or skipped (<see cref="HabitLog.Skipped"/>). Never for a let-go habit. The missed-day reflection
    /// lists such a habit and offers to log it.
    /// </summary>
    public static bool IsOpenDaily(Habit habit, DateOnly date, TimeZoneInfo tz)
        => habit.Kind != HabitKind.LetGo
            && !IsPeriodic(habit)
            && IsScheduledOn(habit, date)
            && IsAfterStartDay(habit, date, tz)
            && !IsPausedOn(habit, date)
            && !habit.Logs.Any(l => l.Date == date && (l.Completed || l.Skipped));

    /// <summary>
    /// For the missed-day reflection on the day after <paramref name="yesterday"/>: a periodic habit's progress (completed logs from its
    /// period's start through <paramref name="yesterday"/>, and its <see cref="PeriodTarget"/>) when it still needs check-ins, its period
    /// (<see cref="PeriodOf"/>) has one or two days left after <paramref name="yesterday"/>, it wasn't done <paramref name="yesterday"/>,
    /// which lies after its start day (<see cref="IsAfterStartDay"/>), and it isn't paused then. Null otherwise, and for habits that
    /// aren't periodic.
    /// </summary>
    public static (int Done, int Target)? PeriodCatchUp(Habit habit, DateOnly yesterday, TimeZoneInfo tz)
    {
        if (!IsPeriodic(habit) || !IsAfterStartDay(habit, yesterday, tz) || IsPausedOn(habit, yesterday))
            return null;

        var (start, end) = PeriodOf(habit, yesterday);
        var daysLeft = end.DayNumber - yesterday.DayNumber;
        var done = habit.Logs.Count(l => l.Completed && l.Date >= start && l.Date <= yesterday);
        var target = PeriodTarget(habit);
        return target - done > 0 && daysLeft is > 0 and <= 2 && !habit.Logs.Any(l => l.Date == yesterday && l.Completed)
            ? (done, target)
            : null;
    }
}
