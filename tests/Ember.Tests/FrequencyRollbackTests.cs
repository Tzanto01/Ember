using System.Text.Json;
using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>
/// What a server from before monthly habits does with one after a rollback: its <see cref="FrequencyType"/> ends at weekdays (2), so the
/// stored 3 reads as a number without a name, which the wire converter (<see cref="WireFormat.EnumConverter"/>, integers refused) can't
/// write. Every habit list of that user would fail, so the rollback runbook turns monthly and every-few-weeks habits into weekly ones first.
/// </summary>
public class FrequencyRollbackTests
{
    private enum FrequencyBeforeMonthly { Daily, Weekly, Weekdays }

    private sealed record HabitBeforeMonthly(FrequencyBeforeMonthly Frequency);

    private static readonly JsonSerializerOptions Wire = new() { Converters = { WireFormat.EnumConverter } };

    [Fact]
    public void A_server_from_before_monthly_habits_cannot_write_a_monthly_habit_but_still_writes_a_weekly_one()
    {
        var monthly = () => JsonSerializer.Serialize(new HabitBeforeMonthly((FrequencyBeforeMonthly)(int)FrequencyType.Monthly), Wire);

        monthly.Should().Throw<JsonException>();
        JsonSerializer.Serialize(new HabitBeforeMonthly((FrequencyBeforeMonthly)(int)FrequencyType.Weekly), Wire)
            .Should().Be("""{"Frequency":"weekly"}""");
    }
}
