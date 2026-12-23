using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Ember.Api.Auth;
using Ember.Api.Hosting;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;

namespace Ember.Api.Journal;

/// <summary>The journal for the day, own moods and the private-journal key (contract "Journal for the day", "Private journal").</summary>
internal static class JournalEndpoints
{
    public sealed record EncryptedDto(int? V, string? Iv, string? Ct)
    {
        /// <summary>The sent value for <see cref="JournalValidation.WriteForm"/>; a missing field becomes one the check refuses.</summary>
        public EncryptedValue ToValue() => new(V ?? 0, Iv ?? "", Ct ?? "");
    }
    public sealed record DayNoteRequest(string? Text = null, [property: JsonConverter(typeof(LegacyIds.KeyConverter))] string? Mood = null,
        EncryptedDto? Encrypted = null);
    public sealed record HabitNoteRequest(string? Text = null, EncryptedDto? Encrypted = null);
    /// <param name="Id">The id the client chose, a UUIDv7; null lets the server make one.</param>
    public sealed record MoodRequest(string? Label = null, string? Emoji = null, EncryptedDto? Encrypted = null, bool? Archived = null,
        Guid? Id = null);
    public sealed record MoodPatch(string? Label = null, string? Emoji = null, EncryptedDto? Encrypted = null, bool? Archived = null);
    public sealed record PassphraseRequest(string? Salt, int? Iterations, string? Iv, string? Wrapped);
    public sealed record RecoveryRequest(string? Salt, string? Iv, string? Wrapped);
    public sealed record JournalKeyRequest(PassphraseRequest? Passphrase, RecoveryRequest? Recovery, string? Password = null,
        int? IfVersion = null)
    {
        /// <summary>The checked key material (<see cref="JournalValidation.ValidKey"/>); a missing field becomes one the check refuses.</summary>
        public JournalKey? Validate(Dictionary<string, string[]> errors) => JournalValidation.ValidKey(
            Passphrase is { } p ? new PassphraseWrap(p.Salt ?? "", p.Iterations ?? 0, p.Iv ?? "", p.Wrapped ?? "") : null,
            Recovery is { } r ? new RecoveryWrap(r.Salt ?? "", r.Iv ?? "", r.Wrapped ?? "") : null,
            errors);
    }

    /// <summary>A stored ciphertext; Core writes its version, iv and ciphertext together.</summary>
    public sealed record EncryptedBlobDto(int V, string Iv, string Ct);

    /// <summary>A day note: <see cref="DayNoteDto"/> in plaintext, <see cref="EncryptedDayNoteDto"/> in the private journal.</summary>
    [JsonDerivedType(typeof(DayNoteDto))]
    [JsonDerivedType(typeof(EncryptedDayNoteDto))]
    public abstract record StoredDayNoteDto;
    public sealed record DayNoteDto(DateOnly Date, string? Text, string? Mood) : StoredDayNoteDto;
    public sealed record EncryptedDayNoteDto(DateOnly Date, EncryptedBlobDto Encrypted) : StoredDayNoteDto;

    /// <summary>A habit note: <see cref="HabitNoteDto"/> in plaintext, <see cref="EncryptedHabitNoteDto"/> in the private journal.</summary>
    [JsonDerivedType(typeof(HabitNoteDto))]
    [JsonDerivedType(typeof(EncryptedHabitNoteDto))]
    public abstract record StoredHabitNoteDto;
    public sealed record HabitNoteDto(Guid HabitId, DateOnly Date, string? Text) : StoredHabitNoteDto;
    public sealed record EncryptedHabitNoteDto(Guid HabitId, DateOnly Date, EncryptedBlobDto Encrypted) : StoredHabitNoteDto;

    /// <summary>An own mood: <see cref="MoodDto"/> in plaintext, <see cref="EncryptedMoodDto"/> in the private journal.</summary>
    [JsonDerivedType(typeof(MoodDto))]
    [JsonDerivedType(typeof(EncryptedMoodDto))]
    public abstract record StoredMoodDto;
    public sealed record MoodDto(Guid Id, string? Label, string? Emoji, bool Archived) : StoredMoodDto;
    public sealed record EncryptedMoodDto(Guid Id, EncryptedBlobDto Encrypted, bool Archived) : StoredMoodDto;

    public sealed record PassphraseDto(string Salt, int Iterations, string Iv, string Wrapped);
    public sealed record RecoveryDto(string Salt, string Iv, string Wrapped);
    /// <param name="Passphrase">The passphrase wrap; null while the key has none.</param>
    public sealed record JournalKeyDto(int Version, bool TurningOff, PassphraseDto? Passphrase, RecoveryDto Recovery);
    public sealed record PasswordRequest(string? Password);
    public sealed record DeleteJournalKeyRequest(string? Password, bool? DiscardEncrypted);

