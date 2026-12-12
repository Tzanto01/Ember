using Ember.Core.Models;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

/// <summary>Outcome of <see cref="JournalService.PutHelpsAsync"/>.</summary>
public enum HelpsWriteResult
{
    Saved,

    /// <summary>The stored version isn't the one the client last read. Nothing was written.</summary>
    VersionMismatch,

    /// <summary>A sealed list was sent while the private journal is off or turning off. Nothing was written.</summary>
    JournalOff,

    /// <summary>A plaintext list was sent while the private journal is on and not turning off. Nothing was written.</summary>
    JournalOn,

    /// <summary>The user hasn't agreed to the current health-data consent. Nothing was written.</summary>
    ConsentRequired,
}

/// <summary>
/// The "What helps me" list, in the journal's form: plaintext while the private journal is off or turning off, client-side ciphertext
/// while it is on.
/// </summary>
public partial class JournalService
{
    /// <summary>The user's stored list, or null when there is none.</summary>
    public Task<UserHelps?> GetHelpsAsync(Guid userId)
        => _db.UserHelps.AsNoTracking().FirstOrDefaultAsync(h => h.UserId == userId);

    /// <summary>
    /// Stores the list in exactly one form, <paramref name="encrypted"/> or <paramref name="items"/>, replacing the stored one, when the
    /// stored version is <paramref name="expectedVersion"/> (0 when there is none). A sealed list needs the private journal on and not
    /// turning off (<see cref="HelpsWriteResult.JournalOff"/>), a plaintext one the reverse (<see cref="HelpsWriteResult.JournalOn"/>);
    /// the journal key row is locked meanwhile so a turn-off can't slip in. Returns the new version on <see cref="HelpsWriteResult.Saved"/>.
    /// Needs the health-data consent (<see cref="HelpsWriteResult.ConsentRequired"/>). Callers validate the values.
    /// </summary>
    public async Task<(HelpsWriteResult Result, int Version)> PutHelpsAsync(Guid userId, string? encrypted, List<HelpItem>? items,
        int expectedVersion)
    {
        if ((encrypted is null) == (items is null)) throw new ArgumentException("Pass exactly one of encrypted and items.");
        if (!await _consent.HasHealthDataConsentAsync(userId)) return (HelpsWriteResult.ConsentRequired, 0);
        await using var transaction = await _db.Database.BeginTransactionAsync();
        var keyOn = (await _db.Database
            .SqlQuery<bool>($"""SELECT NOT "TurningOff" AS "Value" FROM "JournalKeys" WHERE "UserId" = {userId} FOR UPDATE""")
            .ToListAsync()).SingleOrDefault();
        if (encrypted is not null && !keyOn) return (HelpsWriteResult.JournalOff, 0);
        if (items is not null && keyOn) return (HelpsWriteResult.JournalOn, 0);

        var now = _time.GetUtcNow().UtcDateTime;
        if (expectedVersion == 0)
        {
            if (await _db.UserHelps.AnyAsync(h => h.UserId == userId)) return (HelpsWriteResult.VersionMismatch, 0);

            var helps = _db.UserHelps.Add(new UserHelps { UserId = userId, Encrypted = encrypted, Items = items, Version = 1, UpdatedAt = now }).Entity;
            try
            {
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                _db.Entry(helps).State = EntityState.Detached;
                return (HelpsWriteResult.VersionMismatch, 0);
            }
        }
        else if (await _db.UserHelps
                     .Where(h => h.UserId == userId && h.Version == expectedVersion)
                     .ExecuteUpdateAsync(s => s
                         .SetProperty(h => h.Encrypted, encrypted)
                         .SetProperty(h => h.Items, items)
                         .SetProperty(h => h.Version, h => h.Version + 1)
                         .SetProperty(h => h.UpdatedAt, now)) != 1)
        {
            return (HelpsWriteResult.VersionMismatch, 0);
        }

        await transaction.CommitAsync();
        return (HelpsWriteResult.Saved, expectedVersion + 1);
    }

    /// <summary>Deletes the user's list in either form, if there is one.</summary>
    public async Task DeleteHelpsAsync(Guid userId)
        => await _db.UserHelps.Where(h => h.UserId == userId).ExecuteDeleteAsync();
}
