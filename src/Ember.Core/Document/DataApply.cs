using System.Globalization;
using System.Text.Json;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Privacy;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Document;

/// <summary>How <see cref="DataApply"/> writes a <see cref="DataDocument"/> into an account.</summary>
public enum ApplyMode
{
    /// <summary>
    /// Restore and upgrade: the document's settings (not the timezone) and Today order apply, as do the habit, routine and active-mood
    /// limits, the date rules and the journal's write form; the account may hold only records the document also holds.
    /// </summary>
    Import,

    /// <summary>
    /// Discord linking: the target keeps its settings and gains the source's seen tips, a plain mood with the same label as one of the
    /// target's is combined into it, and the journal key, "What helps me" list and reminder exclusions come along.
    /// </summary>
    Merge,
}

/// <summary>Outcome of applying a document.</summary>
public enum ApplyOutcome
{
    /// <summary>The document was written.</summary>
    Applied,

    /// <summary>The document breaks a rule (<see cref="ApplyResult.Errors"/>). Nothing was written.</summary>
    Invalid,

    /// <summary>Import only: the account holds a record the document doesn't. Nothing was written.</summary>
    NotEmpty,

    /// <summary>A habit, routine or mood id of the document belongs to another account. Nothing was written.</summary>
    ForeignId,

    /// <summary>The user hasn't agreed to the current health-data consent. Nothing was written.</summary>
    ConsentRequired,
}

/// <summary>
/// The outcome of applying a document. <c>Errors</c> are keyed by the document path (<c>habits[0].name</c>) when
/// <see cref="ApplyOutcome.Invalid"/>. <c>KeptNoteDates</c> are the days, in order, on which a day or habit note of the document was not
/// joined into the account's note because one of them is encrypted or the joined text would be too long; the account's note stayed.
/// </summary>
public sealed record ApplyResult(ApplyOutcome Outcome, IReadOnlyDictionary<string, string[]> Errors, IReadOnlyList<DateOnly> KeptNoteDates)
{
    internal static ApplyResult Of(ApplyOutcome outcome) => new(outcome, new Dictionary<string, string[]>(), []);
}

/// <summary>
/// Writes a <see cref="DataDocument"/> into an account (step 4, R5/R7), inside the caller's transaction. The whole document is checked
/// first through <see cref="HabitValidation"/>, <see cref="SettingsValidation"/> and <see cref="JournalValidation"/>, and nothing is
/// written when anything fails. Records keep their ids. A habit, routine or mood the account already has stays as it is, and the document's
/// record of it must match it (its day records are checked against the stored habit, its active moods count once); a day both
/// hold is combined: the higher count wins and a done day stays done, slips take the higher count and all reasons, and plain notes
/// are joined, the account's first (<see cref="JoinedText"/>). A journal key is never taken from an import, nor a sealed "What helps
/// me" list (the server can't tell which key sealed it); a plaintext list is, when the account holds none. A merge takes the list in
/// either form when the account holds none.
/// </summary>
internal sealed class DataApply(EmberDbContext db, UserSettingsService settings, TimeProvider time)
{
    /// <summary>What separates the account's note from the document's in a joined note.</summary>
    public const string NoteSeparator = "\n\n";

    private const string UniqueId = "Each id can be used once in this section.";
    private const string HabitReference = "Must be the id of a habit in this document.";
    private const string NotThisAccountsRecord = "Doesn't match this account's record with this id.";
    private static readonly string BeforeEarliestDate = $"Can't be before {Limits.EarliestDate:yyyy-MM-dd}.";

    private static readonly Type[] HandledImportBlockers = [typeof(Habit), typeof(Routine), typeof(Mood), typeof(DayNote), typeof(DayMark)];
    private static readonly Type[] OtherImportBlockers = UserRows.Matching(e => e.BlocksImport).Except(HandledImportBlockers).ToArray();

