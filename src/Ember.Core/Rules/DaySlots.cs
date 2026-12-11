using System.Numerics;
using Ember.Core.Models;

namespace Ember.Core.Rules;

/// <summary>
/// The check-ins of one day as the slots they ticked: slot <c>i</c> (0-based, the pill box's <c>i</c>th compartment, or the <c>i</c>th
/// dose of any multi-check-in habit) is bit <c>i</c> of <see cref="HabitLog.SlotMask"/>. The mask and <see cref="HabitLog.Count"/>
/// always agree on a log written by this code; <see cref="Of"/> reads a log whose two disagree (written by a version without slots)
/// as its first <see cref="HabitLog.Count"/> slots, which is how a count was always shown.
/// </summary>
public static class DaySlots
{
    /// <summary>The slots a day ticks, ascending, for a log, or none without one.</summary>
    public static IReadOnlyList<int> Of(HabitLog? log) => Indices(MaskOf(log));

    /// <summary>The log's mask, or the first <see cref="HabitLog.Count"/> slots when the mask doesn't hold exactly that many.</summary>
    public static int MaskOf(HabitLog? log)
        => log is null ? 0
            : BitOperations.PopCount((uint)log.SlotMask) == log.Count && log.SlotMask >= 0 ? log.SlotMask
            : First(log.Count);

    /// <summary>The first <paramref name="count"/> slots: 0, 1, 11, 111, … in binary.</summary>
    public static int First(int count) => (1 << Math.Clamp(count, 0, Limits.TimesPerDay)) - 1;

    public static int Count(int mask) => BitOperations.PopCount((uint)mask);

    public static IReadOnlyList<int> Indices(int mask)
    {
        var slots = new List<int>(Count(mask));
        for (var i = 0; i < Limits.TimesPerDay; i++)
            if ((mask & (1 << i)) != 0) slots.Add(i);
        return slots;
    }

    /// <summary>The mask of <paramref name="slots"/>, which must be distinct and between 0 and <see cref="Limits.TimesPerDay"/> - 1.</summary>
    public static int Mask(IEnumerable<int> slots) => slots.Aggregate(0, (mask, slot) => mask | 1 << slot);

    /// <summary>True when <paramref name="slots"/> are distinct, ascending or not, and each below <paramref name="timesPerDay"/>.</summary>
    public static bool AreValid(IReadOnlyCollection<int> slots, int timesPerDay)
        => slots.All(s => s >= 0 && s < timesPerDay) && slots.Distinct().Count() == slots.Count;

    /// <summary>
    /// <paramref name="mask"/> moved to <paramref name="count"/> ticks within the habit's <paramref name="timesPerDay"/> slots, as a
    /// count-only change (the bot, a count request) does it: ticks in slots the habit no longer has are dropped, more ticks fill the
    /// lowest open slots, fewer take back the highest ticked.
    /// </summary>
    public static int Resize(int mask, int count, int timesPerDay)
    {
        var target = Math.Clamp(count, 0, timesPerDay);
        mask &= First(timesPerDay);
        for (var slot = 0; Count(mask) < target && slot < timesPerDay; slot++) mask |= 1 << slot;
        while (Count(mask) > target) mask &= ~(1 << (31 - BitOperations.LeadingZeroCount((uint)mask)));
        return mask;
    }
}
