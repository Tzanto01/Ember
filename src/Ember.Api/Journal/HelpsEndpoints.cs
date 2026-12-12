using System.Security.Claims;
using Ember.Api.Hosting;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Api.Journal;

/// <summary>
/// The "What helps me" list (contract "Companion extras v1.17" and "What helps me in plaintext v1.46"): plaintext <c>items</c> while the
/// private journal is off or turning off, end-to-end encrypted while it is on.
/// </summary>
internal static class HelpsEndpoints
{
    public sealed record HelpsRequest(string? Encrypted, List<HelpItem?>? Items, int? Version);
    public sealed record HelpsDto(string? Encrypted, List<HelpItem>? Items, int Version);
    public sealed record HelpsVersionDto(int Version);

    public static RouteGroupBuilder MapHelps(this RouteGroupBuilder api)
    {
        api.MapGet("/me/helps", async (ClaimsPrincipal principal, JournalService journal) =>
            await journal.GetHelpsAsync(principal.UserId()) is { } helps
                ? Results.Ok(new HelpsDto(helps.Encrypted, helps.Items, helps.Version))
                : Problems.NotFound());

        api.MapPut("/me/helps", async (HelpsRequest request, ClaimsPrincipal principal, ConsentService consent, JournalService journal) =>
        {
            var userId = principal.UserId();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();

            var errors = new Dictionary<string, string[]>();
            List<HelpItem>? items = null;
            if ((request.Encrypted is null) == (request.Items is null))
                errors["encrypted"] = ["Send either encrypted or items."];
            else if (request.Items is not null)
                items = JournalValidation.HelpItems(request.Items, errors);
            else if (request.Encrypted is not { Length: > 0 and <= UserHelps.MaxEncryptedLength })
                errors["encrypted"] = [$"Must be 1 to {UserHelps.MaxEncryptedLength} characters."];
            if (request.Version is not >= 0) errors["version"] = ["Must be the version you last read, 0 when there was none."];
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, version) = await journal.PutHelpsAsync(userId, items is null ? request.Encrypted : null, items, request.Version!.Value);
            return result switch
            {
                HelpsWriteResult.Saved => Results.Ok(new HelpsVersionDto(version)),
                HelpsWriteResult.JournalOff => Problems.Conflict("The private journal is off or turning off."),
                HelpsWriteResult.JournalOn => Problems.Validation(new Dictionary<string, string[]>
                {
                    ["items"] = ["Private mode is on. Reload and try again."],
                }),
                HelpsWriteResult.ConsentRequired => Problems.ConsentRequired(),
                _ => Problems.Conflict("Another device saved this list meanwhile. Reload and try again."),
            };
        });

        api.MapDelete("/me/helps", async (ClaimsPrincipal principal, JournalService journal) =>
        {
            await journal.DeleteHelpsAsync(principal.UserId());
            return Results.NoContent();
        });

        return api;
    }
}