    /// <summary>Applies <paramref name="document"/> to <paramref name="userId"/>'s account; needs an open transaction, which the caller commits only on <see cref="ApplyOutcome.Applied"/>.</summary>
    public async Task<ApplyResult> ApplyAsync(Guid userId, DataDocument document, ApplyMode mode, CancellationToken cancellationToken = default)
    {
        if (db.Database.CurrentTransaction is null) throw new InvalidOperationException("Applying a document needs the caller's transaction.");

        var tz = await settings.GetTimeZoneAsync(userId);
        var now = time.GetUtcNow().UtcDateTime;
        var accountKey = await db.JournalKeys.AsNoTracking().FirstOrDefaultAsync(k => k.UserId == userId, cancellationToken);
        var key = mode == ApplyMode.Merge && accountKey is null && document.JournalKey is { } documentKey
            ? new JournalKey { TurningOff = documentKey.TurningOff }
            : accountKey;
        var stored = await StoredAsync(userId, document, cancellationToken);
        var errors = Validate(document, mode, tz, await settings.GetCalendarTodayAsync(userId), now, key, stored);
        if (errors.Count > 0) return new ApplyResult(ApplyOutcome.Invalid, errors, []);

        if (mode == ApplyMode.Import && !await HoldsOnlyDocumentRecordsAsync(userId, document, cancellationToken))
            return ApplyResult.Of(ApplyOutcome.NotEmpty);
        if (await HoldsForeignIdAsync(userId, document, cancellationToken)) return ApplyResult.Of(ApplyOutcome.ForeignId);

        try
        {
            var kept = await WriteAsync(userId, document, mode, tz, now, accountKey is null, cancellationToken);
            return new ApplyResult(ApplyOutcome.Applied, new Dictionary<string, string[]>(), kept);
        }
        catch (DbUpdateException e) when (DbErrors.IsPrimaryKeyTaken(e, "Habits") || DbErrors.IsPrimaryKeyTaken(e, "Routines")
            || DbErrors.IsPrimaryKeyTaken(e, "Moods"))
        {
            db.ChangeTracker.Clear();
            return ApplyResult.Of(ApplyOutcome.ForeignId);
        }
    }

    /// <summary>
    /// <paramref name="target"/> with <paramref name="source"/> joined after it: the other one when either is empty, unchanged when
    /// <paramref name="source"/> already is one of its parts.
    /// </summary>
    public static string? JoinedText(string? target, string? source)
    {
        if (string.IsNullOrEmpty(source)) return target;
        if (string.IsNullOrEmpty(target)) return source;
        return (NoteSeparator + target + NoteSeparator).Contains(NoteSeparator + source + NoteSeparator, StringComparison.Ordinal)
            ? target
            : target + NoteSeparator + source;
    }

    /// <summary>
    /// Whether a note of the document on a day the account also has a note leaves the account's note as it is and is listed: one of them is
    /// encrypted (and they differ), or the joined plain text would be longer than <paramref name="maxLength"/>.
    /// </summary>
    public static bool KeepsTargetNote(string? targetText, EncryptedValue? targetCipher, string? sourceText, EncryptedValue? sourceCipher,
        int maxLength)
        => targetCipher is not null || sourceCipher is not null
            ? targetCipher != sourceCipher || targetText != sourceText
            : JoinedText(targetText, sourceText)?.Length > maxLength;

    /// <summary>The account's habits and routines with an id of the document, and all of its moods, as stored.</summary>
    private sealed record Stored(Dictionary<Guid, Habit> Habits, Dictionary<Guid, Routine> Routines, Dictionary<Guid, Mood> Moods);

    private async Task<Stored> StoredAsync(Guid userId, DataDocument document, CancellationToken cancellationToken)
    {
        var habitIds = document.Habits.OfType<HabitRecord>().Select(h => h.Id).ToList();
        var routineIds = document.Routines.OfType<RoutineRecord>().Select(r => r.Id).ToList();
        return new Stored(
            await db.Habits.AsNoTracking().Where(h => h.UserId == userId && habitIds.Contains(h.Id)).ToDictionaryAsync(h => h.Id, cancellationToken),
            await db.Routines.AsNoTracking().Where(r => r.UserId == userId && routineIds.Contains(r.Id)).ToDictionaryAsync(r => r.Id, cancellationToken),
            await db.Moods.AsNoTracking().Where(m => m.UserId == userId).ToDictionaryAsync(m => m.Id, cancellationToken));
    }

    private async Task<bool> HoldsOnlyDocumentRecordsAsync(Guid userId, DataDocument document, CancellationToken cancellationToken)
    {
        if (await db.Users.Where(u => u.Id == userId).AnyAsync(UserRows.HoldsAny(db, OtherImportBlockers), cancellationToken)) return false;

        var habitIds = document.Habits.Select(h => h.Id).ToList();
        var routineIds = document.Routines.Select(r => r.Id).ToList();
        var moodIds = (document.Moods ?? []).Select(m => m.Id).ToList();
        var noteDates = (document.DayNotes ?? []).Select(n => n.Date).ToList();
        if (await db.Habits.AnyAsync(h => h.UserId == userId && !habitIds.Contains(h.Id), cancellationToken)
            || await db.Routines.AnyAsync(r => r.UserId == userId && !routineIds.Contains(r.Id), cancellationToken)
            || await db.Moods.AnyAsync(m => m.UserId == userId && !moodIds.Contains(m.Id), cancellationToken)
            || await db.DayNotes.AnyAsync(n => n.UserId == userId && !noteDates.Contains(n.Date), cancellationToken))
            return false;

        var marks = document.DayMarks.Select(m => (m.Date, m.Kind)).ToHashSet();
        return (await db.DayMarks.Where(m => m.UserId == userId).Select(m => new { m.Date, m.Kind }).ToListAsync(cancellationToken))
            .All(m => marks.Contains((m.Date, m.Kind)));
    }

