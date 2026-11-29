using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Ember.Core.Rules;

/// <summary>
/// The API's spelling of Core values. An enum member is its <see cref="JsonStringEnumMemberNameAttribute"/> name, else its name in
/// camelCase, as the API's <see cref="JsonStringEnumConverter"/> writes it; a time of day is <c>HH:mm</c>.
/// </summary>
public static class WireFormat
{
    /// <summary>The wire name of <paramref name="value"/>.</summary>
    public static string Name<T>(T value) where T : struct, Enum => Names<T>.ByValue[value];

    /// <summary>The defined member of <typeparamref name="T"/> whose wire name is exactly <paramref name="name"/> (case-sensitive); false for any other text.</summary>
    public static bool TryParse<T>(string? name, out T value) where T : struct, Enum
    {
        value = default;
        return name is not null && Names<T>.ByName.TryGetValue(name, out value);
    }

    /// <summary>Parses a time of day written as <c>HH:mm</c>.</summary>
    public static bool TryParseTime(string? value, out TimeOnly time)
        => TimeOnly.TryParseExact(value, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out time);

    /// <summary><paramref name="time"/> as <c>HH:mm</c>.</summary>
    public static string Time(TimeOnly time) => time.ToString("HH:mm", CultureInfo.InvariantCulture);

    private static class Names<T> where T : struct, Enum
    {
        public static readonly Dictionary<T, string> ByValue = Enum.GetValues<T>().ToDictionary(v => v, v =>
            typeof(T).GetField(v.ToString())!.GetCustomAttribute<JsonStringEnumMemberNameAttribute>()?.Name
            ?? JsonNamingPolicy.CamelCase.ConvertName(v.ToString()));

        public static readonly Dictionary<string, T> ByName = ByValue.ToDictionary(p => p.Value, p => p.Key, StringComparer.Ordinal);
    }
}
