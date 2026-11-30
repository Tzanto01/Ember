using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Ember.Api.Auth;
using Ember.Api.Habits;
using Ember.Api.Hosting;
using Ember.Api.Journal;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

namespace Ember.Api.Account;

/// <summary><c>POST /api/me/import</c>: a JSON export (format v2) into an empty account (contract "Export format v2").</summary>
internal static class ImportEndpoints
{
    public const long MaxBodyBytes = 5 * 1024 * 1024;

    public sealed record ImportDocument(int? FormatVersion, ImportSettings? Settings, List<ImportHabit?>? Habits, List<ImportLog?>? Logs,
        List<ImportDayMark?>? DayMarks, List<ImportRoutine?>? Routines, List<ImportMood?>? Moods, List<ImportDayNote?>? DayNotes,
        JournalEndpoints.JournalKeyRequest? JournalKey, List<ImportSlip?>? Slips, List<ImportHabitNote?>? HabitNotes,
        List<ImportMadeItDay?>? MadeItDays);
    public sealed record ImportSettings(int? GraceDaysPerWeek, string? Theme, int? SecondReminderMinutes, bool? ShowStreaks,
        string? Language, bool? CalmMode, List<string?>? TipsSeen, bool? OfferHabitNote, List<string?>? TodayOrder, bool? SuggestPictures,
        string? Units, bool? DiscordWeeklySummary);
    public sealed record ImportHabit(FileId? Id, string? Name, string? Frequency, int? WeeklyTarget, TimeOnly? ReminderTime,
        DateOnly? PausedUntil, DateOnly? PausedFrom, DateTimeOffset? CreatedAt, string?[]? Days,
        int? TimesPerDay, FileId? RoutineId, int? RoutinePosition, TimeOnly[]? ReminderTimes, string? Kind, int? TimerMinutes,
        string? Picture, int? PortionAmount, string? PortionUnit, bool? PictureOfferAnswered, HabitEndpoints.PillSlotRequest?[]? PillSlots);
    public sealed record ImportLog(FileId? HabitId, DateOnly? Date, bool? Completed, int? Count, bool? Skipped);
    public sealed record ImportSlip(FileId? HabitId, DateOnly? Date, int? Count, List<string?>? Reasons);
    public sealed record ImportMadeItDay(FileId? HabitId, DateOnly? Date);
    public sealed record ImportDayMark(DateOnly? Date, string? Kind);
    public sealed record ImportRoutine(FileId? Id, string? Name, TimeOnly? ReminderTime);
    public sealed record ImportMood(FileId? Id, string? Label, string? Emoji, bool? Archived, JournalEndpoints.EncryptedDto? Encrypted);
    public sealed record ImportDayNote(DateOnly? Date, string? Text, string? Mood, JournalEndpoints.EncryptedDto? Encrypted);
    public sealed record ImportHabitNote(FileId? HabitId, DateOnly? Date, string? Text, JournalEndpoints.EncryptedDto? Encrypted);

    public static RouteGroupBuilder MapImport(this RouteGroupBuilder api)
    {
        api.MapPost("/me/import", async (JsonElement body, ClaimsPrincipal principal, UserSettingsService settings, AccountService accounts,
            ConsentService consent, JournalService journal, TimeProvider time, UserManager<User> users, SignInManager<User> signIn) =>
        {
            var userId = principal.UserId();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();
            if (!await accounts.IsAccountEmptyAsync(userId)) return Problems.Conflict(NotEmptyMessage);

            ImportDocument? doc;
            try
            {
                doc = body.Deserialize<ImportDocument>(ExportBuilder.JsonOptions);
            }
            catch (JsonException e)
            {
                return Problems.Validation(e.Path is { Length: > 2 } path ? path[2..] : "body", "Has the wrong type or format.");
            }
            if (doc is null) return Problems.Validation("body", "Must be a JSON export.");
            if (doc.FormatVersion != ExportBuilder.CurrentFormatVersion)
                return Problems.Validation("format_version", $"Must be {ExportBuilder.CurrentFormatVersion}.");

            if (doc.JournalKey is not null && await users.GetUserAsync(principal) is { } user
                && await PasswordChecks.PasswordProblemAsync(user, doc.JournalKey.Password, users, signIn) is { } passwordProblem)
                return passwordProblem;

            if (doc.Habits?.Count > Limits.HabitsPerUser) return Problems.HabitLimit();
            if (doc.Routines?.Count > Limits.RoutinesPerUser)
                return Problems.Conflict($"The file has more than {Limits.RoutinesPerUser} routines, the most Ember can hold.");
            if (doc.Moods?.Count(m => m?.Archived != true) > JournalService.MaxActiveMoodsPerUser)
                return Problems.Conflict($"The file has more than {JournalService.MaxActiveMoodsPerUser} active moods, the most Ember can hold.");

            var errors = new Dictionary<string, string[]>();
            var data = Validate(doc, await journal.GetJournalKeyAsync(userId), await settings.GetTimeZoneAsync(userId),
                await settings.GetLocalTodayAsync(userId), time.GetUtcNow().UtcDateTime, errors);
            if (errors.Count > 0) return Problems.Validation(errors);

            return await accounts.ImportAsync(userId, data) switch
            {
                ImportResult.Imported => Results.NoContent(),
                ImportResult.JournalKeyExists => Problems.Conflict("This account already has a private journal key."),
                ImportResult.ConsentRequired => Problems.ConsentRequired(),
                _ => Problems.Conflict(NotEmptyMessage),
            };
        }).WithMetadata(new RequestSizeLimitAttribute(MaxBodyBytes)).RequireRateLimiting(RateLimits.AuthPolicy);
        return api;
    }

