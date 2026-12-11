using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>
/// Enum fields of a habit write parse only their exact wire names: anything else is a field error, never a stored value. The period
/// fields (weekly target, weeks per period, reminder day) are checked against the schedule a create or change leads to.
/// </summary>
public class HabitValidationTests
{
    private static HabitDraft Draft(string? frequency = "daily", string? kind = null, int? weeklyTarget = null, int? periodWeeks = null,
        int? reminderDay = null, int? timesPerDay = null) =>
        new("Water", null, frequency, weeklyTarget, null, timesPerDay, null, kind, null, null, null, null, PeriodWeeks: periodWeeks,
            ReminderDay: reminderDay);

    private static HabitChange Change(string? name = null, string? frequency = null, int? weeklyTarget = null, int? periodWeeks = null,
        int? reminderDay = null, bool clearReminderDay = false, bool clearReminder = false) =>
        new(name, null, clearReminder, frequency, weeklyTarget, null, null, null, null, null, false, null, null, null, false,
            PeriodWeeks: periodWeeks, ReminderDay: reminderDay, ClearReminderDay: clearReminderDay);

    private static Habit EveryTwoWeeksOnWednesday() => new()
    {
        Name = "Sheets", FrequencyType = FrequencyType.Weekly, PeriodWeeks = 2, PeriodAnchor = new DateOnly(2027, 3, 1), ReminderDay = 3,
    };

    [Theory]
    [InlineData("daily", "LetGo", "kind", "Must be build or letGo.")]
    [InlineData("daily", "let_go", "kind", "Must be build or letGo.")]
    [InlineData("daily", "1", "kind", "Must be build or letGo.")]
    [InlineData("Daily", "build", "frequency", "Must be daily, weekly, weekdays or monthly.")]
    [InlineData("0", "build", "frequency", "Must be daily, weekly, weekdays or monthly.")]
    [InlineData("3", "build", "frequency", "Must be daily, weekly, weekdays or monthly.")]
    public void A_value_the_api_does_not_spell_exactly_is_an_error_on_its_field(string frequency, string kind, string field, string message)
    {
        var (_, errors) = HabitValidation.ValidateNew(Draft(frequency, kind));

        errors.Should().ContainKey(field).WhoseValue.Should().Equal(message);
    }

    [Theory]
    [InlineData("weekly", 3, 2, null, "weeklyTarget", "Only for weekly habits due every week.")]
    [InlineData("monthly", 3, null, null, "weeklyTarget", "Only for weekly habits.")]
    [InlineData("daily", null, 2, null, "periodWeeks", "Only for weekly habits.")]
    [InlineData("monthly", null, 2, null, "periodWeeks", "Only for weekly habits.")]
    [InlineData("weekly", null, 5, null, "periodWeeks", "Must be between 1 and 4.")]
    [InlineData("weekly", null, 0, null, "periodWeeks", "Must be between 1 and 4.")]
    [InlineData("weekly", null, 2, 8, "reminderDay", "Must be between 1 and 7.")]
    [InlineData("monthly", null, null, 32, "reminderDay", "Must be between 1 and 31.")]
    [InlineData("monthly", null, null, 0, "reminderDay", "Must be between 1 and 31.")]
    [InlineData("weekdays", null, null, 1, "reminderDay", "Only for weekly and monthly habits.")]
    [InlineData("daily", null, null, 1, "reminderDay", "Only for weekly and monthly habits.")]
    public void A_new_habits_period_fields_must_fit_its_schedule(string frequency, int? weeklyTarget, int? periodWeeks, int? reminderDay,
        string field, string message)
    {
        var (_, errors) = HabitValidation.ValidateNew(Draft(frequency, weeklyTarget: weeklyTarget, periodWeeks: periodWeeks,
            reminderDay: reminderDay));

        errors.Should().ContainKey(field).WhoseValue.Should().Equal(message);
    }

