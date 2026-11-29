using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>Enum fields of a habit write parse only their exact wire names: anything else is a field error, never a stored value.</summary>
public class HabitValidationTests
{
    private static HabitDraft Draft(string? frequency = "daily", string? kind = null) =>
        new("Water", null, frequency, null, null, null, null, kind, null, null, null, null);

    [Theory]
    [InlineData("daily", "LetGo", "kind", "Must be build or letGo.")]
    [InlineData("daily", "let_go", "kind", "Must be build or letGo.")]
    [InlineData("daily", "1", "kind", "Must be build or letGo.")]
    [InlineData("Daily", "build", "frequency", "Must be daily, weekly or weekdays.")]
    [InlineData("0", "build", "frequency", "Must be daily, weekly or weekdays.")]
    public void A_value_the_api_does_not_spell_exactly_is_an_error_on_its_field(string frequency, string kind, string field, string message)
    {
        var (_, errors) = HabitValidation.ValidateNew(Draft(frequency, kind));

        errors.Should().ContainKey(field).WhoseValue.Should().Equal(message);
    }

    [Fact]
    public void An_import_file_spells_the_let_go_kind_let_go_and_not_as_the_api_does()
    {
        var (fromFile, fileErrors) = HabitValidation.ValidateNew(Draft(kind: "let_go"), ExportBuilder.FileSpelling);
        var (_, apiSpellingErrors) = HabitValidation.ValidateNew(Draft(kind: "letGo"), ExportBuilder.FileSpelling);

        (fromFile.Kind, fileErrors.Count).Should().Be((HabitKind.LetGo, 0));
        apiSpellingErrors.Should().ContainKey("kind").WhoseValue.Should().Equal("Must be build or let_go.");
    }
}