    private static ImportData Validate(ImportDocument doc, JournalKey? accountKey, TimeZoneInfo tz, DateOnly today, DateTime now,
        Dictionary<string, string[]> errors)
    {
        var sent = doc.Settings;
        var settings = new SettingsChange(GraceDaysPerWeek: sent?.GraceDaysPerWeek, Theme: sent?.Theme,
            SecondReminderMinutes: sent?.SecondReminderMinutes ?? 0, ShowStreaks: sent?.ShowStreaks, Language: sent?.Language,
            CalmMode: sent?.CalmMode, OfferHabitNote: sent?.OfferHabitNote, SuggestPictures: sent?.SuggestPictures, Units: sent?.Units,
            DiscordWeeklySummary: sent?.DiscordWeeklySummary, TipsSeen: sent?.TipsSeen);
        var local = SettingsValidation.Validate(settings with { TodayOrder = sent?.TodayOrder });
        Nest(errors, "settings", local);

        var routines = new List<Routine>();
        var routineById = new Dictionary<Guid, Routine>();
        foreach (var (r, path) in Items(doc.Routines, "routines", errors))
        {
            var name = HabitValidation.ValidName(r.Name, local, Limits.RoutineNameLength);
            var routine = new Routine
            {
                Name = name ?? "",
                ReminderTime = r.ReminderTime,
                Position = routines.Count,
                CreatedAt = now,
            };
            if (r.Id is { } id && !routineById.TryAdd(id.Of(IdKind.Routine), routine)) local["id"] = [UniqueId];
            routines.Add(routine);
            Nest(errors, path, local);
        }

        var habits = new List<Habit>();
        var habitById = new Dictionary<Guid, Habit>();
        foreach (var (h, path) in Items(doc.Habits, "habits", errors))
        {
            var reminderTimes = h.ReminderTimes ?? (h.ReminderTime is { } single ? [single] : []);
            var (definition, invalid) = HabitValidation.ValidateNew(new HabitDraft(h.Name, null, h.Frequency, h.WeeklyTarget, h.Days,
                h.TimesPerDay, reminderTimes.Select(t => (string?)WireFormat.Time(t)).Distinct().ToArray(), h.Kind, h.TimerMinutes, h.Picture,
                h.PortionAmount, h.PortionUnit, HabitEndpoints.PillSlotRequest.ToSlots(h.PillSlots)), ExportBuilder.FileSpelling);
            foreach (var (field, messages) in invalid) local[field] = messages;
            if (h.PausedFrom is not null && h.PausedUntil is null) local["paused_from"] = ["Needs paused_until."];
            else if (h.PausedFrom > h.PausedUntil) local["paused_from"] = ["Can't be after paused_until."];
            var createdAt = h.CreatedAt?.UtcDateTime ?? now;
            if (createdAt > now) local["created_at"] = ["Can't be in the future."];
            Routine? routine = null;
            if (h.RoutineId is { } routineId && !routineById.TryGetValue(routineId.Of(IdKind.Routine), out routine))
                local["routine_id"] = ["Must be the id of a routine in this file."];
            if (h.RoutineId is not null && ExportBuilder.ParseKind(h.Kind) == HabitKind.LetGo)
                local["routine_id"] = ["Let-go habits can't be in a routine."];
            if (h.RoutinePosition < 0) local["routine_position"] = ["Can't be negative."];

            var habit = definition.ToHabit();
            habit.PausedFrom = h.PausedFrom;
            habit.PausedUntil = h.PausedUntil;
            habit.PictureOfferAnswered = h.PictureOfferAnswered == true;
            habit.Routine = routine;
            habit.RoutinePosition = routine is null ? 0 : h.RoutinePosition ?? 0;
            habit.CreatedAt = createdAt;
            if (h.Id is { } id && !habitById.TryAdd(id.Of(IdKind.Habit), habit)) local["id"] = [UniqueId];
            habits.Add(habit);
            Nest(errors, path, local);
        }
        DateOnly? earliestStart = habits.Count == 0 ? null : habits.Min(h => HabitRules.StartDate(h, tz));

        var logged = new HashSet<(Habit, DateOnly)>();
        foreach (var (l, path) in Items(doc.Logs, "logs", errors))
        {
            Habit? habit = null;
            if (l.HabitId is not { } habitId || !habitById.TryGetValue(habitId.Of(IdKind.Habit), out habit))
                local["habit_id"] = ["Must be the id of a habit in this file."];
            else if (habit.Kind == HabitKind.LetGo)
                local["habit_id"] = ["Let-go habits have slips, not logs."];
            if (l.Date is not { } date) local["date"] = [Formats.DateMessage];
            else if (date > today) local["date"] = ["Can't be after today."];
            else if (habit is not null && date < HabitRules.StartDate(habit, tz)) local["date"] = ["Can't be before the habit's start."];
            else if (habit is not null && !logged.Add((habit, date))) local["date"] = ["Only one log per habit and day."];
            var count = l.Count ?? -1;
            var target = habit?.TimesPerDay ?? Limits.TimesPerDay;
            if (count < 0 || count > target) local["count"] = [$"Must be between 0 and {target}."];
            var completed = l.Completed == true || count >= target;
            if (completed && count == 0) local["completed"] = ["Must be false when count is 0."];
            var skipped = l.Skipped == true;
            if (skipped && completed) local["skipped"] = ["Must be false when the day is completed."];
            habit?.Logs.Add(new HabitLog { Date = l.Date ?? default, Count = count, Completed = completed, Skipped = skipped });
            Nest(errors, path, local);
        }

        var slipped = new HashSet<(Habit, DateOnly)>();
        foreach (var (sl, path) in Items(doc.Slips, "slips", errors))
        {
            Habit? habit = null;
            if (sl.HabitId is not { } habitId || !habitById.TryGetValue(habitId.Of(IdKind.Habit), out habit))
                local["habit_id"] = ["Must be the id of a habit in this file."];
            else if (habit.Kind != HabitKind.LetGo)
                local["habit_id"] = ["Only let-go habits have slips."];
            if (sl.Date is not { } date) local["date"] = [Formats.DateMessage];
            else if (date > today) local["date"] = ["Can't be after today."];
            else if (habit is not null && date < HabitRules.StartDate(habit, tz)) local["date"] = ["Can't be before the habit's start."];
            else if (habit is not null && !slipped.Add((habit, date))) local["date"] = ["Only one slip entry per habit and day."];
            if (sl.Count is not >= 1) local["count"] = ["Must be at least 1."];
            if (sl.Reasons?.Any(r => r is null || !HabitSlip.ReasonIds.Contains(r)) == true)
                local["reasons"] = [$"Each must be one of {string.Join(", ", HabitSlip.ReasonIds)}."];
            habit?.Slips.Add(new HabitSlip
            {
                Date = sl.Date ?? default,
                Count = sl.Count ?? 0,
                Reasons = sl.Reasons?.OfType<string>().Distinct().ToList() ?? [],
                UpdatedAt = now,
            });
            Nest(errors, path, local);
        }

        var madeIt = new HashSet<(Habit, DateOnly)>();
        foreach (var (m, path) in Items(doc.MadeItDays, "made_it_days", errors))
        {
            Habit? habit = null;
            if (m.HabitId is not { } habitId || !habitById.TryGetValue(habitId.Of(IdKind.Habit), out habit))
                local["habit_id"] = ["Must be the id of a habit in this file."];
            else if (habit.Kind != HabitKind.LetGo)
                local["habit_id"] = ["Only let-go habits have made-it days."];
            if (m.Date is not { } date) local["date"] = [Formats.DateMessage];
            else if (date > today) local["date"] = ["Can't be after today."];
            else if (habit is not null && date < HabitRules.StartDate(habit, tz)) local["date"] = ["Can't be before the habit's start."];
            else if (habit is not null && !madeIt.Add((habit, date))) local["date"] = ["Only one made-it entry per habit and day."];
            if (habit is not null && !slipped.Contains((habit, m.Date ?? default)))
                habit.MadeItDays.Add(new MadeItDay { Date = m.Date ?? default, CreatedAt = now });
            Nest(errors, path, local);
        }

        var marks = new List<DayMark>();
        var marked = new HashSet<DateOnly>();
        foreach (var (m, path) in Items(doc.DayMarks, "day_marks", errors))
        {
            if (m.Kind != "low_day") local["kind"] = ["Must be low_day."];
            var date = ValidDay(m.Date, today, earliestStart, marked, local);
            marks.Add(new DayMark { Date = date, Kind = DayMarkKind.LowDay });
            Nest(errors, path, local);
        }

        var key = accountKey ?? (doc.JournalKey is null ? null : new JournalKey());
        var moods = new List<Mood>();
        var moodById = new Dictionary<Guid, Mood>();
        foreach (var (m, path) in Items(doc.Moods, "moods", errors))
        {
            var cipher = JournalValidation.WriteForm(m.Encrypted?.ToValue(), m.Label is not null || m.Emoji is not null, true, key, local);
            string? label = null, emoji = null;
            if (m.Encrypted is null)
            {
                label = JournalValidation.ValidLabel(m.Label, local);
                emoji = JournalValidation.ValidEmoji(m.Emoji, local);
            }
            var mood = new Mood
            {
                Label = label,
                Emoji = emoji,
                Archived = m.Archived == true,
                CreatedAt = now,
                CipherVersion = cipher?.Version,
                CipherIv = cipher?.Iv,
                CipherText = cipher?.Text,
            };
            if (m.Id is { } id && !moodById.TryAdd(id.Of(IdKind.Mood), mood)) local["id"] = [UniqueId];
            moods.Add(mood);
            Nest(errors, path, local);
        }

        var notes = new List<(DayNote, Mood?)>();
        var noted = new HashSet<DateOnly>();
        foreach (var (n, path) in Items(doc.DayNotes, "day_notes", errors))
        {
            var date = ValidDay(n.Date, today, earliestStart, noted, local);
            var cipher = JournalValidation.WriteForm(n.Encrypted?.ToValue(), n.Text is not null || n.Mood is not null, true, key, local);
            string? text = null, builtIn = null;
            Mood? custom = null;
            if (n.Encrypted is null)
            {
                text = JournalValidation.ValidText(n.Text, local);
                if (n.Mood is null)
                {
                    if (text is null) local["text"] = ["Set text, mood or encrypted."];
                }
                else if (JournalValidation.BuiltInMoods.Contains(n.Mood)) builtIn = n.Mood;
                else if (!n.Mood.StartsWith(CustomMoodPrefix, StringComparison.Ordinal)
                    || !Ids.TryParse(IdKind.Mood, n.Mood.AsSpan(CustomMoodPrefix.Length), out var moodId)
                    || !moodById.TryGetValue(moodId, out custom))
                    local["mood"] = ["Must be low, meh, okay, good, great or custom:<id> of a mood in this file."];
            }
            notes.Add((new DayNote
            {
                Date = date,
                Text = text,
                Mood = builtIn,
                CipherVersion = cipher?.Version,
                CipherIv = cipher?.Iv,
                CipherText = cipher?.Text,
            }, custom));
            Nest(errors, path, local);
        }

        var habitNoted = new HashSet<(Habit, DateOnly)>();
        foreach (var (n, path) in Items(doc.HabitNotes, "habit_notes", errors))
        {
            Habit? habit = null;
            if (n.HabitId is not { } habitId || !habitById.TryGetValue(habitId.Of(IdKind.Habit), out habit))
                local["habit_id"] = ["Must be the id of a habit in this file."];
            if (n.Date is not { } date) local["date"] = [Formats.DateMessage];
            else if (date > today) local["date"] = ["Can't be after today."];
            else if (habit is not null && date < HabitRules.StartDate(habit, tz)) local["date"] = ["Can't be before the habit's start."];
            else if (habit is not null && !habitNoted.Add((habit, date))) local["date"] = ["Only one note per habit and day."];
            var cipher = JournalValidation.WriteForm(n.Encrypted?.ToValue(), n.Text is not null, true, key, local,
                JournalLimits.HabitNoteCipherTextLength);
            string? text = null;
            if (n.Encrypted is null)
            {
                text = JournalValidation.ValidText(n.Text, local, JournalLimits.HabitNoteLength);
                if (text is null && !local.ContainsKey("text")) local["text"] = ["Set text or encrypted."];
            }
            habit?.Notes.Add(new HabitNote
            {
                Date = n.Date ?? default,
                Text = text,
                CipherVersion = cipher?.Version,
                CipherIv = cipher?.Iv,
                CipherText = cipher?.Text,
            });
            Nest(errors, path, local);
        }

        JournalKey? material = null;
        if (doc.JournalKey is { } journalKey)
        {
            material = journalKey.Validate(local);
            Nest(errors, "journal_key", local);
        }

        return new ImportData(routines, habits, marks, moods, notes, material, settings,
            sent?.TodayOrder?.Select(k => TodayOrderEntry(k, habitById, routineById)).OfType<ImportTodayOrderEntry>().ToList());
    }

