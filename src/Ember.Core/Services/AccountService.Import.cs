using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Privacy;
using Ember.Core.Rules;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

/// <summary>
/// The validated, not yet saved content of an export file for <see cref="AccountService.ImportAsync"/>. Habits reference their
/// routine through <see cref="Habit.Routine"/> and carry their <see cref="Habit.Logs"/>, <see cref="Habit.Slips"/>, <see cref="Habit.MadeItDays"/> and <see cref="Habit.Notes"/>; a day note whose mood is one of the
/// imported own moods has a null <see cref="DayNote.Mood"/> and that mood as <c>CustomMood</c>. <c>Settings</c> is the file's settings
/// change, checked by <see cref="SettingsValidation"/>, without a Today order: <c>TodayOrder</c> is the file's Today order as entries of
/// these habits and routines (null keeps the account's order, empty stores an empty one).
/// </summary>
public sealed record ImportData(
    IReadOnlyList<Routine> Routines, IReadOnlyList<Habit> Habits, IReadOnlyList<DayMark> DayMarks, IReadOnlyList<Mood> Moods,
    IReadOnlyList<(DayNote Note, Mood? CustomMood)> DayNotes, JournalKey? JournalKey, SettingsChange Settings,
    IReadOnlyList<ImportTodayOrderEntry>? TodayOrder = null);

/// <summary>One entry of <see cref="ImportData.TodayOrder"/>: exactly one of a habit or a routine of the same <see cref="ImportData"/>.</summary>
public sealed class ImportTodayOrderEntry
{
    private readonly Habit? _habit;
    private readonly Routine? _routine;

    private ImportTodayOrderEntry(Habit? habit, Routine? routine) => (_habit, _routine) = (habit, routine);

    /// <summary>The entry of <paramref name="habit"/>.</summary>
    public static ImportTodayOrderEntry Of(Habit habit) => new(habit, null);

    /// <summary>The entry of <paramref name="routine"/>.</summary>
    public static ImportTodayOrderEntry Of(Routine routine) => new(null, routine);

    /// <summary>The <see cref="UserSettings.TodayOrder"/> key once the entity is saved: <c>h:&lt;id&gt;</c> or <c>r:&lt;id&gt;</c>.</summary>
    public string Key => _habit is not null ? $"h:{_habit.Id}" : $"r:{_routine!.Id}";
}

/// <summary>Outcome of <see cref="AccountService.ImportAsync"/>.</summary>
public enum ImportResult
{
    Imported,

    /// <summary>The account already has habits, routines, own moods, day notes or low days. Nothing was written.</summary>
    NotEmpty,

    /// <summary>The file has a journal key and the account already has one. Nothing was written.</summary>
    JournalKeyExists,

    /// <summary>The user hasn't agreed to the current health-data consent. Nothing was written.</summary>
    ConsentRequired,
}

/// <summary>Import of an export file into an empty account: a data document (format v3) or, until the API switches, a v2 file.</summary>
public partial class AccountService
{
    /// <summary>Whether the user has no habits, routines, own moods, day notes or low days, so an import may write into the account.</summary>
    public async Task<bool> IsAccountEmptyAsync(Guid userId)
        => !await _db.Users.Where(u => u.Id == userId).AnyAsync(UserRows.HoldsAny(_db, ImportBlockers));

    private static readonly Type[] ImportBlockers = UserRows.Matching(e => e.BlocksImport);

    /// <summary>
    /// Writes <paramref name="data"/> into the user's account in one transaction, all or nothing, with new ids. Reminders are
    /// scheduled in the user's timezone; an imported journal key starts at version 1 and not turning off. The settings are stored with
    /// <see cref="UserSettingsService.StoreAsync"/>, a Today order with the new ids.
    /// </summary>
    public async Task<ImportResult> ImportAsync(Guid userId, ImportData data)
    {
        if (!await _consent.HasHealthDataConsentAsync(userId))
            return ImportResult.ConsentRequired;

        await using var transaction = await _db.Database.BeginTransactionAsync();
        await _db.Database.ExecuteSqlAsync($"""SELECT 1 FROM "AspNetUsers" WHERE "Id" = {userId} FOR UPDATE""");
        if (!await IsAccountEmptyAsync(userId))
            return ImportResult.NotEmpty;
        if (data.JournalKey is not null && await _db.JournalKeys.AnyAsync(k => k.UserId == userId))
            return ImportResult.JournalKeyExists;

        var tz = await _settings.GetTimeZoneAsync(userId);
        foreach (var routine in data.Routines)
        {
            routine.Id = Ids.New();
            routine.UserId = userId;
            routine.NextReminderUtc = HabitRules.NextReminderUtc(routine, tz, _time.GetUtcNow().UtcDateTime);
        }
        _db.Routines.AddRange(data.Routines);
        await _db.SaveChangesAsync();

        foreach (var habit in data.Habits)
        {
            habit.Id = Ids.New();
            habit.UserId = userId;
            habit.NextReminderUtc = HabitRules.NextReminderUtc(habit, tz, _time.GetUtcNow().UtcDateTime);
        }
        foreach (var mark in data.DayMarks) mark.UserId = userId;
        foreach (var mood in data.Moods) (mood.Id, mood.UserId) = (Ids.New(), userId);
        _db.Habits.AddRange(data.Habits);
        _db.DayMarks.AddRange(data.DayMarks);
        _db.Moods.AddRange(data.Moods);
        if (data.JournalKey is { } key)
        {
            key.UserId = userId;
            key.Version = 1;
            key.TurningOff = false;
            _db.JournalKeys.Add(key);
        }
        await _db.SaveChangesAsync();

        foreach (var (note, customMood) in data.DayNotes)
        {
            note.UserId = userId;
            if (customMood is not null) note.Mood = $"custom:{customMood.Id}";
            _db.DayNotes.Add(note);
        }
        await _db.SaveChangesAsync();

        var order = data.TodayOrder?.Select(e => (string?)e.Key).ToList();
        await _settings.StoreAsync(userId, order is null ? data.Settings : data.Settings with { TodayOrder = order });
        await transaction.CommitAsync();
        return ImportResult.Imported;
    }

    /// <summary>
    /// Applies <paramref name="document"/> to the user's account in <see cref="ApplyMode.Import"/>, in one transaction under the user's
    /// row lock, all or nothing (<see cref="DataApply"/>). The account may already hold records the document holds, so a retried upload
    /// writes nothing new. The document's journal key and "What helps me" list are not taken. Needs the health-data consent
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