    private async Task<bool> HoldsForeignIdAsync(Guid userId, DataDocument document, CancellationToken cancellationToken)
    {
        var habitIds = document.Habits.Select(h => h.Id).ToList();
        var routineIds = document.Routines.Select(r => r.Id).ToList();
        var moodIds = (document.Moods ?? []).Select(m => m.Id).ToList();
        return await db.Habits.AnyAsync(h => habitIds.Contains(h.Id) && h.UserId != userId, cancellationToken)
            || await db.Routines.AnyAsync(r => routineIds.Contains(r.Id) && r.UserId != userId, cancellationToken)
            || await db.Moods.AnyAsync(m => moodIds.Contains(m.Id) && m.UserId != userId, cancellationToken);
    }

    private async Task<List<DateOnly>> WriteAsync(Guid userId, DataDocument document, ApplyMode mode, TimeZoneInfo tz, DateTime now,
        bool accountHasNoKey, CancellationToken cancellationToken)
    {
        var merge = mode == ApplyMode.Merge;
        var kept = new SortedSet<DateOnly>();

        var routines = await db.Routines.Where(r => r.UserId == userId).ToDictionaryAsync(r => r.Id, cancellationToken);
        var nextPosition = merge ? (routines.Values.Max(r => (int?)r.Position) ?? -1) + 1 : 0;
        for (var i = 0; i < document.Routines.Count; i++)
        {
            var r = document.Routines[i];
            if (routines.ContainsKey(r.Id)) continue;
            var routine = new Routine
            {
                Id = r.Id,
                UserId = userId,
                Name = r.Name.Trim(),
                ReminderTime = r.ReminderTime,
                ReminderExclusions = merge ? r.ReminderExclusions.ToList() : [],
                Position = merge ? nextPosition++ : i,
                CreatedAt = Utc(r.CreatedAt),
            };
            routine.NextReminderUtc = HabitRules.NextReminderUtc(routine, tz, now);
            routines[r.Id] = routine;
            db.Routines.Add(routine);
        }

        var habitIds = document.Habits.Select(h => h.Id).ToList();
        var habits = await db.Habits.Where(h => h.UserId == userId && habitIds.Contains(h.Id))
            .Include(h => h.Logs).Include(h => h.Slips).Include(h => h.MadeItDays).Include(h => h.Notes)
            .AsSplitQuery()
            .ToDictionaryAsync(h => h.Id, cancellationToken);
        foreach (var h in document.Habits)
        {
            if (habits.ContainsKey(h.Id)) continue;
            var habit = Define(h, tz).Habit;
            habit.UserId = userId;
            if (!merge) habit.ReminderExclusions = [];
            habit.NextReminderUtc = HabitRules.NextReminderUtc(habit, tz, now);
            habits[h.Id] = habit;
            db.Habits.Add(habit);
        }

        var logs = ByDay(habits.Values, h => h.Logs, x => x.Date);
        foreach (var l in document.Logs)
        {
            var habit = habits[l.HabitId];
            var completed = l.Completed || l.Count >= habit.TimesPerDay;
            var guildId = l.GuildId is { } g ? long.Parse(g, NumberStyles.None, CultureInfo.InvariantCulture) : (long?)null;
            var slots = l.Slots is { } ticked ? DaySlots.Mask(ticked) : DaySlots.First(l.Count);
            if (!logs.TryGetValue((l.HabitId, l.Date), out var log))
            {
                log = new HabitLog { Date = l.Date, Count = l.Count, SlotMask = slots, Completed = completed, Skipped = l.Skipped && !completed, GuildId = guildId };
                habit.Logs.Add(log);
                logs[(l.HabitId, l.Date)] = log;
                continue;
            }
            if (l.Count > log.Count) log.SlotMask = slots;
            else log.SlotMask = DaySlots.MaskOf(log);
            log.Count = Math.Max(log.Count, l.Count);
            log.Completed |= completed;
            log.Skipped = !log.Completed && (log.Skipped || l.Skipped);
            log.GuildId ??= guildId;
        }

        var slips = ByDay(habits.Values, h => h.Slips, x => x.Date);
        foreach (var s in document.Slips)
        {
            var habit = habits[s.HabitId];
            if (!slips.TryGetValue((s.HabitId, s.Date), out var slip))
            {
                slip = new HabitSlip { Date = s.Date, Count = s.Count, Reasons = s.Reasons.Distinct().ToList(), UpdatedAt = now };
                habit.Slips.Add(slip);
                slips[(s.HabitId, s.Date)] = slip;
                continue;
            }
            var reasons = slip.Reasons.Union(s.Reasons).ToList();
            if (slip.Count >= s.Count && reasons.Count == slip.Reasons.Count) continue;
            (slip.Count, slip.Reasons, slip.UpdatedAt) = (Math.Max(slip.Count, s.Count), reasons, now);
        }

        var madeIt = ByDay(habits.Values, h => h.MadeItDays, x => x.Date);
        foreach (var m in document.MadeItDays)
        {
            if (madeIt.ContainsKey((m.HabitId, m.Date)) || slips.ContainsKey((m.HabitId, m.Date))) continue;
            var day = new MadeItDay { Date = m.Date, CreatedAt = now };
            habits[m.HabitId].MadeItDays.Add(day);
            madeIt[(m.HabitId, m.Date)] = day;
        }

        var habitNotes = ByDay(habits.Values, h => h.Notes, x => x.Date);
        foreach (var n in document.HabitNotes ?? [])
        {
            var text = n.Text?.Trim();
            if (!habitNotes.TryGetValue((n.HabitId, n.Date), out var note))
            {
                note = new HabitNote
                {
                    Date = n.Date, Text = n.Encrypted is null ? text : null,
                    CipherVersion = n.Encrypted?.V, CipherIv = n.Encrypted?.Iv, CipherText = n.Encrypted?.Ct,
                };
                habits[n.HabitId].Notes.Add(note);
                habitNotes[(n.HabitId, n.Date)] = note;
                continue;
            }
            if (KeepsTargetNote(note.Text, Cipher(note.CipherVersion, note.CipherIv, note.CipherText), text, n.Encrypted, JournalLimits.HabitNoteLength))
                kept.Add(n.Date);
            else if (n.Encrypted is null) note.Text = JoinedText(note.Text, text);
        }

        var marks = (await db.DayMarks.Where(m => m.UserId == userId).Select(m => new { m.Date, m.Kind }).ToListAsync(cancellationToken))
            .Select(m => (m.Date, m.Kind)).ToHashSet();
        foreach (var m in document.DayMarks.Where(m => marks.Add((m.Date, m.Kind))))
            db.DayMarks.Add(new DayMark { UserId = userId, Date = m.Date, Kind = m.Kind });

        var moods = await db.Moods.Where(m => m.UserId == userId).ToListAsync(cancellationToken);
        var moodIds = moods.Select(m => m.Id).ToHashSet();
        var plainMoods = moods
            .Where(x => x.CipherVersion is null && x.Label is not null)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.Id)
            .GroupBy(x => x.Label!.Trim(), StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
        var moodKeys = new Dictionary<string, string>();
        var combineMoods = merge && (document.DayNotes ?? []).All(n => n.Encrypted is null);
        foreach (var m in (document.Moods ?? []).Where(m => !moodIds.Contains(m.Id)))
        {
            var label = m.Label?.Trim();
            if (combineMoods && m.Encrypted is null && label is not null && plainMoods.TryGetValue(label, out var same))
            {
                moodKeys[$"custom:{m.Id}"] = $"custom:{same.Id}";
                continue;
            }
            db.Moods.Add(new Mood
            {
                Id = m.Id, UserId = userId, Label = m.Encrypted is null ? label : null, Emoji = m.Encrypted is null ? m.Emoji : null,
                Archived = m.Archived, CreatedAt = Utc(m.CreatedAt),
                CipherVersion = m.Encrypted?.V, CipherIv = m.Encrypted?.Iv, CipherText = m.Encrypted?.Ct,
            });
        }

        var noteDates = (document.DayNotes ?? []).Select(n => n.Date).ToList();
        var dayNotes = await db.DayNotes.Where(n => n.UserId == userId && noteDates.Contains(n.Date)).ToDictionaryAsync(n => n.Date, cancellationToken);
        foreach (var n in document.DayNotes ?? [])
        {
            var text = n.Text?.Trim() is { Length: > 0 } t ? t : null;
            var mood = n.Mood is { } moodKey && moodKeys.TryGetValue(moodKey, out var combined) ? combined : n.Mood;
            if (!dayNotes.TryGetValue(n.Date, out var note))
            {
                db.DayNotes.Add(new DayNote
                {
                    UserId = userId, Date = n.Date, Text = n.Encrypted is null ? text : null, Mood = n.Encrypted is null ? mood : null,
                    CipherVersion = n.Encrypted?.V, CipherIv = n.Encrypted?.Iv, CipherText = n.Encrypted?.Ct,
                });
                continue;
            }
            if (KeepsTargetNote(note.Text, Cipher(note.CipherVersion, note.CipherIv, note.CipherText), text, n.Encrypted, JournalLimits.TextLength))
                kept.Add(n.Date);
            else if (n.Encrypted is null)
            {
                note.Text = JoinedText(note.Text, text);
                note.Mood ??= mood;
            }
        }

        if (merge && accountHasNoKey && document.JournalKey is { } k)
            db.JournalKeys.Add(new JournalKey
            {
                UserId = userId, Version = k.Version, TurningOff = k.TurningOff,
                PassphraseSalt = k.Passphrase?.Salt, PassphraseIterations = k.Passphrase?.Iterations, PassphraseIv = k.Passphrase?.Iv,
                PassphraseWrapped = k.Passphrase?.Wrapped,
                RecoverySalt = k.Recovery.Salt, RecoveryIv = k.Recovery.Iv, RecoveryWrapped = k.Recovery.Wrapped,
            });
        if (document.Helps is { } helps && (merge || helps.Items is not null)
            && !await db.UserHelps.AnyAsync(h => h.UserId == userId, cancellationToken))
            db.UserHelps.Add(new UserHelps
            {
                UserId = userId, Encrypted = helps.Items is null ? helps.Encrypted : null,
                Items = helps.Items is { } items ? JournalValidation.HelpItems(items, new Dictionary<string, string[]>()) : null,
                Version = 1, UpdatedAt = now,
            });

        await db.SaveChangesAsync(cancellationToken);

        if (merge)
            foreach (var tip in document.Settings.TipsSeen.OfType<string>()) await settings.MarkTipSeenAsync(userId, tip);
        else
            await settings.StoreAsync(userId, SettingsChangeOf(document.Settings) with { Timezone = null });
        return kept.ToList();
    }

