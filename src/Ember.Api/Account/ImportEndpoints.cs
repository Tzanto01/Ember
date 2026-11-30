using System.Diagnostics;
using System.Text.Json;
using System.Threading.RateLimiting;
using Ember.Api.Auth;
using Ember.Api.Hosting;
using Ember.Core.Document;
using Ember.Core.Services;
using Microsoft.AspNetCore.Mvc;

namespace Ember.Api.Account;

/// <summary>
/// <c>POST /api/me/import</c>: a data document (format v3) into the account (contract "Data document v3"). A v2 file answers 426
/// <c>update_required</c>, since only an updated app turns it into v3.
/// </summary>
internal static class ImportEndpoints
{
    public const long MaxBodyBytes = 5 * 1024 * 1024;

    private const int OldFormatVersion = 2;

    private const string NotEmptyMessage = "Import only works into an account without habits, routines, moods or journal entries.";

    private const string ForeignIdMessage = "This file can't be imported into this account.";

    public static RouteGroupBuilder MapImport(this RouteGroupBuilder api)
    {
        api.MapPost("/me/import", async (JsonElement body, HttpContext http, PartitionedRateLimiter<string> limiter, AccountService accounts,
            CancellationToken cancellationToken) =>
        {
            var userId = http.User.UserId();
            if (RateLimits.AcquireImport(limiter, http, userId) is { } rejected) return rejected;

            var read = DataDocumentReader.Read(body);
            if (read.FormatVersion == OldFormatVersion) return Problems.UpdateRequired();
            if (read.Document is not { } document)
                return Problems.Validation(read.Path is { Length: > 0 } path ? path : "body", read.Error ?? "Must be a data document.");

            var result = await accounts.ImportAsync(userId, document, cancellationToken);
            return result.Outcome switch
            {
                ApplyOutcome.Applied => Results.NoContent(),
                ApplyOutcome.Invalid => Problems.Validation(new Dictionary<string, string[]>(result.Errors)),
                ApplyOutcome.NotEmpty => Problems.Conflict(NotEmptyMessage),
                ApplyOutcome.ForeignId => Problems.Conflict(ForeignIdMessage),
                ApplyOutcome.ConsentRequired => Problems.ConsentRequired(),
                _ => throw new UnreachableException(),
            };
        }).WithMetadata(new RequestSizeLimitAttribute(MaxBodyBytes)).RequireRateLimiting(RateLimits.AuthPolicy);
        return api;
    }
}