    /// <summary>
    /// The habit or routine of this file an <c>h:&lt;id&gt;</c> or <c>r:&lt;id&gt;</c> key names, the id read as <see cref="Ids.TryParse"/>
    /// does; null for any other key.
    /// </summary>
    private static ImportTodayOrderEntry? TodayOrderEntry(string? key, Dictionary<Guid, Habit> habitById, Dictionary<Guid, Routine> routineById)
    {
        if (key is not { Length: > 2 } || key[1] != ':') return null;
        return key[0] switch
        {
            'h' when Ids.TryParse(IdKind.Habit, key.AsSpan(2), out var id) && habitById.TryGetValue(id, out var habit)
                => ImportTodayOrderEntry.Of(habit),
            'r' when Ids.TryParse(IdKind.Routine, key.AsSpan(2), out var id) && routineById.TryGetValue(id, out var routine)
                => ImportTodayOrderEntry.Of(routine),
            _ => null,
        };
    }

    /// <summary>
    /// An id inside an import file, only a reference to another record of the same file: a JSON number (an id from before UUID ids,
    /// read as its <see cref="Ids.LegacyId"/>) or a UUID string. Anything else makes the file unreadable.
    /// </summary>
    [JsonConverter(typeof(FileIdConverter))]
    public readonly record struct FileId(int? Number, Guid? Uuid)
    {
        /// <summary>The UUID this id names for a record of <paramref name="kind"/>.</summary>
        public Guid Of(IdKind kind) => Uuid ?? Ids.LegacyId(kind, Number!.Value);
    }