    internal static EncryptedValue? Cipher(int? version, string? iv, string? ct) => version is { } v ? new EncryptedValue(v, iv ?? "", ct ?? "") : null;

    /// <summary>The per-habit day rows of <paramref name="habits"/>, keyed by habit id and date.</summary>
    private static Dictionary<(Guid HabitId, DateOnly Date), T> ByDay<T>(IEnumerable<Habit> habits, Func<Habit, IEnumerable<T>> rows,
        Func<T, DateOnly> date)
        => habits.SelectMany(h => rows(h).Select(row => (h.Id, Row: row))).ToDictionary(x => (x.Id, date(x.Row)), x => x.Row);

    private static DateTime Utc(DateTime value)
        => value.Kind == DateTimeKind.Local ? value.ToUniversalTime() : DateTime.SpecifyKind(value, DateTimeKind.Utc);

    /// <summary><paramref name="value"/> to the microsecond, as the database stores it.</summary>
    private static DateTime Microseconds(DateTime value) => new(value.Ticks - value.Ticks % 10, value.Kind);

    /// <summary>
    /// What an import keeps of a habit's record: everything but its reminder exclusions (never imported) and next reminder (recomputed), as
    /// JSON, since the record's lists don't compare by value.
    /// </summary>
    private static string DefinitionOf(Habit habit)
        => JsonSerializer.Serialize(DataDocumentBuilder.HabitRecordOf(habit) with
        {
            ReminderExclusions = [],
            NextReminderUtc = null,
            CreatedAt = Microseconds(Utc(habit.CreatedAt)),
        }, DataDocument.JsonOptions);