    [Fact]
    public void A_monthly_habit_is_checked_in_once_a_day()
    {
        var (_, errors) = HabitValidation.ValidateNew(Draft("monthly", timesPerDay: 2));

        errors.Should().ContainKey("timesPerDay").WhoseValue.Should().Equal("Always 1 for weekly and monthly habits.");
    }

    [Theory]
    [InlineData("weekly", 2, 7, 2, null)]
    [InlineData("weekly", 1, 1, null, 3)]
    [InlineData("monthly", null, 31, null, null)]
    public void A_valid_period_habit_stores_its_weeks_its_reminder_day_and_a_target_only_when_due_every_week(string frequency,
        int? periodWeeks, int reminderDay, int? storedWeeks, int? storedTarget)
    {
        var (definition, errors) = HabitValidation.ValidateNew(Draft(frequency, periodWeeks: periodWeeks, reminderDay: reminderDay));

        errors.Should().BeEmpty();
        var habit = definition.ToHabit();
        (habit.PeriodWeeks, habit.ReminderDay, habit.WeeklyTarget, habit.TimesPerDay).Should().Be((storedWeeks, reminderDay, storedTarget, 1));
    }

    [Fact]
    public void A_change_that_keeps_the_frequency_keeps_the_weeks_and_the_reminder_day()
    {
        var current = EveryTwoWeeksOnWednesday();

        HabitValidation.ValidateChange(Change(name: "Bedding"), current).Values.Should().Match<HabitChangeValues>(v => v.PeriodWeeks == 2 && v.ReminderDay == 3);
        HabitValidation.ValidateChange(Change(periodWeeks: 3), current).Values.Should().Match<HabitChangeValues>(v => v.PeriodWeeks == 3 && v.ReminderDay == 3);
        HabitValidation.ValidateChange(Change(periodWeeks: 1, weeklyTarget: 2), current).Values
            .Should().Match<HabitChangeValues>(v => v.PeriodWeeks == null && v.ReminderDay == 3);
    }

    [Fact]
    public void Another_frequency_or_removing_the_reminder_drops_the_weeks_and_the_reminder_day()
    {
        var current = EveryTwoWeeksOnWednesday();

        HabitValidation.ValidateChange(Change(frequency: "monthly"), current).Values
            .Should().Match<HabitChangeValues>(v => v.PeriodWeeks == null && v.ReminderDay == null);
        HabitValidation.ValidateChange(Change(clearReminderDay: true), current).Values.ReminderDay.Should().BeNull();
        HabitValidation.ValidateChange(Change(clearReminder: true), current).Values.ReminderDay.Should().BeNull();
    }

    [Theory]
    [InlineData(null, 4, null, null, false, "weeklyTarget", "Only for weekly habits due every week.")]
    [InlineData("monthly", null, 2, null, false, "periodWeeks", "Only for weekly habits.")]
    [InlineData("monthly", null, null, 9, false, "reminderDay", null)]
    [InlineData(null, null, null, 9, false, "reminderDay", "Must be between 1 and 7.")]
    [InlineData(null, null, null, 2, true, "reminderDay", "Can't be combined with clearReminderDay.")]
    public void A_changes_period_fields_are_checked_against_the_schedule_it_leads_to(string? frequency, int? weeklyTarget, int? periodWeeks,
        int? reminderDay, bool clearReminderDay, string field, string? message)
    {
        var (values, errors) = HabitValidation.ValidateChange(Change(frequency: frequency, weeklyTarget: weeklyTarget, periodWeeks: periodWeeks,
            reminderDay: reminderDay, clearReminderDay: clearReminderDay), EveryTwoWeeksOnWednesday());

        if (message is null)
        {
            errors.Should().NotContainKey(field);
            values.ReminderDay.Should().Be(reminderDay);
        }
        else
        {
            errors.Should().ContainKey(field).WhoseValue.Should().Equal(message);
        }
    }
}
