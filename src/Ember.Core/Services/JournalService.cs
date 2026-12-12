using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

/// <summary>An opaque client-side AES-GCM blob of the private journal (base64 <paramref name="Iv"/> and <paramref name="Text"/>).</summary>
public sealed record JournalCipher(int Version, string Iv, string Text);

/// <summary>The Private mode state of an account: whether a key exists, and how many entries, own moods, habits' pill slot texts and "What helps me" lists are stored in each form.</summary>
public sealed record JournalState(bool Encrypted, bool TurningOff, int PlaintextLeft, int EncryptedLeft);

/// <summary>Outcome of creating or editing an own mood.</summary>
public enum MoodWriteResult
{
    Saved,

    /// <summary>The mood isn't the user's. Nothing was written.</summary>
    NotFound,

    /// <summary>The write would leave more than <see cref="JournalService.MaxActiveMoodsPerUser"/> non-archived moods. Nothing was written.</summary>
    LimitReached,

    /// <summary>The user hasn't agreed to the current health-data consent. Nothing was written.</summary>
    ConsentRequired,

    /// <summary>A create whose chosen id is already one of the user's moods, which comes back as stored. Nothing was written.</summary>
    Exists,

    /// <summary>A create whose chosen id belongs to another account. Nothing was written.</summary>
    IdTaken,
}

/// <summary>Outcome of writing a day note or a habit note.</summary>
public enum NoteWriteResult
{
    Saved,

    /// <summary>The habit isn't the user's. Nothing was written.</summary>
    NotFound,

    /// <summary>The user hasn't agreed to the current health-data consent. Nothing was written.</summary>
    ConsentRequired,
}

/// <summary>
/// The journal for the day, own moods, the private-journal key and the "What helps me" list. Never shown by the bot, notifications or
/// the weekly summary.
/// </summary>
public partial class JournalService
{
    private readonly EmberDbContext _db;
    private readonly TimeProvider _time;
    private readonly ConsentService _consent;

    /// <param name="consent">Answers whether the user agreed to store health data, which writing notes, own moods and the "What helps me" list needs.</param>
    public JournalService(EmberDbContext db, TimeProvider time, ConsentService consent)
    {
        _db = db;
        _time = time;
        _consent = consent;
    }

    /// <summary>Most non-archived own moods a single user can have.</summary>
    public const int MaxActiveMoodsPerUser = 20;

    /// <summary>The user's day notes from <paramref name="from"/> to <paramref name="to"/> (inclusive), oldest first.</summary>
    public Task<List<DayNote>> GetDayNotesAsync(Guid userId, DateOnly from, DateOnly to)
        => _db.DayNotes
            .AsNoTracking()
            .Where(n => n.UserId == userId && n.Date >= from && n.Date <= to)
            .OrderBy(n => n.Date)
            .ToListAsync();

    /// <summary>The user's day note for <paramref name="date"/>, or null.</summary>
    public Task<DayNote?> GetDayNoteAsync(Guid userId, DateOnly date)
        => _db.DayNotes.AsNoTracking().FirstOrDefaultAsync(n => n.UserId == userId && n.Date == date);