    /// <summary>
    /// The habit a record describes, read through <see cref="HabitValidation.ValidateNew"/>, with the errors it breaks. An every-few-weeks
    /// habit keeps its period anchor when it is a Monday, else counts from the Monday of its start week in <paramref name="tz"/>.
    /// </summary>
    private static (Habit Habit, Dictionary<string, string[]> Errors) Define(HabitRecord h, TimeZoneInfo tz)
    {
        var (definition, errors) = HabitValidation.ValidateNew(new HabitDraft(
            h.Name, null, WireFormat.Name(h.Frequency), h.WeeklyTarget, h.Days?.ToArray(), h.TimesPerDay,
            h.ReminderTimes.Select(t => (string?)WireFormat.Time(t)).Distinct().ToArray(), WireFormat.Name(h.Kind), h.TimerMinutes,
            h.Picture is { } picture ? WireFormat.Name(picture) : null, h.PortionAmount,
            h.PortionUnit is { } unit ? WireFormat.Name(unit) : null, h.PillSlots.ToArray<PillSlot?>(), h.Id, h.PeriodWeeks, h.ReminderDay));
        var habit = (definition with { PeriodAnchor = h.PeriodAnchor, StartedOn = h.StartedOn }).ToHabit();
        habit.PausedFrom = h.PausedFrom;
        habit.PausedUntil = h.PausedUntil;
        habit.PictureOfferAnswered = h.PictureOfferAnswered;
        habit.OfferNote = h.OfferNote;
        habit.PillSlotsCipherVersion = h.PillSlotText?.V;
        habit.PillSlotsCipherIv = h.PillSlotText?.Iv;
        habit.PillSlotsCipherText = h.PillSlotText?.Ct;
        habit.RoutineId = h.RoutineId;
        habit.RoutinePosition = h.RoutineId is null ? 0 : h.RoutinePosition ?? 0;
        habit.ReminderExclusions = h.ReminderExclusions.OfType<string>().Distinct().ToList();
        habit.CreatedAt = Utc(h.CreatedAt);
        if (habit.PeriodWeeks is not null) habit.PeriodAnchor ??= HabitRules.WeekStart(HabitRules.StartDate(habit, tz));
        return (habit, errors);
    }

