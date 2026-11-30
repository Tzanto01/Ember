using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace Ember.Api.Hosting;

/// <summary>
/// Requests from clients older than UUID record ids: an int id of a habit, routine or mood in a route or a request body answers
/// 426 <c>update_required</c>, never 404 or 400, so an offline queue keeps its edits until the app is updated. A route is caught by
/// the <c>/api</c> fallback (<see cref="IsLegacyRoute"/>), since <c>{id:guid}</c> routes don't match digits. A body is caught while
/// it is read: <see cref="GuidConverter"/> (every <see cref="Guid"/> in a request body) and <see cref="KeyConverter"/> or
/// <see cref="KeyListConverter"/> (string fields holding <c>h:</c>, <c>r:</c> or <c>custom:</c> keys) mark the request and fail the
/// read, and the middleware turns the 400 that follows into 426. The import reads its file's ids with its own types, so files with
/// int ids still import.
/// </summary>
internal sealed partial class LegacyIds(RequestDelegate next)
{
    private sealed class Mark
    {
        public bool Seen;
    }

    private static readonly AsyncLocal<Mark?> Current = new();

    public async Task InvokeAsync(HttpContext http)
    {
        var mark = new Mark();
        Current.Value = mark;
        await next(http);
        if (mark.Seen && http.Response.StatusCode == StatusCodes.Status400BadRequest && !http.Response.HasStarted)
            await Problems.UpdateRequired().ExecuteAsync(http);
    }

    /// <summary>True for an <c>/api</c> path naming a habit, routine or mood by an int id, such as <c>/api/habits/12/days/2026-11-30</c>.</summary>
    public static bool IsLegacyRoute(PathString path) => LegacyRoute().IsMatch(path.Value ?? "");

    private static bool IsDigits(ReadOnlySpan<char> text) => !text.IsEmpty && !text.ContainsAnyExceptInRange('0', '9');

    private static bool IsLegacyKey(string? key)
        => key is not null && (key.StartsWith("h:", StringComparison.Ordinal) && IsDigits(key.AsSpan(2))
            || key.StartsWith("r:", StringComparison.Ordinal) && IsDigits(key.AsSpan(2))
            || key.StartsWith("custom:", StringComparison.Ordinal) && IsDigits(key.AsSpan(7)));

    private static JsonException Legacy()
    {
        if (Current.Value is { } mark) mark.Seen = true;
        return new JsonException("An int id where a UUID belongs.");
    }

    [GeneratedRegex(@"^/api/(habits|routines|moods)/[0-9]+(/|$)", RegexOptions.IgnoreCase)]
    private static partial Regex LegacyRoute();

    /// <summary>A record id as a UUID with dashes; a number or a string of digits is an old client's int id.</summary>
    public sealed class GuidConverter : JsonConverter<Guid>
    {
        public override Guid Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.String && reader.TryGetGuid(out var id)) return id;
            if (reader.TokenType == JsonTokenType.Number || reader.TokenType == JsonTokenType.String && IsDigits(reader.GetString()))
                throw Legacy();
            throw new JsonException("Must be a UUID.");
        }

        public override void Write(Utf8JsonWriter writer, Guid value, JsonSerializerOptions options) => writer.WriteStringValue(value);
    }

    /// <summary>A string that may hold a record key (<c>custom:&lt;id&gt;</c>); one with an int id is an old client's.</summary>
    public sealed class KeyConverter : JsonConverter<string>
    {
        public override string? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
            => reader.GetString() is var value && IsLegacyKey(value) ? throw Legacy() : value;

        public override void Write(Utf8JsonWriter writer, string value, JsonSerializerOptions options) => writer.WriteStringValue(value);
    }

    /// <summary>A list of record keys (<c>h:&lt;id&gt;</c>, <c>r:&lt;id&gt;</c>); one with an int id is an old client's.</summary>
    public sealed class KeyListConverter : JsonConverter<List<string?>>
    {
        public override List<string?> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            var keys = JsonSerializer.Deserialize<List<string?>>(ref reader, options)!;
            return keys.Any(IsLegacyKey) ? throw Legacy() : keys;
        }

        public override void Write(Utf8JsonWriter writer, List<string?> value, JsonSerializerOptions options)
            => JsonSerializer.Serialize(writer, value, options);
    }
}
