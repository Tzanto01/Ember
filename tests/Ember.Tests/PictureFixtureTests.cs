using System.Text.Json;
using System.Text.Json.Nodes;
using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>
/// Checks Core's picture rules against docs/contracts/fixtures/pictures-v1.json, the cases the no-account client also has to
/// match. The fixture is the truth: it is never rewritten from Core.
/// </summary>
public class PictureFixtureTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private sealed record PortionOut(int? PortionAmount, string? PortionUnit);

    private sealed record CaseInput(string Name, string Kind, string? Picture, int? PortionAmount, string? PortionUnit, bool Valid,
        string? Field, string? Message);

    private static JsonNode Fixture()
    {
        var root = JsonNode.Parse(File.ReadAllText(Path.Combine(RepoRoot(), "docs", "contracts", "fixtures", "pictures-v1.json")))!;
        root["version"]!.GetValue<int>().Should().Be(1);
        return root;
    }

    [Fact]
    public void Core_validates_the_stored_combinations_as_the_fixture_says()
    {
        var cases = Fixture()["cases"]!.AsArray();
        cases.Should().NotBeEmpty();

        var failures = new List<string>();
        foreach (var node in cases)
        {
            var c = node.Deserialize<CaseInput>(Json)!;
            var state = new HabitPictureState(Parse<HabitPicture>(c.Picture), c.PortionAmount, Parse<PortionUnit>(c.PortionUnit));
            var kind = c.Kind == "letGo" ? HabitKind.LetGo : HabitKind.Build;
            var expected = c.Valid ? null : new PictureError(c.Field!, c.Message!);
            var actual = PictureRules.Validate(kind, state);
            if (actual != expected) failures.Add($"case \"{c.Name}\": expected {expected?.ToString() ?? "valid"} but Core gave {actual?.ToString() ?? "valid"}");
        }

        failures.Should().BeEmpty("pictures-v1.json is the truth for the picture rules");
    }

    [Fact]
    public void A_picture_set_without_a_portion_gets_the_fixture_default()
    {
        var defaults = Fixture()["defaults"]!.AsObject();
        defaults.Select(d => d.Key).Should().BeEquivalentTo(Enum.GetValues<HabitPicture>().Select(WireFormat.Name));

        foreach (var (name, node) in defaults)
        {
            var state = PictureRules.Apply(default, Parse<HabitPicture>(name), null, null);
            new PortionOut(state.PortionAmount, state.PortionUnit is { } unit ? WireFormat.Name(unit) : null)
                .Should().Be(node.Deserialize<PortionOut>(Json), name);
            PictureRules.Validate(HabitKind.Build, state).Should().BeNull(name);
        }
    }

    private sealed record PillSlotIn(string? Name, string? Note);

    private sealed record PillSlotCase(string Name, string? Picture, List<PillSlotIn?> PillSlots, bool Valid, List<PillSlot>? Stored,
        string? Field, string? Message);

    [Fact]
    public void Core_normalizes_and_checks_pill_slots_as_the_fixture_says()
    {
        var cases = Fixture()["pillSlotCases"]!.AsArray();
        cases.Should().NotBeEmpty();

        var failures = new List<string>();
        foreach (var node in cases)
        {
            var c = node.Deserialize<PillSlotCase>(Json)!;
            var picture = Parse<HabitPicture>(c.Picture);
            var stored = PictureRules.NormalizePillSlots(c.PillSlots.Select(s => s is null ? null : new PillSlot(s.Name ?? "", s.Note ?? "")));
            var actual = PictureRules.ValidatePillSlots(picture, stored);
            var expected = c.Valid ? null : new PictureError(c.Field!, c.Message!);
            if (actual != expected) failures.Add($"case \"{c.Name}\": expected {expected?.ToString() ?? "valid"} but Core gave {actual?.ToString() ?? "valid"}");
            else if (c.Valid && !stored.SequenceEqual(c.Stored!))
                failures.Add($"case \"{c.Name}\": expected [{string.Join(", ", c.Stored!)}] but Core stored [{string.Join(", ", stored)}]");
        }

        failures.Should().BeEmpty("pictures-v1.json is the truth for the pill slot rules");
    }

    [Fact]
    public void Pill_slots_are_kept_only_while_the_picture_is_pills()
    {
        List<PillSlot> current = [new("Morning", "Iron")];
        PillSlotChange Sent(List<PillSlot?>? slots) => new(slots, false, null, false);

        PictureRules.ApplyPillSlots(current, [], HabitPicture.Pills, 1, Sent(null)).Slots.Should().Equal(current);
        PictureRules.ApplyPillSlots(current, [], HabitPicture.Pills, 1, Sent([new("Bedtime", "")])).Slots.Should().Equal(new PillSlot("Bedtime", ""));
        PictureRules.ApplyPillSlots(current, [], HabitPicture.Pills, 1, Sent([])).Slots.Should().BeEmpty();
        PictureRules.ApplyPillSlots(current, [], HabitPicture.Bottle, 1, Sent(null)).Slots.Should().BeEmpty();
        PictureRules.ApplyPillSlots(current, [], null, 1, Sent([])).Slots.Should().BeEmpty();
        PictureRules.ApplyPillSlots(current, [], HabitPicture.Bottle, 1, Sent([new("Morning", "")])).Error
            .Should().Be(new PictureError("pillSlots", "Only for the pills picture."));
    }

    private sealed record SlotIn(string? Name, string? Note, string? Time);

    private sealed record StateIn(List<SlotIn> Slots, List<string> ReminderTimes);

    private sealed record ChangeIn(List<SlotIn?>? Slots, bool TimesSent, List<string>? ReminderTimes, bool ClearReminder);

    private sealed record PillSlotWriteCase(string Name, string? Picture, int TimesPerDay, StateIn Current, ChangeIn Change, bool Valid,
        List<SlotIn>? Slots, List<string>? ReminderTimes, string? Field, string? Message);

    [Fact]
    public void Core_writes_pill_slot_times_as_the_fixture_says()
    {
        var cases = Fixture()["pillSlotWriteCases"]!.AsArray();
        cases.Should().NotBeEmpty();

        var failures = new List<string>();
        foreach (var node in cases)
        {
            var c = node.Deserialize<PillSlotWriteCase>(Json)!;
            var change = new PillSlotChange(c.Change.Slots?.Select(s => s is null ? null : Slot(s)).ToList(), c.Change.TimesSent,
                c.Change.ReminderTimes?.Select(Time).ToList(), c.Change.ClearReminder);
            var actual = PictureRules.ApplyPillSlots(c.Current.Slots.Select(Slot).ToList(), c.Current.ReminderTimes.Select(Time).ToList(),
                Parse<HabitPicture>(c.Picture), c.TimesPerDay, change);
            var expected = c.Valid ? null : new PictureError(c.Field!, c.Message!);
            if (actual.Error != expected)
                failures.Add($"case \"{c.Name}\": expected {expected?.ToString() ?? "valid"} but Core gave {actual.Error?.ToString() ?? "valid"}");
            else if (c.Valid && !(actual.Slots.SequenceEqual(c.Slots!.Select(Slot)) && actual.ReminderTimes.SequenceEqual(c.ReminderTimes!.Select(Time))))
                failures.Add($"case \"{c.Name}\": Core stored [{string.Join(", ", actual.Slots)}] with [{string.Join(", ", actual.ReminderTimes)}]");
        }

        failures.Should().BeEmpty("pictures-v1.json is the truth for the pill slot times");
    }

    private static PillSlot Slot(SlotIn s) => new(s.Name ?? "", s.Note ?? "", s.Time is null ? null : Time(s.Time));

    private static TimeOnly Time(string value)
        => WireFormat.TryParseTime(value, out var time) ? time : throw new InvalidOperationException($"Bad time {value} in the fixture.");

    private static T? Parse<T>(string? name) where T : struct, Enum
        => name is null ? null
            : WireFormat.TryParse<T>(name, out var value) ? value : throw new InvalidOperationException($"Unknown name {name} in the fixture.");

    private static string RepoRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, "Ember.slnx"))) return dir.FullName;
        throw new InvalidOperationException("Ember.slnx not found above the test output directory.");
    }
}
