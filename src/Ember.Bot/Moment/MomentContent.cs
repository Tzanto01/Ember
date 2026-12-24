using System.Collections.Frozen;
using System.Text.Json;
using Ember.Core.Localization;

namespace Ember.Bot.Moment;

/// <summary>One crisis line, an entry of the web app's <c>content/crisis-lines.{en,de}.json</c>.</summary>
internal sealed record CrisisLine(string Region, string Name, IReadOnlyList<string> Numbers, string Hours, string? Url);

/// <summary>
/// The exercises and crisis lines of the app's "I need a moment", read from the web app's own content files (embedded at build time). The
/// bot offers slow breathing and 5-4-3-2-1; the other exercises answer a feeling, which Discord is never asked for.
/// </summary>
internal static class MomentContent
{
    /// <summary>The region for a country without lines of its own.</summary>
    internal const string International = "INTL";

    private const string EuropeanUnion = "EU";

    /// <summary>The regions with lines of their own that are in the EU, where 112 works too.</summary>
    private static readonly FrozenSet<string> EuMembers = FrozenSet.Create("DE", "AT", "IE");

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private static readonly FrozenDictionary<string, string> Zones = Read<Dictionary<string, string>>("crisis-zones").ToFrozenDictionary();
    private static readonly FrozenDictionary<string, CrisisLine[]> Lines = PerLanguage<CrisisLine[]>("crisis-lines");
    private static readonly FrozenDictionary<string, Practice[]> Practices = PerLanguage<Practice[]>("practices");

    /// <summary>The regions of the country menu, in file order.</summary>
    internal static IReadOnlyList<string> Regions { get; } = [.. Lines[Languages.English].Select(l => l.Region).Distinct()];

    /// <summary>
    /// The region to show first: the one the account's time zone names, else Germany for a German text, else <see cref="International"/>.
    /// Discord's locale never picks a country: it says "en-US" for most people who read English, wherever they are.
    /// </summary>
    internal static string RegionFor(string? timezone, string language)
        => timezone is not null && Zones.TryGetValue(timezone, out var region) ? region
            : language == Languages.German ? "DE"
            : International;

    /// <summary>The lines of <paramref name="region"/>, with the EU's 112 after them in a member state.</summary>
    internal static IReadOnlyList<CrisisLine> LinesFor(string region, string language)
        => [.. Lines[language].Where(l => l.Region == region), .. EuMembers.Contains(region) ? Lines[language].Where(l => l.Region == EuropeanUnion) : []];

    /// <summary>Slow breathing: what stands before and after its paced step, and that step's pace in seconds, which the breathing picture is drawn with.</summary>
    internal static (string Title, IReadOnlyList<string> Before, IReadOnlyList<string> After, int Inhale, int Exhale, int Rounds) Breathing(string language)
    {
        var practice = Practices[language].Single(p => p.Id == "paced-breathing");
        var breath = practice.Steps.Single(s => s.Kind == "breath");
        return (practice.Title, TextsOf(practice.Steps.TakeWhile(s => s != breath)), TextsOf(practice.Steps.SkipWhile(s => s != breath)),
            breath.Inhale, breath.Exhale, breath.Rounds);
    }

    /// <summary>The title and steps of 5-4-3-2-1.</summary>
    internal static (string Title, IReadOnlyList<string> Texts) Grounding(string language)
    {
        var practice = Practices[language].Single(p => p.Id == "grounding-54321");
        return (practice.Title, TextsOf(practice.Steps));
    }

    private static string[] TextsOf(IEnumerable<Step> steps) => [.. steps.Select(s => s.Text).OfType<string>()];

    private static FrozenDictionary<string, T> PerLanguage<T>(string file)
        => new[] { Languages.English, Languages.German }.ToFrozenDictionary(l => l, l => Read<T>($"{file}.{l}"));

    private static T Read<T>(string file)
    {
        using var stream = typeof(MomentContent).Assembly.GetManifestResourceStream($"Ember.Bot.Content.{file}.json")
            ?? throw new InvalidOperationException($"The content file {file} is not embedded.");
        return JsonSerializer.Deserialize<T>(stream, Json) ?? throw new InvalidOperationException($"The content file {file} is empty.");
    }

    private sealed record Practice(string Id, string Title, IReadOnlyList<Step> Steps);

    private sealed record Step(string Kind, string? Text, int Inhale, int Exhale, int Rounds);
}
