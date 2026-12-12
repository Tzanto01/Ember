using System.Text.Json.Serialization;

namespace Ember.Core.Models;

/// <summary>
/// The user's "What helps me" list in one of two forms, like the journal: <see cref="Items"/> in plaintext while the private journal is
/// off or turning off, <see cref="Encrypted"/> (the day-note envelope, sealed on the client with the private-journal key) while it is on.
/// Exactly one of them is set. One row per account.
/// </summary>
public class UserHelps
{
    public Guid UserId { get; set; }

    /// <summary>The ciphertext envelope, at most <see cref="MaxEncryptedLength"/> characters, or null while the list is plaintext.</summary>
    public string? Encrypted { get; set; }

    /// <summary>The plaintext list in the client's order, or null while the list is sealed.</summary>
    public List<HelpItem>? Items { get; set; }

    /// <summary>Starts at 1 and is incremented on every save, for optimistic concurrency.</summary>
    public int Version { get; set; }

    public DateTime UpdatedAt { get; set; }

    public User User { get; set; } = null!;

    /// <summary>Most characters <see cref="Encrypted"/> may hold (16 KiB).</summary>
    public const int MaxEncryptedLength = 16 * 1024;

    /// <summary>Most items a list may hold.</summary>
    public const int MaxItems = 20;

    /// <summary>Most characters of an item's <see cref="HelpItem.Id"/> and <see cref="HelpItem.PracticeId"/>.</summary>
    public const int MaxItemIdLength = 64;

    /// <summary>Most characters of an item's trimmed <see cref="HelpItem.Text"/>.</summary>
    public const int MaxItemTextLength = 80;
}

/// <summary>
/// One entry of a plaintext "What helps me" list (<see cref="UserHelps.Items"/>): the client's id, the text, the id of the practice it
/// came from (left out of the JSON when null) and when it was added (UTC).
/// </summary>
public sealed record HelpItem(string Id, string Text,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? PracticeId, DateTime AddedAt);