    /// <summary>
    /// Replaces the user's day note for <paramref name="date"/> with plaintext <paramref name="text"/>/<paramref name="mood"/> or,
    /// when <paramref name="cipher"/> is set, with that blob (clearing the other form). With nothing set the note is deleted and
    /// <see cref="NoteWriteResult.Saved"/> returned without a note, consent or not; any other write needs the health-data consent
    /// (<see cref="NoteWriteResult.ConsentRequired"/>). Callers validate the values and the date range.
    /// </summary>
    public async Task<(NoteWriteResult Result, DayNote? Note)> SetDayNoteAsync(Guid userId, DateOnly date, string? text, string? mood,
        JournalCipher? cipher)
    {
        if (text is null && mood is null && cipher is null)
        {
            await DeleteDayNoteAsync(userId, date);
            return (NoteWriteResult.Saved, null);
        }
        if (!await _consent.HasHealthDataConsentAsync(userId)) return (NoteWriteResult.ConsentRequired, null);

        var note = await _db.DayNotes.FirstOrDefaultAsync(n => n.UserId == userId && n.Date == date);
        var isNew = note is null;
        note ??= _db.DayNotes.Add(new DayNote { UserId = userId, Date = date }).Entity;
        ApplyDayNote(note, text, mood, cipher);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException) when (isNew)
        {
            _db.Entry(note).State = EntityState.Detached;
            note = await _db.DayNotes.FirstOrDefaultAsync(n => n.UserId == userId && n.Date == date);
            if (note is null) throw;
            ApplyDayNote(note, text, mood, cipher);
            await _db.SaveChangesAsync();
        }
        return (NoteWriteResult.Saved, note);
    }

    /// <summary>Deletes the user's day note for <paramref name="date"/>, if there is one.</summary>
    public async Task DeleteDayNoteAsync(Guid userId, DateOnly date)
        => await _db.DayNotes.Where(n => n.UserId == userId && n.Date == date).ExecuteDeleteAsync();

    /// <summary>
    /// The notes on the user's habits from <paramref name="from"/> to <paramref name="to"/> (inclusive), oldest first, only of
    /// <paramref name="habitId"/> when set.
    /// </summary>
    public Task<List<HabitNote>> GetHabitNotesAsync(Guid userId, DateOnly from, DateOnly to, Guid? habitId = null)
        => _db.HabitNotes
            .AsNoTracking()
            .Where(n => n.Habit.UserId == userId && n.Date >= from && n.Date <= to && (habitId == null || n.HabitId == habitId))
            .OrderBy(n => n.Date).ThenBy(n => n.HabitId)
            .ToListAsync();

    /// <summary>
    /// Replaces the note on the user's habit <paramref name="habitId"/> for <paramref name="date"/> with plaintext <paramref name="text"/>
    /// or, when <paramref name="cipher"/> is set, with that blob (clearing the other form). Needs the health-data consent
    /// (<see cref="NoteWriteResult.ConsentRequired"/>); <see cref="NoteWriteResult.NotFound"/> when the habit isn't the user's.
    /// Callers validate the values and the date range.
    /// </summary>
    public async Task<(NoteWriteResult Result, HabitNote? Note)> SetHabitNoteAsync(Guid userId, Guid habitId, DateOnly date, string? text,
        JournalCipher? cipher)
    {
        if (!await _consent.HasHealthDataConsentAsync(userId)) return (NoteWriteResult.ConsentRequired, null);
        if (!await _db.Habits.AnyAsync(h => h.Id == habitId && h.UserId == userId)) return (NoteWriteResult.NotFound, null);

        var note = await _db.HabitNotes.FirstOrDefaultAsync(n => n.HabitId == habitId && n.Date == date);
        var isNew = note is null;
        note ??= _db.HabitNotes.Add(new HabitNote { HabitId = habitId, Date = date }).Entity;
        ApplyHabitNote(note, text, cipher);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException) when (isNew)
        {
            _db.Entry(note).State = EntityState.Detached;
            note = await _db.HabitNotes.FirstOrDefaultAsync(n => n.HabitId == habitId && n.Date == date);
            if (note is null)
            {
                if (!await _db.Habits.AnyAsync(h => h.Id == habitId && h.UserId == userId)) return (NoteWriteResult.NotFound, null);
                throw;
            }
            ApplyHabitNote(note, text, cipher);
            await _db.SaveChangesAsync();
        }
        return (NoteWriteResult.Saved, note);
    }

    /// <summary>Deletes the note on the user's habit for <paramref name="date"/>, if there is one. False when the habit isn't the user's.</summary>
    public async Task<bool> DeleteHabitNoteAsync(Guid userId, Guid habitId, DateOnly date)
    {
        if (!await _db.Habits.AnyAsync(h => h.Id == habitId && h.UserId == userId)) return false;

        await _db.HabitNotes.Where(n => n.HabitId == habitId && n.Date == date).ExecuteDeleteAsync();
        return true;
    }

    /// <summary>All the user's own moods, archived ones included, ordered by id.</summary>
    public Task<List<Mood>> GetMoodsAsync(Guid userId)
        => _db.Moods.AsNoTracking().Where(m => m.UserId == userId).OrderBy(m => m.CreatedAt).ThenBy(m => m.Id).ToListAsync();

    /// <summary>The user's own mood, or null when it doesn't exist or isn't theirs.</summary>
    public Task<Mood?> GetMoodAsync(Guid userId, Guid moodId)
        => _db.Moods.AsNoTracking().FirstOrDefaultAsync(m => m.Id == moodId && m.UserId == userId);

    /// <summary>
    /// Creates an own mood, plaintext (<paramref name="label"/>, <paramref name="emoji"/>) or encrypted (<paramref name="cipher"/>).
    /// Needs the health-data consent (<see cref="MoodWriteResult.ConsentRequired"/>). <paramref name="id"/> is the id the creator
    /// chose; null gets a new one. A chosen id that is already the user's mood returns it unchanged
    /// (<see cref="MoodWriteResult.Exists"/>), so a retried create stores nothing twice; one another account holds is
    /// <see cref="MoodWriteResult.IdTaken"/>. A concurrent create with the same id ends the same way through the primary key.
    /// </summary>
    public async Task<(MoodWriteResult Result, Mood? Mood)> AddMoodAsync(Guid userId, string? label, string? emoji, JournalCipher? cipher,
        bool archived, Guid? id = null)
    {
        if (!await _consent.HasHealthDataConsentAsync(userId)) return (MoodWriteResult.ConsentRequired, null);
        if (id is { } chosen && await ChosenMoodIdInUseAsync(userId, chosen) is { } inUse) return inUse;
        if (!archived && await CountActiveMoodsAsync(userId) >= MaxActiveMoodsPerUser)
            return (MoodWriteResult.LimitReached, null);

        var mood = new Mood { Id = id ?? Ids.New(), UserId = userId, Archived = archived, CreatedAt = _time.GetUtcNow().UtcDateTime };
        ApplyMood(mood, label, emoji, cipher);
        _db.Moods.Add(mood);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException e) when (id is not null && DbErrors.IsPrimaryKeyTaken(e, "Moods"))
        {
            _db.ChangeTracker.Clear();
            return await ChosenMoodIdInUseAsync(userId, mood.Id) ?? (MoodWriteResult.IdTaken, null);
        }
        return (MoodWriteResult.Saved, mood);
    }

    /// <summary>
    /// <see cref="MoodWriteResult.Exists"/> with the mood when <paramref name="id"/> is already one of the user's,
    /// <see cref="MoodWriteResult.IdTaken"/> when another account has it, null when it is free.
    /// </summary>
    private async Task<(MoodWriteResult Result, Mood? Mood)?> ChosenMoodIdInUseAsync(Guid userId, Guid id)
    {
        var owner = await _db.Moods.Where(m => m.Id == id).Select(m => (Guid?)m.UserId).FirstOrDefaultAsync();
        if (owner is null) return null;
        if (owner != userId) return (MoodWriteResult.IdTaken, null);
        return await GetMoodAsync(userId, id) is { } own ? (MoodWriteResult.Exists, own) : null;
    }

    /// <summary>
    /// Edits the user's own mood. A non-null <paramref name="label"/> stores it as plaintext with <paramref name="emoji"/>; a non-null
    /// <paramref name="cipher"/> stores it encrypted; with neither, only <paramref name="archived"/> (when set) changes. Needs the
    /// health-data consent (<see cref="MoodWriteResult.ConsentRequired"/>), checked before the mood is looked up.
    /// </summary>
    public async Task<(MoodWriteResult Result, Mood? Mood)> EditMoodAsync(Guid userId, Guid moodId, string? label, string? emoji,
        JournalCipher? cipher, bool? archived)
    {
        if (!await _consent.HasHealthDataConsentAsync(userId)) return (MoodWriteResult.ConsentRequired, null);
        var mood = await _db.Moods.FirstOrDefaultAsync(m => m.Id == moodId && m.UserId == userId);
        if (mood is null) return (MoodWriteResult.NotFound, null);
        if (archived == false && mood.Archived && await CountActiveMoodsAsync(userId) >= MaxActiveMoodsPerUser)
            return (MoodWriteResult.LimitReached, null);

        if (label is not null || cipher is not null) ApplyMood(mood, label, emoji, cipher);
        if (archived is { } a) mood.Archived = a;
        await _db.SaveChangesAsync();
        return (MoodWriteResult.Saved, mood);
    }

    /// <summary>The user's private-journal key, or null when the private journal is off.</summary>
    public Task<JournalKey?> GetJournalKeyAsync(Guid userId)
        => _db.JournalKeys.AsNoTracking().FirstOrDefaultAsync(k => k.UserId == userId);

    /// <summary>
    /// Creates the key (version 1) when <paramref name="ifVersion"/> is null and none exists, or replaces the wrapped material of the
    /// key at exactly <paramref name="ifVersion"/> (version + 1). Returns the stored key, or null when the condition didn't hold.
    /// </summary>
    public async Task<JournalKey?> PutJournalKeyAsync(Guid userId, JournalKey material, int? ifVersion)
    {
        if (ifVersion is not { } expected)
        {
            if (await _db.JournalKeys.AnyAsync(k => k.UserId == userId)) return null;

            material.UserId = userId;
            material.Version = 1;
            material.TurningOff = false;
            _db.JournalKeys.Add(material);
            try
            {
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateException)
            {
                _db.Entry(material).State = EntityState.Detached;
                return null;
            }
            return material;
        }

        var updated = await _db.JournalKeys
            .Where(k => k.UserId == userId && k.Version == expected)
            .ExecuteUpdateAsync(s => s
                .SetProperty(k => k.PassphraseSalt, material.PassphraseSalt)
                .SetProperty(k => k.PassphraseIterations, material.PassphraseIterations)
                .SetProperty(k => k.PassphraseIv, material.PassphraseIv)
                .SetProperty(k => k.PassphraseWrapped, material.PassphraseWrapped)
                .SetProperty(k => k.RecoverySalt, material.RecoverySalt)
                .SetProperty(k => k.RecoveryIv, material.RecoveryIv)
                .SetProperty(k => k.RecoveryWrapped, material.RecoveryWrapped)
                .SetProperty(k => k.Version, k => k.Version + 1));
        return updated == 1 ? await GetJournalKeyAsync(userId) : null;
    }

    /// <summary>Marks the key as turning off (version + 1 the first time). Returns the key, or null when there is none.</summary>
    public async Task<JournalKey?> TurnOffJournalAsync(Guid userId)
    {
        await _db.JournalKeys
            .Where(k => k.UserId == userId && !k.TurningOff)
            .ExecuteUpdateAsync(s => s
                .SetProperty(k => k.TurningOff, true)
                .SetProperty(k => k.Version, k => k.Version + 1));
        return await GetJournalKeyAsync(userId);
    }

    /// <summary>
    /// Deletes the key. With <paramref name="discardEncrypted"/>, first deletes every encrypted day note, habit note and own mood and a
    /// sealed "What helps me" list and drops every habit's sealed pill slot text, in one transaction; a plaintext list stays.
    /// Without it, returns false and deletes nothing while any encrypted entry, mood, pill slot text or list remains. The key row is locked
    /// first, so a pill slot text being sealed meanwhile (<see cref="HabitService.SealPillSlotsAsync"/>) is either seen or sealed
    /// before the key goes.
    /// </summary>
    public async Task<bool> DeleteJournalKeyAsync(Guid userId, bool discardEncrypted)
    {
        await using var transaction = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlAsync($"""SELECT 1 FROM "JournalKeys" WHERE "UserId" = {userId} FOR UPDATE""");
        if (discardEncrypted)
        {
            await _db.DayNotes.Where(n => n.UserId == userId && n.CipherVersion != null).ExecuteDeleteAsync();
            await _db.HabitNotes.Where(n => n.Habit.UserId == userId && n.CipherVersion != null).ExecuteDeleteAsync();
            await _db.Moods.Where(m => m.UserId == userId && m.CipherVersion != null).ExecuteDeleteAsync();
            await _db.Habits.Where(h => h.UserId == userId && h.PillSlotsCipherVersion != null)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(h => h.PillSlotsCipherVersion, (int?)null)
                    .SetProperty(h => h.PillSlotsCipherIv, (string?)null)
                    .SetProperty(h => h.PillSlotsCipherText, (string?)null));
            await _db.UserHelps.Where(h => h.UserId == userId && h.Encrypted != null).ExecuteDeleteAsync();
        }
        else if (await _db.DayNotes.AnyAsync(n => n.UserId == userId && n.CipherVersion != null)
            || await _db.HabitNotes.AnyAsync(n => n.Habit.UserId == userId && n.CipherVersion != null)
            || await _db.Moods.AnyAsync(m => m.UserId == userId && m.CipherVersion != null)
            || await _db.Habits.AnyAsync(h => h.UserId == userId && h.PillSlotsCipherVersion != null)
            || await _db.UserHelps.AnyAsync(h => h.UserId == userId && h.Encrypted != null))
        {
            return false;
        }

        await _db.JournalKeys.Where(k => k.UserId == userId).ExecuteDeleteAsync();
        await transaction.CommitAsync();
        return true;
    }

    /// <summary>The user's <see cref="JournalState"/> for <c>Me.journal</c>.</summary>
    public async Task<JournalState> GetJournalStateAsync(Guid userId)
    {
        var key = await GetJournalKeyAsync(userId);
        var plaintext = await _db.DayNotes.CountAsync(n => n.UserId == userId && n.CipherVersion == null)
            + await _db.HabitNotes.CountAsync(n => n.Habit.UserId == userId && n.CipherVersion == null)
            + await _db.Moods.CountAsync(m => m.UserId == userId && m.CipherVersion == null)
            + (key is null ? 0 : await PlaintextPillSlotTextCountAsync(userId)
                + await _db.UserHelps.CountAsync(h => h.UserId == userId && h.Items != null));
        var encrypted = await _db.DayNotes.CountAsync(n => n.UserId == userId && n.CipherVersion != null)
            + await _db.HabitNotes.CountAsync(n => n.Habit.UserId == userId && n.CipherVersion != null)
            + await _db.Moods.CountAsync(m => m.UserId == userId && m.CipherVersion != null)
            + await _db.Habits.CountAsync(h => h.UserId == userId && h.PillSlotsCipherVersion != null)
            + await _db.UserHelps.CountAsync(h => h.UserId == userId && h.Encrypted != null);
        return new JournalState(key is not null, key?.TurningOff == true, plaintext, encrypted);
    }

    /// <summary>How many of the user's pills habits still hold their slot names and notes in plaintext.</summary>
    private async Task<int> PlaintextPillSlotTextCountAsync(Guid userId)
    {
        var pills = (int)HabitPicture.Pills;
        return (await _db.Database.SqlQuery<int>($"""
            SELECT COUNT(*)::int AS "Value" FROM "Habits" AS h
            WHERE h."UserId" = {userId} AND h."Picture" = {pills} AND h."PillSlotsCipherVersion" IS NULL AND EXISTS (
                SELECT 1 FROM jsonb_array_elements(h."PillSlots") AS s(e) WHERE s.e ->> 'name' <> '' OR s.e ->> 'note' <> '')
            """).ToListAsync()).Single();
    }

    private Task<int> CountActiveMoodsAsync(Guid userId) => _db.Moods.CountAsync(m => m.UserId == userId && !m.Archived);

    private static void ApplyDayNote(DayNote note, string? text, string? mood, JournalCipher? cipher)
    {
        note.Text = cipher is null ? text : null;
        note.Mood = cipher is null ? mood : null;
        note.CipherVersion = cipher?.Version;
        note.CipherIv = cipher?.Iv;
        note.CipherText = cipher?.Text;
    }

    private static void ApplyHabitNote(HabitNote note, string? text, JournalCipher? cipher)
    {
        note.Text = cipher is null ? text : null;
        note.CipherVersion = cipher?.Version;
        note.CipherIv = cipher?.Iv;
        note.CipherText = cipher?.Text;
    }

    private static void ApplyMood(Mood mood, string? label, string? emoji, JournalCipher? cipher)
    {
        mood.Label = cipher is null ? label : null;
        mood.Emoji = cipher is null ? emoji : null;
        mood.CipherVersion = cipher?.Version;
        mood.CipherIv = cipher?.Iv;
        mood.CipherText = cipher?.Text;
    }
}
