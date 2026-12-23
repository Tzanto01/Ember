using System.Security.Claims;
using Ember.Api.Auth;
using Ember.Api.Hosting;
using Ember.Core.Services;

namespace Ember.Api.Journal;

/// <summary>
/// Linking a new device to the private journal with a QR code (contract "Device link"): a short-lived relay between two sign-in
/// sessions of the same user, kept in <see cref="JournalLinks"/>. Every miss (missing, expired, another user's) is the same 404.
/// </summary>
internal static class JournalLinkEndpoints
{
    public sealed record JournalLinkCreatedDto(string Id, DateTime ExpiresAt);
    public sealed record JournalLinkPublicKeyDto(string PublicKey);
    public sealed record JournalLinkKeyDto(string Iv, string Ct);
    /// <param name="Offer">The scanning device's public key; null until one is offered.</param>
    /// <param name="Reveal">The new device's public key, whose hash its QR code carries; null until the new device reveals it.</param>
    /// <param name="Key">
    /// The encrypted journal key, only for the session that created the link and the one that sent it (so a sender whose answer got
    /// lost can tell its key arrived); null until it is posted.
    /// </param>
    public sealed record JournalLinkDto(DateTime ExpiresAt, JournalLinkPublicKeyDto? Offer, JournalLinkPublicKeyDto? Reveal,
        JournalLinkKeyDto? Key);
    public sealed record JournalLinkPublicKeyRequest(string? PublicKey);
    public sealed record JournalLinkKeyRequest(string? Iv, string? Ct);

    private const int PublicKeyBytes = 65;
    private const byte UncompressedPoint = 0x04;
    private const int IvBytes = 12;
    private const int CtBytes = 48;

    public static RouteGroupBuilder MapJournalLink(this RouteGroupBuilder api)
    {
        api.MapPost("/me/journal-link", async (ClaimsPrincipal principal, JournalService journal, JournalLinks links) =>
        {
            if (AuthSessions.IdOf(principal) is not { } session) return Problems.Unauthenticated();
            var userId = principal.UserId();
            if (await journal.GetJournalKeyAsync(userId) is not { TurningOff: false }) return Problems.NotFound();

            var link = links.Create(userId, session);
            return Results.Ok(new JournalLinkCreatedDto(link.Id, link.ExpiresAt.UtcDateTime));
        }).Produces<JournalLinkCreatedDto>();

        api.MapGet("/me/journal-link/{id}", (string id, ClaimsPrincipal principal, JournalLinks links) =>
            links.Find(principal.UserId(), id) is { } link ? Results.Ok(ToDto(link, AuthSessions.IdOf(principal))) : Problems.NotFound())
            .Produces<JournalLinkDto>();

        api.MapPost("/me/journal-link/{id}/offer", (string id, JournalLinkPublicKeyRequest request, ClaimsPrincipal principal,
            JournalLinks links) =>
        {
            if (AuthSessions.IdOf(principal) is not { } session) return Problems.Unauthenticated();
            if (InvalidPublicKey(request) is { } invalid) return invalid;

            var (result, link) = links.Offer(principal.UserId(), id, session, request.PublicKey!);
            return result switch
            {
                JournalLinks.WriteResult.Saved => Results.Ok(ToDto(link!, session)),
                JournalLinks.WriteResult.AlreadyOffered => Problems.Conflict("Another device already answered this code. Show a new code and try again."),
                JournalLinks.WriteResult.OwnLink => Problems.Conflict("Scan this code with your other device."),
                _ => Problems.NotFound(),
            };
        }).Produces<JournalLinkDto>();

        api.MapPost("/me/journal-link/{id}/reveal", (string id, JournalLinkPublicKeyRequest request, ClaimsPrincipal principal,
            JournalLinks links) =>
        {
            if (AuthSessions.IdOf(principal) is not { } session) return Problems.Unauthenticated();
            if (InvalidPublicKey(request) is { } invalid) return invalid;

            var (result, link) = links.Reveal(principal.UserId(), id, session, request.PublicKey!);
            return result switch
            {
                JournalLinks.WriteResult.Saved => Results.Ok(ToDto(link!, session)),
                JournalLinks.WriteResult.NotCreator => Problems.Conflict("Only the device that shows the code can answer."),
                JournalLinks.WriteResult.NoOffer => Problems.Conflict("Scan the code with your other device first."),
                JournalLinks.WriteResult.AlreadyRevealed => Problems.Conflict("This device already answered."),
                _ => Problems.NotFound(),
            };
        }).Produces<JournalLinkDto>();

        api.MapPost("/me/journal-link/{id}/key", (string id, JournalLinkKeyRequest request, ClaimsPrincipal principal,
            JournalLinks links) =>
        {
            if (AuthSessions.IdOf(principal) is not { } session) return Problems.Unauthenticated();
            var errors = new Dictionary<string, string[]>();
            if (Decoded(request.Iv, IvBytes) is null) errors["iv"] = [$"Must be base64 of {IvBytes} bytes."];
            if (Decoded(request.Ct, CtBytes) is null) errors["ct"] = [$"Must be base64 of {CtBytes} bytes."];
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, link) = links.PostKey(principal.UserId(), id, session, request.Iv!, request.Ct!);
            return result switch
            {
                JournalLinks.WriteResult.Saved => Results.Ok(ToDto(link!, session)),
                JournalLinks.WriteResult.NoOffer => Problems.Conflict("Scan the code on the new device first."),
                JournalLinks.WriteResult.NotOfferer => Problems.Conflict("Only the device that scanned the code can send the key."),
                JournalLinks.WriteResult.NotRevealed => Problems.Conflict("The new device hasn't answered yet."),
                JournalLinks.WriteResult.KeyPosted => Problems.Conflict("The key was already sent."),
                _ => Problems.NotFound(),
            };
        }).Produces<JournalLinkDto>();

        api.MapDelete("/me/journal-link/{id}", (string id, ClaimsPrincipal principal, JournalLinks links) =>
            links.Delete(principal.UserId(), id) ? Results.NoContent() : Problems.NotFound());

        return api;
    }

    private static IResult? InvalidPublicKey(JournalLinkPublicKeyRequest request)
        => Decoded(request.PublicKey, PublicKeyBytes) is [UncompressedPoint, ..] ? null
            : Problems.Validation("publicKey", $"Must be base64 of an uncompressed P-256 point ({PublicKeyBytes} bytes starting with 0x04).");

    /// <summary>The bytes of strict (padded, no whitespace) base64 of exactly <paramref name="length"/> bytes, or null.</summary>
    private static byte[]? Decoded(string? value, int length)
    {
        if (value?.Length != (length + 2) / 3 * 4 || value.Any(char.IsWhiteSpace)) return null;
        var bytes = new byte[length + 2];
        return Convert.TryFromBase64String(value, bytes, out var written) && written == length ? bytes[..length] : null;
    }

    private static JournalLinkDto ToDto(JournalLinks.Link link, Guid? session) => new(
        link.ExpiresAt.UtcDateTime,
        link.OfferKey is { } offer ? new JournalLinkPublicKeyDto(offer) : null,
        link.RevealKey is { } reveal ? new JournalLinkPublicKeyDto(reveal) : null,
        link is { Iv: { } iv, Ct: { } ct } && session is { } own && (link.CreatorSession == own || link.OfferSession == own)
            ? new JournalLinkKeyDto(iv, ct) : null);
}
