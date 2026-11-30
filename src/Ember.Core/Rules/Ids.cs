using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Ember.Core.Rules;

/// <summary>The kinds of record whose int ids from before UUID ids have a derived <see cref="Ids.LegacyId"/>.</summary>
public enum IdKind { Habit, Routine, Mood }

/// <summary>
/// Record ids: a UUIDv7 for every new habit, routine and mood, and a derived UUIDv8 for those that had an int id before. The
/// derivation is shared with the TypeScript client and the migration SQL through <c>docs/contracts/fixtures/legacy-ids-v1.json</c>.
/// </summary>
public static class Ids
{
    private static readonly Lock Gate = new();
    private static Guid _last;

    /// <summary>
    /// A new UUIDv7, greater than every id this process made before, so records created in one go (and inserted by EF in key
    /// order) keep their creation order even within one millisecond.
    /// </summary>
    public static Guid New()
    {
        var id = Guid.CreateVersion7();
        lock (Gate)
        {
            if (id.CompareTo(_last) <= 0) id = Increment(_last);
            _last = id;
        }
        return id;
    }

    /// <summary>True for a UUIDv7 with the RFC 9562 variant, the only id a creator may choose for a new record.</summary>
    public static bool IsNew(Guid id) => id.Version == 7 && (id.Variant & 0xC) == 0x8;

    private static Guid Increment(Guid id)
    {
        Span<byte> bytes = stackalloc byte[16];
        id.TryWriteBytes(bytes, bigEndian: true, out _);
        for (var i = 15; i > 8 && ++bytes[i] == 0; i--) { }
        return new Guid(bytes, bigEndian: true);
    }

    /// <summary>
    /// The UUID of the record of <paramref name="kind"/> that had int id <paramref name="n"/>: the first 16 bytes of
    /// SHA-256(<c>ember-legacy:{kind}:{n}</c>) in big-endian order, with version 8 and the RFC 9562 variant.
    /// </summary>
    public static Guid LegacyId(IdKind kind, int n)
    {
        Span<byte> hash = stackalloc byte[SHA256.HashSizeInBytes];
        SHA256.HashData(Encoding.UTF8.GetBytes($"ember-legacy:{Name(kind)}:{n.ToString(CultureInfo.InvariantCulture)}"), hash);
        var bytes = hash[..16];
        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x80);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return new Guid(bytes, bigEndian: true);
    }

    /// <summary>
    /// Reads an id of <paramref name="kind"/> from text that may still hold an old one: a UUID with dashes (any case), or
    /// a positive int from before UUID ids in canonical form (digits only, no leading zero), which becomes its <see cref="LegacyId"/>. False for
    /// anything else.
    /// </summary>
    public static bool TryParse(IdKind kind, ReadOnlySpan<char> text, out Guid id)
    {
        if (Guid.TryParseExact(text, "D", out id)) return true;
        if (text is ['0', ..] || !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var n))
        {
            id = Guid.Empty;
            return false;
        }
        id = LegacyId(kind, n);
        return true;
    }

    /// <summary>The kind's name inside the hashed text: <c>habit</c>, <c>routine</c> or <c>mood</c>.</summary>
    public static string Name(IdKind kind) => kind switch
    {
        IdKind.Habit => "habit",
        IdKind.Routine => "routine",
        IdKind.Mood => "mood",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };
}