    private static SettingsChange SettingsChangeOf(UserSettings s) => new(
        s.Timezone, s.GraceDaysPerWeek, s.Theme, s.SecondReminderMinutes, s.ShowStreaks, s.Language, s.CalmMode, s.OfferHabitNote,
        s.SuggestPictures, WireFormat.Name(s.Units), s.DiscordWeeklySummary, s.TipsSeen, s.TodayOrder, s.DayEndHour);

    private static Dictionary<string, string[]> Validate(DataDocument document, ApplyMode mode, TimeZoneInfo tz, DateOnly today,
        DateTime now, JournalKey? key, Stored stored)
    {
        var import = mode == ApplyMode.Import;
        var errors = new Dictionary<string, string[]>();
        var local = new Dictionary<string, string[]>();
        if (document.FormatVersion != DataDocument.CurrentFormatVersion)
            errors["formatVersion"] = [$"Must be {DataDocument.CurrentFormatVersion}."];
        var settingsErrors = SettingsValidation.Validate(SettingsChangeOf(document.Settings) with { Timezone = null });
        if (document.Settings.TipsSeen.Any(t => t is null) || document.Settings.TodayOrder?.Any(e => e is null) == true)
            settingsErrors["settings"] = ["Lists can't hold null."];
        Nest(errors, "settings", settingsErrors);

        if (import && document.Habits.Count > Limits.HabitsPerUser)
            errors["habits"] = [$"At most {Limits.HabitsPerUser} habits."];
        if (import && document.Routines.Count > Limits.RoutinesPerUser)
            errors["routines"] = [$"At most {Limits.RoutinesPerUser} routines."];
        if (import && stored.Moods.Values.Count(m => !m.Archived)
                + document.Moods?.Count(m => m is { Archived: false } && !stored.Moods.ContainsKey(m.Id)) > JournalService.MaxActiveMoodsPerUser)
            errors["moods"] = [$"At most {JournalService.MaxActiveMoodsPerUser} active moods."];
        if (import && OverDayRecordCaps(document, today, errors)) return errors;

        var routineIds = new HashSet<Guid>();
        foreach (var (r, path) in Items(document.Routines, "routines", errors))
        {
            HabitValidation.ValidName(r.Name, local, Limits.RoutineNameLength);
            if (!routineIds.Add(r.Id)) local["id"] = [UniqueId];
            if (r.ReminderExclusions.Any(e => e is null)) local["reminderExclusions"] = ["Can't hold null."];
            Nest(errors, path, local);
            if (stored.Routines.TryGetValue(r.Id, out var storedRoutine) && (r.Name?.Trim() != storedRoutine.Name
                    || r.ReminderTime != storedRoutine.ReminderTime || Microseconds(Utc(r.CreatedAt)) != Microseconds(Utc(storedRoutine.CreatedAt))))
                errors[path] = [NotThisAccountsRecord];
        }

        var habits = new Dictionary<Guid, Habit>();
        foreach (var (h, path) in Items(document.Habits, "habits", errors))
        {
            var (habit, invalid) = h.PillSlots is null || h.ReminderTimes is null || h.ReminderExclusions is null
                ? (null, new Dictionary<string, string[]> { ["habit"] = ["Lists can't be null."] })
                : Define(h, tz);
            foreach (var (field, messages) in invalid) local[field] = messages;
            if (import && h.PausedFrom is not null && h.PausedUntil is null) local["pausedFrom"] = ["Needs pausedUntil."];
            else if (import && h.PausedFrom > h.PausedUntil) local["pausedFrom"] = ["Can't be after pausedUntil."];
            if (import && Utc(h.CreatedAt) > now) local["createdAt"] = ["Can't be in the future."];
            else if (import && Utc(h.CreatedAt) < Limits.EarliestDate.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)) local["createdAt"] = [BeforeEarliestDate];
            if (import) HabitValidation.ValidateStartDate(h.StartedOn, today, local, "startedOn");
            if (h.RoutineId is { } routineId && !routineIds.Contains(routineId)) local["routineId"] = ["Must be the id of a routine in this document."];
            else if (h.RoutineId is not null && h.Kind == HabitKind.LetGo) local["routineId"] = ["Let-go habits can't be in a routine."];
            if (h.RoutinePosition < 0) local["routinePosition"] = ["Can't be negative."];
            var storedHabit = stored.Habits.GetValueOrDefault(h.Id);
            if (h.PillSlots is not null)
                JournalValidation.PillSlotTextForm(h.PillSlotText, h.Picture, storedHabit?.PillSlots ?? [], h.PillSlots.ToArray<PillSlot?>(), key, local,
                    refusePlaintext: import);
            if (habit is not null && !habits.TryAdd(h.Id, storedHabit ?? habit)) local["id"] = [UniqueId];
            Nest(errors, path, local);
            if (habit is not null && storedHabit is not null && DefinitionOf(habit) != DefinitionOf(storedHabit)) errors[path] = [NotThisAccountsRecord];
        }

