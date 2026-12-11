namespace Ember.Core.Rules;

/// <summary>
/// A habit's stats as the clients show them (see <see cref="HabitRules.StatsOn"/>). Periodic habits
/// (<see cref="HabitRules.IsPeriodic(Habit)"/>) have <c>Streak</c>, <c>GraceUsed</c> and <c>BestStreak</c> null and <c>Period</c>
/// (<see cref="HabitRules.PeriodProgress"/>) and <c>Week</c> (its done and target) set; other habits the reverse.
/// </summary>
public sealed record HabitStats(int? Streak, int? GraceUsed, int? BestStreak, int Last7, (int Done, int Target)? Week,
    (DateOnly From, DateOnly To, int Done, int Target)? Period);