    public static RouteGroupBuilder MapJournal(this RouteGroupBuilder api)
    {
        api.MapGet("/day-notes", async (string? from, string? to, ClaimsPrincipal principal, UserSettingsService settings,
            JournalService journal) =>
        {
            var userId = principal.UserId();
            var today = await settings.GetLocalTodayAsync(userId);
            var (start, end, errors) = Formats.DayRange(from, to, today, defaultDays: Formats.MaxRangeDays - 1, allowFutureTo: true,
                limitMessage: Formats.JournalRangeLimitMessage);
            if (errors.Count > 0) return Problems.Validation(errors);

            return Results.Ok((await journal.GetDayNotesAsync(userId, start, end)).Select(ToDto).ToList());
        }).Produces<List<StoredDayNoteDto>>();

        api.MapPut("/day-notes/{date}", async (string date, DayNoteRequest request, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ConsentService consent, JournalService journal) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            var userId = principal.UserId();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();
            var today = await settings.GetLocalTodayAsync(userId);
            if (day > today) return Problems.DayEdit(DayEditResult.InFuture)!;
            if (day != today && (await journal.GetDayNotesAsync(userId, day, day)).Count == 0
                && (await habits.GetEarliestHabitStartAsync(userId) is not { } start || day < start))
                return Problems.DayEdit(DayEditResult.BeforeHabitStart)!;

            var errors = new Dictionary<string, string[]>();
            var cipher = JournalValidation.WriteForm(request.Encrypted?.ToValue(), request.Text is not null || request.Mood is not null, true,
                await journal.GetJournalKeyAsync(userId), errors);
            string? text = null, mood = null;
            if (request.Encrypted is null)
            {
                text = JournalValidation.ValidText(request.Text, errors);
                mood = request.Mood;
                if (mood is not null && !await IsAllowedMoodAsync(userId, day, mood, journal))
                    errors["mood"] = ["Must be low, meh, okay, good, great or one of your own active moods."];
            }
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, note) = await journal.SetDayNoteAsync(userId, day, text, mood, cipher);
            if (result == NoteWriteResult.ConsentRequired) return Problems.ConsentRequired();
            return Results.Ok(note is null ? new DayNoteDto(day, null, null) : ToDto(note));
        }).Produces<StoredDayNoteDto>();

        api.MapDelete("/day-notes/{date}", async (string date, ClaimsPrincipal principal, JournalService journal) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            await journal.DeleteDayNoteAsync(principal.UserId(), day);
            return Results.NoContent();
        });

        api.MapGet("/habit-notes", async (string? from, string? to, Guid? habitId, ClaimsPrincipal principal, UserSettingsService settings,
            JournalService journal) =>
        {
            var userId = principal.UserId();
            var today = await settings.GetLocalTodayAsync(userId);
            var (start, end, errors) = Formats.DayRange(from, to, today, defaultDays: Formats.MaxRangeDays - 1, allowFutureTo: true,
                limitMessage: Formats.JournalRangeLimitMessage);
            if (errors.Count > 0) return Problems.Validation(errors);

            return Results.Ok((await journal.GetHabitNotesAsync(userId, start, end, habitId)).Select(ToDto).ToList());
        }).Produces<List<StoredHabitNoteDto>>();

        api.MapPut("/habits/{id:guid}/notes/{date}", async (Guid id, string date, HabitNoteRequest request, ClaimsPrincipal principal,
            HabitService habits, UserSettingsService settings, ConsentService consent, JournalService journal) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            var userId = principal.UserId();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();
            if (await habits.GetHabitAsync(userId, id) is not { } habit) return Problems.NotFound();
            var today = await settings.GetLocalTodayAsync(userId);
            if (day > today) return Problems.DayEdit(DayEditResult.InFuture)!;
            if (day != today && day < HabitRules.StartDate(habit, await settings.GetTimeZoneAsync(userId))
                && (await journal.GetHabitNotesAsync(userId, day, day, id)).Count == 0)
                return Problems.DayEdit(DayEditResult.BeforeHabitStart)!;

            var errors = new Dictionary<string, string[]>();
            var cipher = JournalValidation.WriteForm(request.Encrypted?.ToValue(), request.Text is not null, true, await journal.GetJournalKeyAsync(userId),
                errors, JournalLimits.HabitNoteCipherTextLength);
            string? text = null;
            if (request.Encrypted is null)
            {
                text = JournalValidation.ValidText(request.Text, errors, JournalLimits.HabitNoteLength);
                if (text is null && !errors.ContainsKey("text")) errors["text"] = ["Set text or encrypted. Delete the note to clear it."];
            }
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, note) = await journal.SetHabitNoteAsync(userId, id, day, text, cipher);
            return result switch
            {
                NoteWriteResult.Saved => Results.Ok(ToDto(note!)),
                NoteWriteResult.ConsentRequired => Problems.ConsentRequired(),
                _ => Problems.NotFound(),
            };
        }).Produces<StoredHabitNoteDto>();

        api.MapDelete("/habits/{id:guid}/notes/{date}", async (Guid id, string date, ClaimsPrincipal principal, JournalService journal) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            return await journal.DeleteHabitNoteAsync(principal.UserId(), id, day) ? Results.NoContent() : Problems.NotFound();
        });

        api.MapGet("/moods", async (ClaimsPrincipal principal, JournalService journal) =>
            (await journal.GetMoodsAsync(principal.UserId())).Select(ToDto).ToList());

        api.MapPost("/moods", async (MoodRequest request, ClaimsPrincipal principal, ConsentService consent, JournalService journal) =>
        {
            var userId = principal.UserId();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();
            if (request.Id is { } chosen && !Ids.IsNew(chosen)) return Problems.InvalidId();

            var errors = new Dictionary<string, string[]>();
            var cipher = JournalValidation.WriteForm(request.Encrypted?.ToValue(), request.Label is not null || request.Emoji is not null, true,
                await journal.GetJournalKeyAsync(userId), errors);
            string? label = null, emoji = null;
            if (request.Encrypted is null)
            {
                label = JournalValidation.ValidLabel(request.Label, errors);
                emoji = JournalValidation.ValidEmoji(request.Emoji, errors);
            }
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, mood) = await journal.AddMoodAsync(userId, label, emoji, cipher, request.Archived == true, request.Id);
            return result switch
            {
                MoodWriteResult.Saved or MoodWriteResult.Exists => Results.Created($"/api/moods/{mood!.Id}", ToDto(mood)),
                MoodWriteResult.ConsentRequired => Problems.ConsentRequired(),
                MoodWriteResult.IdTaken => Problems.IdTaken(),
                _ => MoodLimit(),
            };
        }).Produces<StoredMoodDto>(StatusCodes.Status201Created);

        api.MapPatch("/moods/{id:guid}", async (Guid id, JsonElement body, ClaimsPrincipal principal, ConsentService consent,
            JournalService journal) =>
        {
            MoodPatch? request;
            try
            {
                request = body.Deserialize<MoodPatch>(JsonSerializerOptions.Web);
            }
            catch (JsonException)
            {
                request = null;
            }
            if (request is null) return Problems.Validation("body", "Must be a JSON object with label, emoji, archived or encrypted.");
            var emojiGiven = body.EnumerateObject().Any(p => string.Equals(p.Name, "emoji", StringComparison.OrdinalIgnoreCase));

            var userId = principal.UserId();
            if (!await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();
            if (await journal.GetMoodAsync(userId, id) is not { } existing) return Problems.NotFound();

            var errors = new Dictionary<string, string[]>();
            var plaintextGiven = request.Label is not null || emojiGiven;
            var cipher = JournalValidation.WriteForm(request.Encrypted?.ToValue(), plaintextGiven, plaintextGiven, await journal.GetJournalKeyAsync(userId),
                errors);
            string? label = null, emoji = null;
            if (request.Encrypted is null && plaintextGiven)
            {
                label = request.Label is null ? existing.Label : JournalValidation.ValidLabel(request.Label, errors);
                if (label is null && !errors.ContainsKey("label")) errors["label"] = ["Required while the mood is stored encrypted."];
                emoji = emojiGiven ? JournalValidation.ValidEmoji(request.Emoji, errors) : existing.Emoji;
            }
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, mood) = await journal.EditMoodAsync(userId, id, label, emoji, cipher, request.Archived);
            return result switch
            {
                MoodWriteResult.Saved => Results.Ok(ToDto(mood!)),
                MoodWriteResult.LimitReached => MoodLimit(),
                MoodWriteResult.ConsentRequired => Problems.ConsentRequired(),
                _ => Problems.NotFound(),
            };
        }).Produces<StoredMoodDto>();

        api.MapGet("/me/journal-key", async (ClaimsPrincipal principal, JournalService journal) =>
            await journal.GetJournalKeyAsync(principal.UserId()) is { } key ? Results.Ok(ToDto(key)) : Problems.NotFound())
            .Produces<JournalKeyDto>();

        api.MapPut("/me/journal-key", async (JournalKeyRequest request, ClaimsPrincipal principal, UserManager<User> users,
            SignInManager<User> signIn, JournalService journal) =>
        {
            var errors = new Dictionary<string, string[]>();
            var material = request.Validate(errors);
            if (errors.Count > 0) return Problems.Validation(errors);

            var user = await users.GetUserAsync(principal);
            if (user is null) return Problems.Unauthenticated();
            if (await PasswordChecks.PasswordProblemAsync(user, request.Password, users, signIn) is { } problem) return problem;

            return await journal.PutJournalKeyAsync(user.Id, material!, request.IfVersion) is { } key
                ? Results.Ok(ToDto(key))
                : Problems.Conflict("The journal key was changed meanwhile. Reload and try again.");
        }).Produces<JournalKeyDto>().RequireRateLimiting(RateLimits.AuthPolicy);

        api.MapPost("/me/journal-key/turn-off", async (PasswordRequest? request, ClaimsPrincipal principal, UserManager<User> users,
            SignInManager<User> signIn, JournalService journal, JournalLinks links) =>
        {
            var user = await users.GetUserAsync(principal);
            if (user is null) return Problems.Unauthenticated();
            if (await PasswordChecks.PasswordProblemAsync(user, request?.Password, users, signIn) is { } problem) return problem;

            var key = await journal.TurnOffJournalAsync(user.Id);
            links.Clear(user.Id);
            return key is not null ? Results.Ok(ToDto(key)) : Problems.NotFound();
        }).Produces<JournalKeyDto>().RequireRateLimiting(RateLimits.AuthPolicy);

        api.MapDelete("/me/journal-key", async ([FromBody] DeleteJournalKeyRequest? request, ClaimsPrincipal principal,
            UserManager<User> users, SignInManager<User> signIn, JournalService journal, JournalLinks links) =>
        {
            var user = await users.GetUserAsync(principal);
            if (user is null) return Problems.Unauthenticated();
            if (await PasswordChecks.PasswordProblemAsync(user, request?.Password, users, signIn) is { } problem) return problem;

            if (!await journal.DeleteJournalKeyAsync(user.Id, request?.DiscardEncrypted == true))
                return Problems.Conflict("Some journal entries, moods, pill box texts or your “What helps me” list are still encrypted. Finish turning the private journal off first.");
            links.Clear(user.Id);
            return Results.NoContent();
        }).RequireRateLimiting(RateLimits.AuthPolicy);

        return api;
    }

    private static IResult MoodLimit()
        => Problems.Conflict($"You already have {JournalService.MaxActiveMoodsPerUser} active moods. Archive one to add another.");

    private static async Task<bool> IsAllowedMoodAsync(Guid userId, DateOnly day, string mood, JournalService journal)
    {
        if (JournalValidation.BuiltInMoods.Contains(mood)) return true;
        if (!JournalValidation.TryParseCustomMood(mood, out var id)) return false;
        var stored = await journal.GetDayNoteAsync(userId, day);
        if (stored?.Mood == mood) return true;
        return await journal.GetMoodAsync(userId, id) is { CipherVersion: null } own && (!own.Archived || stored?.CipherVersion is not null);
    }

    private static StoredDayNoteDto ToDto(DayNote note) => note.CipherVersion is { } version
        ? new EncryptedDayNoteDto(note.Date, new EncryptedBlobDto(version, note.CipherIv!, note.CipherText!))
        : new DayNoteDto(note.Date, note.Text, note.Mood);

    private static StoredHabitNoteDto ToDto(HabitNote note) => note.CipherVersion is { } version
        ? new EncryptedHabitNoteDto(note.HabitId, note.Date, new EncryptedBlobDto(version, note.CipherIv!, note.CipherText!))
        : new HabitNoteDto(note.HabitId, note.Date, note.Text);

    private static StoredMoodDto ToDto(Mood mood) => mood.CipherVersion is { } version
        ? new EncryptedMoodDto(mood.Id, new EncryptedBlobDto(version, mood.CipherIv!, mood.CipherText!), mood.Archived)
        : new MoodDto(mood.Id, mood.Label, mood.Emoji, mood.Archived);

    private static JournalKeyDto ToDto(JournalKey key) => new(
        key.Version, key.TurningOff,
        key.HasPassphrase ? new PassphraseDto(key.PassphraseSalt!, key.PassphraseIterations!.Value, key.PassphraseIv!, key.PassphraseWrapped!) : null,
        new RecoveryDto(key.RecoverySalt, key.RecoveryIv, key.RecoveryWrapped));
}
