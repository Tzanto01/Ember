using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;

namespace Ember.Core.Services;

/// <summary>
/// Pure aggregation for the weekly summary DM: what each habit looked like over the
/// 7-day window ending on <c>weekEnd</c> (the last complete day), plus the
/// tone-appropriate headline/footer for how the user's week went.
/// No EF or Discord dependencies — fully unit-testable.
/// </summary>
public static class WeeklySummary
{
    /// <summary>Length of the summary window in days.</summary>
    public const int WindowDays = 7;

    public sealed record HabitSummary(
        Habit Habit,
        int Done,
        int Possible,
        int CurrentStreak,
        int GraceUsed,
        IReadOnlyList<HabitDay> Days);

    /// <summary>A let-go habit in the recap: only its days free (<see cref="LetGoRules.StatsOn"/>), never slip counts.</summary>
    public sealed record LetGoSummary(Habit Habit, int DaysFree);

    /// <summary>
    /// <c>Habits</c> and the totals cover build habits only; <c>LetGo</c> lists the let-go habits started and not paused on the day after
    /// the window, oldest first.
    /// </summary>
    public sealed record UserSummary(IReadOnlyList<HabitSummary> Habits, int TotalDone, int TotalPossible, IReadOnlyList<LetGoSummary> LetGo)
    {
        /// <summary>
        /// False when no habit had a single countable day in the window (every habit
        /// created today or paused throughout) — nothing meaningful to recap.
        /// </summary>
        public bool HasSummarableWeek => TotalPossible > 0;
    }

    public static UserSummary Build(User user, DateOnly weekEnd)
    {
        var from = weekEnd.AddDays(-(WindowDays - 1));
        var tz = TimeZones.Find(user.Settings.Timezone) ?? TimeZoneInfo.Utc;
        var lowDays = user.DayMarks.Where(m => m.Kind == DayMarkKind.LowDay).Select(m => m.Date).ToHashSet();

        var habits = user.Habits
            .Where(h => h.Kind == HabitKind.Build)
            .OrderBy(h => h.CreatedAt)
            .Select(h => BuildHabit(h, user.Settings.GraceDaysPerWeek, from, weekEnd, tz, lowDays))
            .ToList();

        var today = weekEnd.AddDays(1);
        var letGo = user.Habits
            .Where(h => h.Kind == HabitKind.LetGo && HabitRules.StartDate(h, tz) <= today && !HabitRules.IsPausedOn(h, today))
            .OrderBy(h => h.CreatedAt)
            .Select(h => new LetGoSummary(h, LetGoRules.StatsOn(h, today, tz).DaysFree))
            .ToList();

        return new UserSummary(habits, habits.Sum(h => h.Done), habits.Sum(h => h.Possible), letGo);
    }

    private static HabitSummary BuildHabit(Habit habit, int graceDays, DateOnly from, DateOnly weekEnd, TimeZoneInfo tz,
        HashSet<DateOnly> lowDays)
    {
        var done = habit.Logs.Count(l => l.Completed && l.Date >= from && l.Date <= weekEnd);

        // Days in the window the habit could actually have been checked in:
        // strictly after its creation date, scheduled, not paused and not a low day.
        var activeDays = 0;
        for (var d = from; d <= weekEnd; d = d.AddDays(1))
        {
            if (HabitRules.IsAfterStartDay(habit, d, tz) && HabitRules.IsScheduledOn(habit, d)
                && !HabitRules.IsPausedOn(habit, d) && !lowDays.Contains(d))
                activeDays++;
        }

        // A habit due every few weeks or monthly is never short in a 7-day window: its period can end later.
        var possible = !HabitRules.IsPeriodic(habit) ? activeDays
            : HabitRules.IsEveryWeek(habit) ? Math.Min(HabitRules.PeriodTarget(habit), activeDays)
            : done;

        // A check-in logged on a paused day still counts as done; never report
        // more done than possible.
        possible = Math.Max(possible, done);

        var (streak, graceUsed) = !HabitRules.IsPeriodic(habit)
            ? HabitRules.ConsecutiveStreak(habit, weekEnd.AddDays(1), graceDays, lowDays)
            : (0, 0);

        return new HabitSummary(habit, done, possible, streak, graceUsed, DaysOf(habit, from, weekEnd, tz, lowDays));
    }

    /// <summary>
    /// Picks the headline + footer matching how the week went: zero check-ins → gentle
    /// nudge, everything done → celebration, otherwise encouragement scaled to the rate. In <paramref name="t"/>, English when null.
    /// </summary>
    public static (string Headline, string Footer) ToneLines(int totalDone, int totalPossible, Texts? t = null)
    {
        t ??= new Texts(Languages.English, Texts.CoreResources);
        if (totalDone == 0)
            return (t.Get("weekly.tone.quiet.headline"), t.Get("weekly.tone.quiet.footer"));

        // >= (not ==) also keeps degenerate inputs (possible < done) out of the
        // division below — this is a public helper, callers shouldn't be able to
        // hit a DivideByZeroException.
        if (totalDone >= totalPossible)
            return (t.Plural("weekly.tone.all.headline", totalDone), t.Get("weekly.tone.all.footer"));

        var checkIns = t.Plural("weekly.checkins", totalDone);
        var pct = (int)Math.Round(100.0 * totalDone / totalPossible);
        return (t.Format("weekly.tone.some.headline", checkIns), t.Get(pct >= 50 ? "weekly.tone.half.footer" : "weekly.tone.small.footer"));
    }

    /// <summary>The recap line of a let-go habit, "{name}: {n} days free", in <paramref name="t"/>; <paramref name="name"/> as the caller wants it shown.</summary>
    public static string LetGoLine(string name, int daysFree, Texts t) => t.Plural("weekly.letgo.days-free", daysFree, name);

    /// <summary>Each day of the window as <see cref="HabitRules.DayOn"/> sees it on the day after, oldest first.</summary>
    private static List<HabitDay> DaysOf(Habit habit, DateOnly from, DateOnly weekEnd, TimeZoneInfo tz, HashSet<DateOnly> lowDays)
        => Enumerable.Range(0, WindowDays).Select(i => HabitRules.DayOn(habit, from.AddDays(i), weekEnd.AddDays(1), tz, lowDays)).ToList();
}
