using System.Text.Json;
using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>Core's slot rules against docs/contracts/fixtures/day-slots-v1.json, the cases the no-account client also has to match.</summary>
public class DaySlotsTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed record ResizeCase(string Name, int[] Slots, int Count, int TimesPerDay, int[] Expected);

    private sealed record ReadCase(string Name, int Count, int[]? Slots, int[] Expected);

    private sealed record ValidCase(string Name, int[] Slots, int TimesPerDay, bool Valid);

    private static T[] Cases<T>(string section)
    {
        var path = Path.Combine(RepoRoot(), "docs", "contracts", "fixtures", "day-slots-v1.json");
        var cases = JsonDocument.Parse(File.ReadAllText(path)).RootElement.GetProperty(section).Deserialize<T[]>(Json)!;
        cases.Should().NotBeEmpty();
        return cases;
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(dir!.FullName, "Ember.slnx"))) dir = dir.Parent;
        return dir.FullName;
    }

    [Fact]
    public void A_count_change_fills_the_lowest_open_slots_or_takes_back_the_highest_ticked()
    {
        foreach (var c in Cases<ResizeCase>("resizeCases"))
            DaySlots.Indices(DaySlots.Resize(DaySlots.Mask(c.Slots), c.Count, c.TimesPerDay)).Should().Equal(c.Expected, c.Name);
    }

    [Fact]
    public void A_log_whose_slots_a_version_without_slots_left_behind_reads_as_its_first_slots()
    {
        foreach (var c in Cases<ReadCase>("readCases"))
            DaySlots.Of(new HabitLog { Count = c.Count, SlotMask = DaySlots.Mask(c.Slots ?? []) }).Should().Equal(c.Expected, c.Name);
        DaySlots.Of(null).Should().BeEmpty();
    }

    [Fact]
    public void Slots_are_distinct_and_inside_the_habits_slots()
    {
        foreach (var c in Cases<ValidCase>("validCases"))
            DaySlots.AreValid(c.Slots, c.TimesPerDay).Should().Be(c.Valid, c.Name);
    }
}
