using System.Collections;
using System.Globalization;
using System.Text;
using System.Text.Json;
using Ember.Core.Privacy;

namespace Ember.Core.Document;

/// <summary>
/// The CSV form of a <see cref="DataDocument"/>: one row per record, discriminated by <c>record_type</c>, the CSV record type of the
/// record's section in the registry (<see cref="DocumentSection"/>). The account's own lists get rows of their own after the account row.
/// Columns are the records' properties as snake_case paths (a nested record's properties prefixed with its name, as in
/// <c>encrypted_iv</c>), in the order the record types first name them; a column that doesn't apply to a record type is empty.
/// A timestamp's column ends in <c>_utc</c> (<c>created_at_utc</c>); its values are <c>yyyy-MM-ddTHH:mm:ssZ</c>. A reference to a habit or
/// routine keeps its id column (names can repeat) and adds the name in <c>habit_name</c> or <c>routine_name</c> right after it; the Today
/// order lists names. Lists of values are joined with
/// <c>;</c>, other lists are one JSON array (empty when the list is) and every other value is written as in the document's JSON.
/// Rows end in CRLF. <see cref="Bytes"/> adds a UTF-8 byte order mark, so spreadsheets read umlauts and emoji right.
/// </summary>
public static class DocumentCsv
{
    private static readonly Dictionary<string, string> RecordTypes = DataLifecycle.Entities
        .Where(e => e.Section is not null)
        .ToDictionary(e => e.Section!.Path, e => e.Section!.RecordType);

    private static readonly JsonSerializerOptions CellJson = new(DataDocument.JsonOptions) { WriteIndented = false };

    private static readonly Lazy<string[]> Columns = new(() =>
    {
        var columns = new List<string> { "record_type" };
        foreach (var (_, cells) in Rows(typeof(DataDocument), null, Names.None))
            foreach (var (column, _) in cells)
                if (!columns.Contains(column)) columns.Add(column);
        return [.. columns];
    });

    /// <summary>The header row's columns, the same for every document.</summary>
    public static IReadOnlyList<string> Header => Columns.Value;

    /// <summary>The habit and routine names a document's references resolve to.</summary>
    private sealed record Names(IReadOnlyDictionary<Guid, string> Habits, IReadOnlyDictionary<Guid, string> Routines)
    {
        public static readonly Names None = new(new Dictionary<Guid, string>(), new Dictionary<Guid, string>());

        public static Names Of(DataDocument document)
            => new(document.Habits.ToDictionary(h => h.Id, h => h.Name), document.Routines.ToDictionary(r => r.Id, r => r.Name));

        /// <summary>A Today order entry (<c>h:&lt;id&gt;</c>, <c>r:&lt;id&gt;</c>) as the name it stands for; any other entry as it is.</summary>
        public string Entry(string entry)
            => entry.Length > 2 && Guid.TryParse(entry.AsSpan(2), out var id)
               && (entry[0] == 'h' ? Habits : entry[0] == 'r' ? Routines : null) is { } names && names.TryGetValue(id, out var name)
                ? name
                : entry;
    }

    /// <summary>The <see cref="Build"/> text as UTF-8 bytes behind a byte order mark.</summary>
    public static byte[] Bytes(DataDocument document)
        => [.. Encoding.UTF8.GetPreamble(), .. Encoding.UTF8.GetBytes(Build(document))];

    /// <summary>The CSV of <paramref name="document"/>, with the <see cref="Header"/> row first.</summary>
    public static string Build(DataDocument document)
    {
        var columns = Columns.Value;
        var csv = new StringBuilder();
        csv.AppendJoin(',', columns).Append("\r\n");
        foreach (var (recordType, cells) in Rows(typeof(DataDocument), document, Names.Of(document)))
        {
            var row = new string[columns.Length];
            Array.Fill(row, "");
            row[0] = recordType;
            foreach (var (column, value) in cells)
                row[Array.IndexOf(columns, column)] = value;
            csv.AppendJoin(',', row.Select((value, i) => Cell(value, formulaGuard: i > 0 && !IsBase64Column(columns[i])))).Append("\r\n");
        }
        return csv.ToString();
    }

    /// <summary>
    /// The rows of the document's sections, each with its record type and cells, sections in document order. With a null
    /// <paramref name="document"/>, one empty row per section, so the columns follow from the types alone.
    /// </summary>
    private static IEnumerable<(string RecordType, List<(string Column, string Value)> Cells)> Rows(Type type, DataDocument? document, Names names)
    {
        var cells = new List<(string, string)>();
        var sections = new List<(string Path, Type Type, object? Value)>();
        Flatten(type, document, "", "", cells, sections, names);
        if (cells.Any(c => c.Item1 != "format_version"))
            throw new InvalidOperationException("Every part of the data document but its format version must be a registered section.");
        return sections.SelectMany(s => SectionRows(s.Path, s.Type, s.Value, document is null, names));
    }

