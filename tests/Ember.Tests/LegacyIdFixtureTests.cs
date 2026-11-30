using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>
/// Keeps docs/contracts/fixtures/legacy-ids-v1.json (the derived UUIDs of int-era ids that the TypeScript client and the migration
/// SQL must also produce) equal to <see cref="Ids.LegacyId"/>. With <c>EMBER_WRITE_FIXTURES=1</c> it writes the file from Core
/// instead of asserting; the derivation must never change once records carry these ids.
/// </summary>
public class LegacyIdFixtureTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private static readonly int[] Numbers = [1, 2, 42, int.MaxValue];

    internal sealed record LegacyIdCase(string Kind, int N, string Id);

    internal static string FixturePath => Path.Combine(RulesFixtureTests.RepoRoot(), "docs", "contracts", "fixtures", "legacy-ids-v1.json");

    internal static List<LegacyIdCase> LoadCases()
    {
        var root = JsonNode.Parse(File.ReadAllText(FixturePath))!;
        root["version"]!.GetValue<int>().Should().Be(1);
        return root["cases"].Deserialize<List<LegacyIdCase>>(Json)!;
    }

    [Fact]
    public void Core_derives_the_fixture_ids()
    {
        if (Environment.GetEnvironmentVariable("EMBER_WRITE_FIXTURES") == "1") WriteFixture();

        var cases = LoadCases();
        cases.Select(c => (c.Kind, c.N)).Should().BeEquivalentTo(
            Enum.GetValues<IdKind>().SelectMany(kind => Numbers.Select(n => (Ids.Name(kind), n))));
        foreach (var c in cases)
            Ids.LegacyId(Enum.Parse<IdKind>(c.Kind, ignoreCase: true), c.N).ToString("D").Should().Be(c.Id, $"{c.Kind} {c.N}");
    }

    [Fact]
    public void Fixture_ids_are_lowercase_dashed_uuidv8_with_the_rfc_variant_and_unique()
    {
        var cases = LoadCases();
        cases.Select(c => c.Id).Should().OnlyHaveUniqueItems();
        foreach (var c in cases)
        {
            c.Id.Should().MatchRegex("^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", $"{c.Kind} {c.N}");
            Guid.Parse(c.Id).Version.Should().Be(8);
        }
    }

    [Fact]
    public void New_ids_made_within_one_millisecond_still_sort_in_creation_order()
    {
        var ids = Enumerable.Range(0, 2000).Select(_ => Ids.New()).ToList();

        ids.Should().BeInAscendingOrder().And.OnlyHaveUniqueItems();
        ids.Select(id => id.ToString("D")).Should().BeInAscendingOrder(StringComparer.Ordinal, "Postgres and the clients sort the text form");
        ids.Should().OnlyContain(id => id.Version == 7 && (id.Variant & 0b1100) == 0b1000);
    }

    private static void WriteFixture()
    {
        var root = new JsonObject
        {
            ["version"] = 1,
            ["about"] = "Derived UUIDs of records that had an int id before API v1.34. id = the first 16 bytes of SHA-256(UTF-8 \"ember-legacy:{kind}:{n}\"), "
                + "byte 6 = (byte 6 & 0x0f) | 0x80 (version 8), byte 8 = (byte 8 & 0x3f) | 0x80 (RFC 9562 variant), read big-endian and written "
                + "lowercase with dashes. kind is habit, routine or mood; n is the decimal int id without sign or leading zeros.",
            ["cases"] = JsonSerializer.SerializeToNode(
                Enum.GetValues<IdKind>().SelectMany(kind => Numbers.Select(n => new LegacyIdCase(Ids.Name(kind), n, Ids.LegacyId(kind, n).ToString("D")))),
                Json),
        };
        File.WriteAllText(FixturePath, root.ToJsonString(Json) + "\n");
    }
}