    private sealed class FileIdConverter : JsonConverter<FileId>
    {
        public override FileId Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.TokenType switch
        {
            JsonTokenType.Number when reader.TryGetInt32(out var number) => new FileId(number, null),
            JsonTokenType.String when Guid.TryParseExact(reader.GetString(), "D", out var uuid) => new FileId(null, uuid),
            _ => throw new JsonException("Must be a whole number or a UUID."),
        };

        public override void Write(Utf8JsonWriter writer, FileId value, JsonSerializerOptions options)
        {
            if (value.Uuid is { } uuid) writer.WriteStringValue(uuid);
            else writer.WriteNumberValue(value.Number!.Value);
        }
    }

    private const string CustomMoodPrefix = "custom:";

    private const string NotEmptyMessage = "Import only works into an account without habits, routines, moods or journal entries.";

    private const string UniqueId = "Each id can be used once in this section.";

    /// <summary>The non-null items of a section with their error path; a null item adds an error.</summary>
    private static IEnumerable<(T Item, string Path)> Items<T>(List<T?>? items, string section, Dictionary<string, string[]> errors)
        where T : class
    {
        for (var i = 0; i < (items?.Count ?? 0); i++)
        {
            if (items![i] is { } item) yield return (item, $"{section}[{i}]");
            else errors[$"{section}[{i}]"] = ["Must be an object."];
        }
    }

    /// <summary>A journal or low day: the user's local today at the latest, the earliest imported habit start at the earliest, once per section.</summary>
    private static DateOnly ValidDay(DateOnly? value, DateOnly today, DateOnly? earliestStart, HashSet<DateOnly> seen,
        Dictionary<string, string[]> errors)
    {
        if (value is not { } date) errors["date"] = [Formats.DateMessage];
        else if (date > today) errors["date"] = ["Can't be after today."];
        else if (earliestStart is not { } start || date < start) errors["date"] = ["Can't be before your earliest habit's start."];
        else if (!seen.Add(date)) errors["date"] = ["Each date can be used once."];
        return value ?? default;
    }

    /// <summary>Moves <paramref name="local"/> into <paramref name="errors"/> under <paramref name="path"/>, keys in snake_case.</summary>
    private static void Nest(Dictionary<string, string[]> errors, string path, Dictionary<string, string[]> local)
    {
        foreach (var (field, messages) in local)
            errors[$"{path}.{JsonNamingPolicy.SnakeCaseLower.ConvertName(field)}"] = messages;
        local.Clear();
    }
}
