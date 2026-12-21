using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace Ember.Api.Journal;

/// <summary>
/// The live device links (contract "Device link"): at most one per user, in memory only, so a restart drops them. The server relays
/// the two devices' public keys (the offer from the scanning device, then the reveal from the new device) and the encrypted journal key
/// between two sessions of the user and can read the key with neither.
/// </summary>
internal sealed class JournalLinks(TimeProvider time)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(5);

    /// <param name="Id">16 random bytes, base64url without padding.</param>
    /// <param name="CreatorSession">The sign-in session that created the link; only it reveals, and only it and the offering session read the key.</param>
    public sealed record Link(string Id, Guid CreatorSession, DateTimeOffset ExpiresAt, string? OfferKey = null,
        Guid? OfferSession = null, string? RevealKey = null, string? Iv = null, string? Ct = null);

    public enum WriteResult { Saved, NotFound, AlreadyOffered, OwnLink, NoOffer, NotCreator, AlreadyRevealed, NotOfferer, NotRevealed, KeyPosted }

    private readonly Dictionary<Guid, Link> _links = [];
    private readonly Lock _lock = new();

    /// <summary>Starts a link for <paramref name="userId"/>, replacing the user's previous one, and drops every expired link.</summary>
    public Link Create(Guid userId, Guid session)
    {
        var now = time.GetUtcNow();
        var link = new Link(Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16)), session, now + Lifetime);
        lock (_lock)
        {
            foreach (var expired in _links.Where(e => e.Value.ExpiresAt <= now).Select(e => e.Key).ToList())
                _links.Remove(expired);
            _links[userId] = link;
        }
        return link;
    }

    /// <summary>The user's live link with <paramref name="id"/>, or null when it is missing or expired.</summary>
    public Link? Find(Guid userId, string id)
    {
        lock (_lock) return Live(userId, id);
    }

    /// <summary>Records the first offer: the offering session and its public key.</summary>
    public (WriteResult Result, Link? Link) Offer(Guid userId, string id, Guid session, string publicKey)
    {
        lock (_lock)
        {
            if (Live(userId, id) is not { } link) return (WriteResult.NotFound, null);
            if (link.OfferSession is not null) return (WriteResult.AlreadyOffered, link);
            if (link.CreatorSession == session) return (WriteResult.OwnLink, link);
            return (WriteResult.Saved, _links[userId] = link with { OfferKey = publicKey, OfferSession = session });
        }
    }

    /// <summary>Records the new device's public key, once, from the creating session after the offer.</summary>
    public (WriteResult Result, Link? Link) Reveal(Guid userId, string id, Guid session, string publicKey)
    {
        lock (_lock)
        {
            if (Live(userId, id) is not { } link) return (WriteResult.NotFound, null);
            if (link.CreatorSession != session) return (WriteResult.NotCreator, link);
            if (link.OfferSession is null) return (WriteResult.NoOffer, link);
            if (link.RevealKey is not null) return (WriteResult.AlreadyRevealed, link);
            return (WriteResult.Saved, _links[userId] = link with { RevealKey = publicKey });
        }
    }

    /// <summary>Records the encrypted key, once, from the offering session after the reveal.</summary>
    public (WriteResult Result, Link? Link) PostKey(Guid userId, string id, Guid session, string iv, string ct)
    {
        lock (_lock)
        {
            if (Live(userId, id) is not { } link) return (WriteResult.NotFound, null);
            if (link.OfferSession is not { } offerer) return (WriteResult.NoOffer, link);
            if (offerer != session) return (WriteResult.NotOfferer, link);
            if (link.RevealKey is null) return (WriteResult.NotRevealed, link);
            if (link.Ct is not null) return (WriteResult.KeyPosted, link);
            return (WriteResult.Saved, _links[userId] = link with { Iv = iv, Ct = ct });
        }
    }

    /// <summary>Ends the user's live link with <paramref name="id"/>; false when it is missing or expired.</summary>
    public bool Delete(Guid userId, string id)
    {
        lock (_lock) return Live(userId, id) is not null && _links.Remove(userId);
    }

    /// <summary>Ends the user's link, if any, when the journal key is turned off or deleted.</summary>
    public void Clear(Guid userId)
    {
        lock (_lock) _links.Remove(userId);
    }

    private Link? Live(Guid userId, string id)
    {
        if (!_links.TryGetValue(userId, out var link)) return null;
        if (link.ExpiresAt <= time.GetUtcNow())
        {
            _links.Remove(userId);
            return null;
        }
        return CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(link.Id), Encoding.UTF8.GetBytes(id)) ? link : null;
    }
}