    private static IEnumerable<(string RecordType, List<(string Column, string Value)> Cells)> SectionRows(string path, Type type, object? value,
        bool typesOnly, Names names)
    {
        var element = ElementType(type);
        List<object?> records = typesOnly ? [null] : value switch
        {
            null => [],
            IEnumerable list when element is not null => [.. list.Cast<object?>()],
            _ => [value],
        };
        foreach (var record in records)
        {
            var cells = new List<(string, string)>();
            var children = new List<(string Path, Type Type, object? Value)>();
            Flatten(element ?? type, record, "", path, cells, children, names);
            yield return (RecordTypes[path], cells);
            foreach (var child in children)
                foreach (var row in SectionRows(child.Path, child.Type, child.Value, typesOnly, names))
                    yield return row;
        }
    }

    private static void Flatten(Type type, object? value, string prefix, string path, List<(string, string)> cells,
        List<(string Path, Type Type, object? Value)> sections, Names names)
    {
        foreach (var property in DataDocument.JsonOptions.GetTypeInfo(type).Properties)
        {
            var column = prefix + JsonNamingPolicy.SnakeCaseLower.ConvertName(property.Name);
            var childPath = path.Length == 0 ? property.Name : path + "." + property.Name;
            var item = value is null ? null : property.Get!(value);
            var element = ElementType(property.PropertyType);
            if (property.Name is "habitId" or "routineId" && IsValue(property.PropertyType))
            {
                var lookup = property.Name == "habitId" ? names.Habits : names.Routines;
                var name = item is Guid id && lookup.TryGetValue(id, out var found) ? found : Value(item);
                cells.Add((column, Value(item)));
                cells.Add((column[..^"_id".Length] + "_name", name));
            }
            else if (IsValue(property.PropertyType))
                cells.Add((Utc(property.PropertyType, column), Value(item)));
            else if (RecordTypes.ContainsKey(childPath))
                sections.Add((childPath, property.PropertyType, item));
            else if (property.Name == "todayOrder" && item is IEnumerable<string> order)
                cells.Add((column, string.Join(';', order.Select(names.Entry))));
            else if (element is not null && IsValue(element))
                cells.Add((column, item is null ? "" : string.Join(';', ((IEnumerable)item).Cast<object?>().Select(Value))));
            else if (element is not null)
                cells.Add((column, item is ICollection { Count: > 0 } ? JsonSerializer.Serialize(item, property.PropertyType, CellJson) : ""));
            else
                Flatten(property.PropertyType, item, column + "_", childPath, cells, sections, names);
        }
    }

    /// <summary>The column of a timestamp property ends in <c>_utc</c>, so nobody reads its values as local time.</summary>
    private static string Utc(Type type, string column)
        => (Nullable.GetUnderlyingType(type) ?? type) == typeof(DateTime) && !column.EndsWith("_utc", StringComparison.Ordinal)
            ? column + "_utc"
            : column;

    private static bool IsValue(Type type)
    {
        type = Nullable.GetUnderlyingType(type) ?? type;
        return type.IsPrimitive || type.IsEnum || type == typeof(string) || type == typeof(Guid) || type == typeof(DateTime)
               || type == typeof(DateOnly) || type == typeof(TimeOnly);
    }

    private static Type? ElementType(Type type)
        => type == typeof(string)
            ? null
            : type.GetInterfaces().Append(type)
                .FirstOrDefault(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IEnumerable<>))?.GetGenericArguments()[0];

    private static string Value(object? value)
    {
        switch (value)
        {
            case null: return "";
            case string text: return text;
            case DateTime time: return time.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture);
        }
        var json = JsonSerializer.SerializeToElement(value, value.GetType(), DataDocument.JsonOptions);
        return json.ValueKind == JsonValueKind.String ? json.GetString()! : json.GetRawText();
    }

    /// <summary>
    /// Whether <paramref name="column"/> holds base64 or a ciphertext envelope, written verbatim: the formula guard would corrupt a
    /// value that starts with <c>+</c>.
    /// </summary>
    private static bool IsBase64Column(string column)
        => column is "encrypted_iv" or "encrypted_ct" or "encrypted"
           || column.StartsWith("passphrase_", StringComparison.Ordinal) || column.StartsWith("recovery_", StringComparison.Ordinal);

    /// <summary>
    /// One CSV cell: with <paramref name="formulaGuard"/>, a value a spreadsheet would run as a formula (starting with <c>=</c>, <c>+</c>,
    /// <c>-</c> or <c>@</c>, also behind leading whitespace, or with a tab or carriage return) gets a leading <c>'</c>; a value with a comma,
    /// quote or line break is quoted.
    /// </summary>
    private static string Cell(string value, bool formulaGuard)
    {
        var trimmed = value.TrimStart(' ', '\t', '\r', '\n');
        if (formulaGuard && ((trimmed.Length > 0 && trimmed[0] is '=' or '+' or '-' or '@') || (value.Length > 0 && value[0] is '\t' or '\r')))
            value = "'" + value;

        return value.IndexOfAny([',', '"', '\r', '\n']) >= 0
            ? "\"" + value.Replace("\"", "\"\"") + "\""
            : value;
    }
}
