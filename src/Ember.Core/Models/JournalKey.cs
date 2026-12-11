namespace Ember.Core.Models;

/// <summary>
/// The user's Private mode key, wrapped on the client by a recovery-code-derived key and, optionally, by a passphrase-derived key.
/// The server never sees the unwrapped key. All binary fields are base64. The passphrase fields are all set or all null.
/// </summary>
public class JournalKey
{
    public Guid UserId { get; set; }

    /// <summary>Incremented on every change.</summary>
    public int Version { get; set; }

    /// <summary>The user is turning the private journal off: plaintext writes are accepted again until the key is deleted.</summary>
    public bool TurningOff { get; set; }

    public string? PassphraseSalt { get; set; }
    public int? PassphraseIterations { get; set; }
    public string? PassphraseIv { get; set; }
    public string? PassphraseWrapped { get; set; }

    /// <summary>Whether the key is also wrapped by a passphrase.</summary>
    public bool HasPassphrase => PassphraseWrapped is not null;

    public string RecoverySalt { get; set; } = string.Empty;
    public string RecoveryIv { get; set; } = string.Empty;
    public string RecoveryWrapped { get; set; } = string.Empty;

    public User User { get; set; } = null!;
}