        var logged = new HashSet<(Guid, DateOnly)>();
        foreach (var (l, path) in Items(document.Logs, "logs", errors))
        {
            var habit = HabitDay(l.HabitId, l.Date, habits, logged, "Only one log per habit and day.", import, today, tz, local);
            if (habit?.Kind == HabitKind.LetGo) local["habitId"] = ["Let-go habits have slips, not logs."];
            var target = habit?.TimesPerDay ?? Limits.TimesPerDay;
            if (l.Count < 0 || import && l.Count > target) local["count"] = [$"Must be between 0 and {target}."];
            var completed = l.Completed || l.Count >= target;
            if (import && completed && l.Count == 0) local["completed"] = ["Must be false when count is 0."];
            if (import && l.Skipped && completed) local["skipped"] = ["Must be false when the day is completed."];
            if (l.GuildId is { } guild && !long.TryParse(guild, NumberStyles.None, CultureInfo.InvariantCulture, out _))
                local["guildId"] = ["Must be a Discord server id."];
            if (l.Slots is { } slots && (!DaySlots.AreValid(slots, import ? target : Limits.TimesPerDay) || slots.Count != l.Count))
                local["slots"] = [$"Must be {l.Count} different slots from 0 to {target - 1}."];
            Nest(errors, path, local);
        }

        var slipped = new HashSet<(Guid, DateOnly)>();
        foreach (var (s, path) in Items(document.Slips, "slips", errors))
        {
            var habit = HabitDay(s.HabitId, s.Date, habits, slipped, "Only one slip entry per habit and day.", import, today, tz, local);
            if (habit is not null && habit.Kind != HabitKind.LetGo) local["habitId"] = ["Only let-go habits have slips."];
            if (s.Count < 1) local["count"] = ["Must be at least 1."];
            if (s.Reasons is null || s.Reasons.Any(r => r is null || !HabitSlip.ReasonIds.Contains(r)))
                local["reasons"] = [$"Each must be one of {string.Join(", ", HabitSlip.ReasonIds)}."];
            Nest(errors, path, local);
        }

        var madeIt = new HashSet<(Guid, DateOnly)>();
        foreach (var (m, path) in Items(document.MadeItDays, "madeItDays", errors))
        {
            var habit = HabitDay(m.HabitId, m.Date, habits, madeIt, "Only one made-it entry per habit and day.", import, today, tz, local);
            if (habit is not null && habit.Kind != HabitKind.LetGo) local["habitId"] = ["Only let-go habits have made-it days."];
            Nest(errors, path, local);
        }

        var habitNoted = new HashSet<(Guid, DateOnly)>();
        foreach (var (n, path) in Items(document.HabitNotes ?? [], "habitNotes", errors))
        {
            HabitDay(n.HabitId, n.Date, habits, habitNoted, "Only one note per habit and day.", import, today, tz, local);
            JournalValidation.WriteForm(n.Encrypted, n.Text is not null, import, key, local, JournalLimits.HabitNoteCipherTextLength);
            if (n.Encrypted is null && JournalValidation.ValidText(n.Text, local, JournalLimits.HabitNoteLength) is null && !local.ContainsKey("text"))
                local["text"] = ["Set text or encrypted."];
            Nest(errors, path, local);
        }

        DateOnly? earliestStart = habits.Count == 0 ? null : habits.Values.Min(h => HabitRules.StartDate(h, tz));
        var marked = new HashSet<(DateOnly, DayMarkKind)>();
        foreach (var (m, path) in Items(document.DayMarks, "dayMarks", errors))
        {
            if (import) Day(m.Date, today, earliestStart, local);
            if (!marked.Add((m.Date, m.Kind))) local["date"] = ["Each date can be used once per kind."];
            Nest(errors, path, local);
        }

        var moodIds = new HashSet<Guid>();
        foreach (var (m, path) in Items(document.Moods ?? [], "moods", errors))
        {
            JournalValidation.WriteForm(m.Encrypted, m.Label is not null || m.Emoji is not null, import, key, local);
            if (m.Encrypted is null)
            {
                JournalValidation.ValidLabel(m.Label, local);
                JournalValidation.ValidEmoji(m.Emoji, local);
            }
            if (!moodIds.Add(m.Id)) local["id"] = [UniqueId];
            Nest(errors, path, local);
            if (stored.Moods.TryGetValue(m.Id, out var storedMood) && DataDocumentBuilder.MoodRecordOf(storedMood) != new MoodRecord(
                    m.Id, m.Encrypted is null ? m.Label?.Trim() : null, m.Encrypted is null ? m.Emoji : null, m.Archived, m.Encrypted,
                    Microseconds(Utc(m.CreatedAt))))
                errors[path] = [NotThisAccountsRecord];
        }

