using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

/// <summary><see cref="HabitRules.PeriodProgress"/>: a weekly habit's period is the Monday–Sunday week. HabitFactory.Today is a Wednesday.</summary>
public class PeriodProgressTests
{
    private static readonly DateOnly Today = HabitFactory.Today;

    [Fact]
    public void Weekly_NoLogs_ReturnsZeroDone_AndTheWeekAsThePeriod()
    {
        var habit = HabitFactory.Make(null, FrequencyType.Weekly, weeklyTarget: 3);

        HabitRules.PeriodProgress(habit, Today).Should().Be((new DateOnly(2025, 6, 16), new DateOnly(2025, 6, 22), 0, 3));
    }

    [Fact]
    public void Weekly_CountsCompletedLogsFromMondayThroughToday()
    {
        var habit = HabitFactory.Make(null, FrequencyType.Weekly, weeklyTarget: 5, (0, true), (1, true), (2, true));

        var (_, _, done, target) = HabitRules.PeriodProgress(habit, Today);
        done.Should().Be(3);
        target.Should().Be(5);
    }

    [Fact]
    public void Weekly_LogsFromThePreviousWeek_AndNotCompletedLogs_AreNotCounted()
    {
        var habit = HabitFactory.Make(null, FrequencyType.Weekly, weeklyTarget: 3, (3, true), (1, false), (0, true));

        HabitRules.PeriodProgress(habit, Today).Done.Should().Be(1);
    }

    [Fact]
    public void Weekly_DefaultTarget_IsThree_WhenWeeklyTargetNull()
    {
        var habit = HabitFactory.Make(null, FrequencyType.Weekly, weeklyTarget: null);

        HabitRules.PeriodProgress(habit, Today).Target.Should().Be(3);
    }
}
