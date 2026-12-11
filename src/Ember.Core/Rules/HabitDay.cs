using System.Text.Json.Serialization;

namespace Ember.Core.Rules;

/// <summary>
/// What one local day means for a habit, by the streak rules of <see cref="HabitRules.ConsecutiveStreak"/>.
/// On the wire each state is its lowercased name.
/// </summary>
public enum DayState
{
    /// <summary>Before the habit's local start day; nothing can be logged.</summary>
    [JsonStringEnumMemberName("beforestart")]
    BeforeStart,

    /// <summary>Logged as done.</summary>
    Done,

    /// <summary>A closed day that isn't done (logged as not done, or not logged at all).</summary>
    [JsonStringEnumMemberName("notdone")]
    NotDone,

    /// <summary>An open day (today or yesterday, see <see cref="HabitRules.OpenDays"/>) that isn't done yet; never counts as missed.</summary>
    Pending,

    /// <summary>One of the user's low days: protected, neither breaks nor extends a streak.</summary>
    [JsonStringEnumMemberName("lowday")]
    LowDay,

    /// <summary>Inside the habit's paused range: protected, neither breaks nor extends a streak.</summary>
    Paused,

    /// <summary>Not a scheduled day (see <see cref="HabitRules.IsScheduledOn"/>) and not done: rest, never missed; streaks step over it.</summary>
    Offday,

    /// <summary>Some check-ins but fewer than the habit's <see cref="Models.Habit.TimesPerDay"/>; counts as not done for streaks.</summary>
    Partial,
}

/// <summary>
/// One local day of a habit: its <see cref="DayState"/>, whether it is done (true), logged with <c>Count</c> 0 (false: a skip, or a
/// count lowered to 0) or neither (null: no log, or partial), the day's check-in <c>Count</c> (0 without a log) and whether the log was
/// written by a skip (<see cref="Models.HabitLog.Skipped"/>; false without a log). A skipped day is never done; a skip that kept some
/// check-ins leaves it partial. <c>SlotMask</c> is the slots those check-ins ticked (<see cref="DaySlots.MaskOf"/>).
/// </summary>
public sealed record HabitDay(DateOnly Date, DayState State, bool? Completed, int Count, bool Skipped = false, int SlotMask = 0);