        var noted = new HashSet<DateOnly>();
        foreach (var (n, path) in Items(document.DayNotes ?? [], "dayNotes", errors))
        {
            if (import) Day(n.Date, today, earliestStart, local);
            if (!noted.Add(n.Date)) local["date"] = ["Each date can be used once."];
            JournalValidation.WriteForm(n.Encrypted, n.Text is not null || n.Mood is not null, import, key, local);
            if (n.Encrypted is null)
            {
                var text = JournalValidation.ValidText(n.Text, local);
                if (n.Mood is null)
                {
                    if (text is null && !local.ContainsKey("text")) local["text"] = ["Set text, mood or encrypted."];
                }
                else if (import && !JournalValidation.BuiltInMoods.Contains(n.Mood)
                    && !(JournalValidation.TryParseCustomMood(n.Mood, out var moodId) && moodIds.Contains(moodId)))
                    local["mood"] = ["Must be low, meh, okay, good, great or custom:<id> of a mood in this document."];
            }
            Nest(errors, path, local);
        }

        if (document.Helps is { } helps)
        {
            if ((helps.Encrypted is null) == (helps.Items is null)) local["encrypted"] = ["Set either encrypted or items."];
            else if (helps.Items is not null)
            {
                JournalValidation.HelpItems(helps.Items, local);
                if (import && key is { TurningOff: false }) local["items"] = ["Private mode is on. Save this list after the upload."];
            }
            else if (!import && helps.Encrypted is not { Length: > 0 and <= UserHelps.MaxEncryptedLength })
                local["encrypted"] = [$"Must be 1 to {UserHelps.MaxEncryptedLength} characters."];
            Nest(errors, "helps", local);
        }
        return errors;
    }

    /// <summary>The habit of a per-habit day record, checking that it exists, the day (on import) and that the day is used once.</summary>
    private static Habit? HabitDay(Guid habitId, DateOnly date, Dictionary<Guid, Habit> habits, HashSet<(Guid, DateOnly)> seen, string once,
        bool import, DateOnly today, TimeZoneInfo tz, Dictionary<string, string[]> errors)
    {
        if (!habits.TryGetValue(habitId, out var habit)) errors["habitId"] = [HabitReference];
        if (import && date > today) errors["date"] = ["Can't be after today."];
        else if (import && date < Limits.EarliestDate) errors["date"] = [BeforeEarliestDate];
        else if (import && habit is not null && date < HabitRules.StartDate(habit, tz)) errors["date"] = ["Can't be before the habit's start."];
        else if (!seen.Add((habitId, date))) errors["date"] = [once];
        return habit;
    }

    /// <summary>A day record of the account: the user's local today at the latest, the earliest habit start of the document at the earliest.</summary>
    private static void Day(DateOnly date, DateOnly today, DateOnly? earliestStart, Dictionary<string, string[]> errors)
    {
        if (date > today) errors["date"] = ["Can't be after today."];
        else if (date < Limits.EarliestDate) errors["date"] = [BeforeEarliestDate];
        else if (earliestStart is not { } start || date < start) errors["date"] = ["Can't be before your earliest habit's start."];
    }

    /// <summary>
    /// Whether a day-record section of an imported document holds more entries than one per habit (or kind) and day from
    /// <see cref="Limits.EarliestDate"/> to <paramref name="today"/> allows, adding an error at each such section. No valid document reaches
    /// these caps; checking them first keeps an oversized file from being read record by record.
    /// </summary>
    private static bool OverDayRecordCaps(DataDocument document, DateOnly today, Dictionary<string, string[]> errors)
    {
        var days = Math.Max(1, today.DayNumber - Limits.EarliestDate.DayNumber + 1);
        var perHabit = Limits.HabitsPerUser * days;
        var over = false;
        foreach (var (section, count, cap) in new[]
                 {
                     ("logs", document.Logs.Count, perHabit), ("slips", document.Slips.Count, perHabit),
                     ("madeItDays", document.MadeItDays.Count, perHabit), ("habitNotes", document.HabitNotes?.Count ?? 0, perHabit),
                     ("dayMarks", document.DayMarks.Count, Enum.GetValues<DayMarkKind>().Length * days), ("dayNotes", document.DayNotes?.Count ?? 0, days),
                 })
        {
            if (count <= cap) continue;
            errors[section] = [$"At most {cap} entries."];
            over = true;
        }
        return over;
    }

    /// <summary>The non-null items of a section with their path; a null item adds an error.</summary>
    private static IEnumerable<(T Item, string Path)> Items<T>(IReadOnlyList<T?> items, string section, Dictionary<string, string[]> errors)
        where T : class
    {
        for (var i = 0; i < items.Count; i++)
        {
            if (items[i] is { } item) yield return (item, $"{section}[{i}]");
            else errors[$"{section}[{i}]"] = ["Must be an object."];
        }
    }

    /// <summary>Moves <paramref name="local"/> into <paramref name="errors"/> under <paramref name="path"/>.</summary>
    private static void Nest(Dictionary<string, string[]> errors, string path, Dictionary<string, string[]> local)
    {
        foreach (var (field, messages) in local) errors[$"{path}.{field}"] = messages;
        local.Clear();
    }
}
