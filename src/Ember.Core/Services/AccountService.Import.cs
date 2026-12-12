using Ember.Core.Document;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

/// <summary>Import of a data document (format v3) into an account.</summary>
public partial class AccountService
{
    /// <summary>
    /// Applies <paramref name="document"/> to the user's account in <see cref="ApplyMode.Import"/>, in one transaction under the user's
    /// row lock, all or nothing (<see cref="DataApply"/>). The account may already hold records the document holds, so a retried upload
    /// writes nothing new. The document's journal key and a sealed "What helps me" list are never taken; a plaintext list is, when the
    /// account holds none, and only while the account has no journal key or it is turning off. Needs the health-data consent
    /// (<see cref="ApplyOutcome.ConsentRequired"/>). Doesn't reschedule reminders beyond the imported habits' and routines' next one.
    /// </summary>
    public async Task<ApplyResult> ImportAsync(Guid userId, DataDocument document, CancellationToken cancellationToken = default)
    {
        if (!await _consent.HasHealthDataConsentAsync(userId)) return ApplyResult.Of(ApplyOutcome.ConsentRequired);

        await using var transaction = await _db.Database.BeginTransactionAsync(cancellationToken);
        await _db.Database.ExecuteSqlAsync($"""SELECT 1 FROM "AspNetUsers" WHERE "Id" = {userId} FOR UPDATE""", cancellationToken);
        var result = await Apply.ApplyAsync(userId, document, ApplyMode.Import, cancellationToken);
        if (result.Outcome == ApplyOutcome.Applied) await transaction.CommitAsync(cancellationToken);
        return result;
    }

    private DataApply Apply => new(_db, _settings, _time);
}
