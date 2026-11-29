using System.Diagnostics.CodeAnalysis;
using System.Globalization;

namespace Ember.Api.Hosting;

/// <summary>
/// An app version as Android's <c>versionName</c> carries it: 1 to 4 dot-separated numbers, then optionally a <c>-</c>
/// pre-release of dot-separated identifiers (for example <c>0.10.0-beta.5</c>) and a <c>+</c> build suffix, which is ignored.
/// Ordered like SemVer: missing numbers count as 0, a pre-release comes before its release, and pre-release identifiers
/// compare numerically when both are numbers, else ordinally, with numbers first.
/// </summary>
internal sealed class AppVersion : IComparable<AppVersion>
{
    private const int Parts = 4;

    private readonly int[] _numbers;
    private readonly string[] _preRelease;

    private AppVersion(int[] numbers, string[] preRelease)
    {
        _numbers = numbers;
        _preRelease = preRelease;
    }

    public static bool TryParse(string? value, [NotNullWhen(true)] out AppVersion? version)
    {
        version = null;
        if (string.IsNullOrEmpty(value)) return false;
        var plus = value.IndexOf('+');
        var text = plus < 0 ? value : value[..plus];
        var dash = text.IndexOf('-');
        var core = (dash < 0 ? text : text[..dash]).Split('.');
        string[] preRelease = dash < 0 ? [] : text[(dash + 1)..].Split('.');
        if (core.Length > Parts) return false;
        var numbers = new int[Parts];
        for (var i = 0; i < core.Length; i++)
            if (!int.TryParse(core[i], NumberStyles.None, CultureInfo.InvariantCulture, out numbers[i])) return false;
        if (preRelease.Any(id => id.Length == 0 || !id.All(c => char.IsAsciiLetterOrDigit(c) || c == '-'))) return false;
        version = new AppVersion(numbers, preRelease);
        return true;
    }

    public int CompareTo(AppVersion? other)
    {
        if (other is null) return 1;
        for (var i = 0; i < Parts; i++)
            if (_numbers[i] != other._numbers[i]) return _numbers[i].CompareTo(other._numbers[i]);
        if (_preRelease.Length == 0 || other._preRelease.Length == 0)
            return other._preRelease.Length.CompareTo(_preRelease.Length);
        for (var i = 0; i < Math.Min(_preRelease.Length, other._preRelease.Length); i++)
            if (CompareIdentifiers(_preRelease[i], other._preRelease[i]) is var order and not 0) return order;
        return _preRelease.Length.CompareTo(other._preRelease.Length);
    }

    private static int CompareIdentifiers(string a, string b)
    {
        var aNumber = a.All(char.IsAsciiDigit);
        var bNumber = b.All(char.IsAsciiDigit);
        if (aNumber != bNumber) return aNumber ? -1 : 1;
        if (!aNumber) return string.CompareOrdinal(a, b);
        a = a.TrimStart('0');
        b = b.TrimStart('0');
        return a.Length != b.Length ? a.Length.CompareTo(b.Length) : string.CompareOrdinal(a, b);
    }
}
