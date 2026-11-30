using System.Text.Json;
using System.Text.Json.Serialization;

namespace Ember.Core.Document;

/// <summary>
/// What reading a file as a <see cref="DataDocument"/> gave: the document, or the first problem at its document path (<c>""</c> for the
/// whole file). <c>FormatVersion</c> is the file's <c>formatVersion</c> (or, in files before v3, <c>format_version</c>) when it is a
/// whole number, so a caller can tell an older format from a broken file.
/// </summary>
public sealed record DataDocumentRead(DataDocument? Document, int? FormatVersion, string? Path = null, string? Error = null);

/// <summary>
/// Reads a data document strictly: only <c>formatVersion</c> <see cref="DataDocument.CurrentFormatVersion"/>, every member the records
/// declare present (null where the record allows it) and no other member. What the values mean is checked when the document is applied.
/// </summary>
public static class DataDocumentReader
{
    private static readonly JsonSerializerOptions Options = new(DataDocument.JsonOptions)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectNullableAnnotations = true,
        RespectRequiredConstructorParameters = true,
    };

    /// <summary>Reads <paramref name="json"/> as a data document.</summary>
    public static DataDocumentRead Read(JsonElement json)
    {
        var version = Version(json, "formatVersion") ?? Version(json, "format_version");
        if (version != DataDocument.CurrentFormatVersion)
            return new DataDocumentRead(null, version, "formatVersion", $"Must be {DataDocument.CurrentFormatVersion}.");

        try
        {
            return json.Deserialize<DataDocument>(Options) is { } document
                ? new DataDocumentRead(document, version)
                : new DataDocumentRead(null, version, "", "Must be a data document.");
        }
        catch (JsonException e)
        {
            return new DataDocumentRead(null, version, e.Path is { Length: > 2 } path ? path[2..] : "",
                "Is missing, has the wrong type or format, or isn't part of this format.");
        }
    }

    private static int? Version(JsonElement json, string member)
        => json.ValueKind == JsonValueKind.Object && json.TryGetProperty(member, out var value)
            && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)
                ? number
                : null;
}
