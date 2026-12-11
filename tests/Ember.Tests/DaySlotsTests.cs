using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

public class DaySlotsTests
{
    [Theory]
    [InlineData(0b0100, 2, 4, 0b0101)]
    [InlineData(0b0100, 1, 4, 0b0100)]
    [InlineData(0b0101, 1, 4, 0b0001)]
    [InlineData(0b0111, 0, 4, 0)]
    [InlineData(0b0010, 4, 4, 0b1111)]
    [InlineData(0b0010, 9, 4, 0b1111)]
    public void A_count_change_fills_the_lowest_open_slots_or_takes_back_the_highest_ticked(int mask, int count, int slots, int expected)
        => DaySlots.Resize(mask, count, slots).Should().Be(expected);

    [Fact]
    public void A_log_whose_mask_a_version_without_slots_left_behind_reads_as_its_first_slots()
    {
        DaySlots.MaskOf(new HabitLog { Count = 2, SlotMask = 0b101 }).Should().Be(0b101);
        DaySlots.MaskOf(new HabitLog { Count = 2, SlotMask = 0 }).Should().Be(0b11, "a count written without a mask");
        DaySlots.MaskOf(new HabitLog { Count = 1, SlotMask = 0b11 }).Should().Be(0b1, "a count lowered without a mask");
        DaySlots.MaskOf(null).Should().Be(0);
    }

    [Theory]
    [InlineData(new[] { 0, 2 }, 3, true)]
    [InlineData(new[] { 3 }, 3, false)]
    [InlineData(new[] { 1, 1 }, 3, false)]
    [InlineData(new[] { -1 }, 3, false)]
    public void Slots_are_distinct_and_inside_the_habits_slots(int[] slots, int timesPerDay, bool valid)
        => DaySlots.AreValid(slots, timesPerDay).Should().Be(valid);
}
