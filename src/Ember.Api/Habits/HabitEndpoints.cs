using System.Security.Claims;
using System.Text.Json.Serialization;
using Ember.Api.Hosting;
using Ember.Api.Journal;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Api.Habits;

/// <summary>Habits, their days and the habit templates.</summary>
internal static class HabitEndpoints
{
    /// <summary>A habit's <c>today</c>: a <see cref="DayDto"/> for a build habit, a <see cref="LetGoDayDto"/> for a let-go habit.</summary>
    [JsonDerivedType(typeof(DayDto))]
    [JsonDerivedType(typeof(LetGoDayDto))]
    public abstract record HabitTodayDto;

    /// <summary>A habit's <c>stats</c>: a <see cref="StatsDto"/> for a build habit, a <see cref="LetGoStatsDto"/> for a let-go habit.</summary>
    [JsonDerivedType(typeof(StatsDto))]
    [JsonDerivedType(typeof(LetGoStatsDto))]
    public abstract record HabitStatsDto;

    public sealed record DayDto(DateOnly Date, DayState State, bool? Completed, int Count, bool Skipped, IReadOnlyList<int> Slots) : HabitTodayDto;
    public sealed record WeekDto(int Done, int Target);

    /// <summary>A periodic habit's period holding today (<see cref="HabitRules.PeriodProgress"/>): its first and last day, check-ins and target.</summary>
    public sealed record PeriodDto(DateOnly From, DateOnly To, int Done, int Target);

    public sealed record StatsDto(int? Streak, int? GraceUsed, int? BestStreak, int Last7, WeekDto? Week, PeriodDto? Period) : HabitStatsDto;
    public sealed record LetGoDayDto(DateOnly Date, LetGoDayState State, int Slips, bool MadeIt) : HabitTodayDto;
    public sealed record LetGoStatsDto(int DaysFree, int LongestStretch, int FreeDaysThisMonth, int SlipDaysLast30) : HabitStatsDto;
    public sealed record SlipDto(DateOnly Date, int Count, List<string> Reasons);
    public sealed record MadeItDto(DateOnly Date);

    /// <summary>
    /// A habit; <see cref="Kind"/> says which forms of <see cref="Today"/> and <see cref="Stats"/> it carries. <see cref="PeriodWeeks"/>
    /// is set for weekly habits only (1 every week), <see cref="ReminderDay"/> only for weekly and monthly ones that have one, and
    /// <see cref="Yesterday"/>, the open day before <see cref="Today"/> (<see cref="HabitRules.OpenDays"/>), for build habits only.
    /// </summary>
    public sealed record HabitDto(
        Guid Id, string Name, FrequencyType Frequency, int? WeeklyTarget, string? ReminderTime,
        DateOnly? PausedFrom, DateOnly? PausedUntil, bool PausedToday, DateTime CreatedAt, DateOnly StartDate,
        HabitTodayDto Today, HabitStatsDto Stats, List<string> ReminderChannels, List<string>? Days, int TimesPerDay, Guid? RoutineId,
        List<string> ReminderTimes, List<string> ReminderExclusions, bool ServerReminders, HabitKind Kind, int? TimerMinutes,
        HabitPicture? Picture, int? PortionAmount, PortionUnit? PortionUnit, bool PictureOfferAnswered, List<PillSlotDto> PillSlots,
        bool OfferNote, JournalEndpoints.EncryptedBlobDto? PillSlotText, int? PeriodWeeks, int? ReminderDay, DayDto? Yesterday);

    /// <summary>
    /// One pill box slot; <see cref="Time"/> is its reminder time as <c>HH:mm</c>, null for none. While Private mode holds the slot text
    /// (<see cref="HabitDto.PillSlotText"/>), <see cref="Name"/> and <see cref="Note"/> are empty.
    /// </summary>
    public sealed record PillSlotDto(string Name, string Note, string? Time);

    /// <summary>The name and note of a pill slot as the client read them, for <see cref="SealPillSlotsRequest"/>; a missing one is empty.</summary>
    public sealed record PillSlotWasDto(string? Name = null, string? Note = null);

    /// <summary>
    /// Seals a pills habit's slot text (<c>POST /habits/{id}/pill-slot-text</c>): <c>PillSlotText</c> is the blob, <c>PillSlotsWas</c> the
    /// names and notes the client read and sealed, entry i for slot i.
    /// </summary>
    public sealed record SealPillSlotsRequest(JournalEndpoints.EncryptedDto? PillSlotText = null, PillSlotWasDto?[]? PillSlotsWas = null);

    public sealed record TemplateDto(string Key, string Name, string Description, string SuggestedReminderTime,
        HabitTemplates.FrequencyHint Frequency, int? WeeklyTarget);

    /// <summary>
    /// One pill box slot as sent; a missing or null name or note counts as empty. <see cref="Time"/> is the slot's reminder time as
    /// <c>HH:mm</c>, null for none; <see cref="TimeSent"/> says whether the key was sent at all, even as null.
    /// </summary>
    public sealed record PillSlotRequest(string? Name = null, string? Note = null)
    {
        private readonly string? _time;

        public string? Time
        {
            get => _time;
            init
            {
                _time = value;
                TimeSent = true;
            }
        }

        internal bool TimeSent { get; private init; }

        /// <summary>
        /// The slots of a request in Core types, a missing name or note as empty, with whether some slot sent a time (the shape of a
        /// client that knows slot times); null slots when none were sent. A time that isn't <c>HH:mm</c> adds an error on
        /// <c>pillSlots</c>.
        /// </summary>
        public static (PillSlot?[]? Slots, bool TimesSent) ToSlots(PillSlotRequest?[]? slots, Dictionary<string, string[]> errors)
        {
            if (slots is null) return (null, false);
            var parsed = slots.Select(s =>
            {
                if (s is null) return null;
                TimeOnly? time = null;
                if (s.Time is not null)
                {
                    if (WireFormat.TryParseTime(s.Time, out var value)) time = value;
                    else errors["pillSlots"] = ["Each time must be a time as HH:mm."];
                }
                return new PillSlot(s.Name ?? "", s.Note ?? "", time);
            }).ToArray();
            return (parsed, slots.Any(s => s?.TimeSent == true));
        }
    }

    /// <param name="Id">The id the client chose, a UUIDv7; null lets the server make one.</param>
    /// <param name="PillSlotText">The pill slots' sealed names and notes (slots without plaintext text); only with Private mode on.</param>
    /// <param name="PeriodWeeks">Weekly only: 1 every week, 2 to 4 once every that many weeks.</param>
    /// <param name="ReminderDay">Weekly: the ISO weekday 1 (Monday) to 7; monthly: the day of the month 1 to 31.</param>
    /// <param name="StartDate">The local day to count the habit from, <c>yyyy-MM-dd</c>, from 2020-01-01 to today; missing means today.</param>
    public sealed record CreateHabitRequest(string? Name, string? Frequency, string? ReminderTime = null, int? WeeklyTarget = null,
        string?[]? Days = null, int? TimesPerDay = null, string?[]? ReminderTimes = null, string?[]? ReminderExclusions = null,
        string? Kind = null, int? TimerMinutes = null, string? Picture = null, int? PortionAmount = null, string? PortionUnit = null,
        bool? PictureOfferAnswered = null, PillSlotRequest?[]? PillSlots = null, Guid? Id = null, bool? OfferNote = null,
        JournalEndpoints.EncryptedDto? PillSlotText = null, int? PeriodWeeks = null, int? ReminderDay = null, string? StartDate = null);

    /// <param name="PillSlotText">The pill slots' sealed names and notes: missing keeps the stored text, null removes it, a blob replaces it.</param>
    /// <param name="PeriodWeeks">Weekly only: 1 every week, 2 to 4 once every that many weeks; missing keeps it while the habit stays weekly.</param>
    /// <param name="ReminderDay">The weekday (weekly) or day of the month (monthly) reminders are for; missing keeps it while the frequency stays.</param>
    /// <param name="ClearReminderDay">Removes the reminder day.</param>
    /// <param name="StartDate">The local day to count the habit from, <c>yyyy-MM-dd</c>, from 2020-01-01 to today and not after the habit's first entry.</param>
    public sealed record UpdateHabitRequest(string? Name = null, string? ReminderTime = null, bool? ClearReminder = null,
        string? Frequency = null, int? WeeklyTarget = null, string?[]? ReminderExclusions = null, string?[]? Days = null,
        int? TimesPerDay = null, string?[]? ReminderTimes = null, string? Kind = null, int? TimerMinutes = null, bool? ClearTimer = null,
        string? Picture = null, int? PortionAmount = null, string? PortionUnit = null, bool? ClearPicture = null,
        bool? PictureOfferAnswered = null, PillSlotRequest?[]? PillSlots = null, bool? OfferNote = null, int? PeriodWeeks = null,
        int? ReminderDay = null, bool? ClearReminderDay = null, string? StartDate = null)
    {
        private readonly JournalEndpoints.EncryptedDto? _pillSlotText;

        public JournalEndpoints.EncryptedDto? PillSlotText
        {
            get => _pillSlotText;
            init
            {
                _pillSlotText = value;
                PillSlotTextSent = true;
            }
        }

        /// <summary>Whether <c>pillSlotText</c> was sent at all, even as null.</summary>
        internal bool PillSlotTextSent { get; private init; }
    }
    public sealed record SlipRequest(string? Date, string? Reason);
    public sealed record PauseRequest(string? Until);
    public sealed record DayRequest(bool? Completed, int? Count, int[]? Slots = null);

    private const string SlotTextChangedDetail = "The slot text changed meanwhile or Private mode isn't on. Reload and try again.";

    private sealed record UserDays(TimeZoneInfo Tz, DateOnly Today, int GraceDays, IReadOnlySet<DateOnly> LowDays, User Destinations,
        HashSet<string> DestinationIds);

    public static RouteGroupBuilder MapHabits(this RouteGroupBuilder api)
    {
        api.MapGet("/habits", async (ClaimsPrincipal principal, HabitService habits, UserSettingsService settings, ReminderService reminders) =>
        {
            var userId = principal.UserId();
            var list = await habits.GetHabitsAsync(userId);
            var days = await LoadUserDays(habits, settings, reminders, userId);
            return list.Select(h => ToDto(h, days)).ToList();
        });

        api.MapGet("/habits/{id:guid}", async (Guid id, ClaimsPrincipal principal, HabitService habits, UserSettingsService settings,
            ReminderService reminders) =>
            await HabitResult(habits, settings, reminders, principal.UserId(), id))
            .Produces<HabitDto>();

        api.MapPost("/habits", async (CreateHabitRequest request, ClaimsPrincipal principal, HabitService habits, UserSettingsService settings,
            ReminderService reminders, JournalService journal) =>
        {
            if (request.Id is { } chosen && !Ids.IsNew(chosen)) return Problems.InvalidId();
            var slotErrors = new Dictionary<string, string[]>();
            var (slots, _) = PillSlotRequest.ToSlots(request.PillSlots, slotErrors);
            var (definition, errors) = HabitValidation.ValidateNew(new HabitDraft(request.Name, request.ReminderTime, request.Frequency,
                request.WeeklyTarget, request.Days, request.TimesPerDay, request.ReminderTimes, request.Kind, request.TimerMinutes,
                request.Picture, request.PortionAmount, request.PortionUnit, slots, PeriodWeeks: request.PeriodWeeks,
                ReminderDay: request.ReminderDay));
            foreach (var (field, messages) in slotErrors) errors[field] = messages;
            var userId = principal.UserId();
            var exclusions = await ReminderExclusions.ParseAsync(request.ReminderExclusions, reminders, userId, errors);
            var startedOn = await ParseStartDateAsync(request.StartDate, settings, userId, errors);
            var cipher = slots is null && request.PillSlotText is null
                ? null
                : JournalValidation.PillSlotTextForm(request.PillSlotText?.ToValue(), definition.PictureState.Picture, [], slots,
                    await journal.GetJournalKeyAsync(userId), errors);
            if (errors.Count > 0) return Problems.Validation(errors);

            var (result, habit) = await habits.AddHabitAsync(userId, definition with { Id = request.Id, StartedOn = startedOn }, exclusions,
                request.PictureOfferAnswered == true, request.OfferNote ?? true, cipher);
            return result switch
            {
                HabitWriteResult.Saved or HabitWriteResult.Exists =>
                    Results.Created($"/api/habits/{habit!.Id}", ToDto(habit, await LoadUserDays(habits, settings, reminders, userId))),
                HabitWriteResult.ConsentRequired => Problems.ConsentRequired(),
                HabitWriteResult.LimitReached => Problems.HabitLimit(),
                HabitWriteResult.IdTaken => Problems.IdTaken(),
                HabitWriteResult.SlotTextChanged => Problems.Conflict(SlotTextChangedDetail),
                _ => throw new InvalidOperationException($"A habit create doesn't end with {result}."),
            };
        }).Produces<HabitDto>(StatusCodes.Status201Created);

        api.MapPatch("/habits/{id:guid}", async (Guid id, UpdateHabitRequest request, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders, ConsentService consent, JournalService journal) =>
        {
            var userId = principal.UserId();
            var habit = await habits.GetHabitAsync(userId, id);
            if (habit is null) return Problems.NotFound();

            var clearPicture = request.ClearPicture == true;
            var slotErrors = new Dictionary<string, string[]>();
            var (slots, slotTimesSent) = PillSlotRequest.ToSlots(request.PillSlots, slotErrors);
            var ((name, reminder, frequency, days, timesPerDay, reminderTimes, picture, portionUnit, nextPicture, pillSlots, periodWeeks,
                    reminderDay), errors) =
                HabitValidation.ValidateChange(new HabitChange(request.Name, request.ReminderTime, request.ClearReminder == true,
                    request.Frequency, request.WeeklyTarget, request.Days, request.TimesPerDay, request.ReminderTimes, request.Kind,
                    request.TimerMinutes, request.ClearTimer == true, request.Picture, request.PortionAmount, request.PortionUnit, clearPicture,
                    slots, slotTimesSent, request.PeriodWeeks, request.ReminderDay, request.ClearReminderDay == true), habit);
            foreach (var (field, messages) in slotErrors) errors[field] = messages;
            var exclusions = await ReminderExclusions.ParseAsync(request.ReminderExclusions, reminders, userId, errors);
            var startedOn = await ParseStartDateAsync(request.StartDate, settings, userId, errors);
            var cipher = request.PillSlotText is null && pillSlots is null
                ? null
                : JournalValidation.PillSlotTextForm(request.PillSlotText?.ToValue(), nextPicture, habit.PillSlots, pillSlots,
                    await journal.GetJournalKeyAsync(userId), errors);
            if (errors.Count > 0) return Problems.Validation(errors);
            if (((name is not null && name != habit.Name) || PictureRules.WritesPillSlotText(habit.PillSlots, nextPicture, pillSlots)
                    || PictureRules.WritesPillSlotCipher(habit, cipher))
                && !await consent.HasHealthDataConsentAsync(userId)) return Problems.ConsentRequired();

            if (startedOn is { } startDate && startDate != HabitRules.StartDate(habit, await settings.GetTimeZoneAsync(userId)))
            {
                var (startResult, firstEntry) = await habits.SetStartDateAsync(userId, id, startDate);
                if (StartDateProblem(startResult, firstEntry) is { } startProblem) return startProblem;
            }
            if (frequency is not null || request.WeeklyTarget is not null || request.Days is not null || request.TimesPerDay is not null
                || request.PeriodWeeks is not null || request.ReminderDay is not null || request.ClearReminderDay == true)
                await habits.SetScheduleAsync(userId, id, frequency ?? habit.FrequencyType, request.WeeklyTarget ?? habit.WeeklyTarget, days,
                    timesPerDay, periodWeeks, reminderDay);
            if ((name is not null || reminder is not null || reminderTimes is not null || request.ClearReminder == true || exclusions is not null
                    || request.TimerMinutes is not null || request.ClearTimer == true || picture is not null || request.PortionAmount is not null
                    || portionUnit is not null || clearPicture || request.PictureOfferAnswered == true || pillSlots is not null
                    || request.OfferNote is not null || request.PillSlotTextSent)
                && (await habits.EditHabitAsync(userId, id, name, reminder, request.ClearReminder == true, exclusions, reminderTimes,
                    request.TimerMinutes, request.ClearTimer == true, picture, request.PortionAmount, portionUnit, clearPicture,
                    request.PictureOfferAnswered == true, pillSlots, slotTimesSent, request.OfferNote,
                    request.PillSlotTextSent ? new PillSlotTextChange(cipher) : null)).Result is var edited
                && edited is HabitWriteResult.ConsentRequired or HabitWriteResult.SlotTextChanged)
                return edited == HabitWriteResult.SlotTextChanged ? Problems.Conflict(SlotTextChangedDetail) : Problems.ConsentRequired();

            return await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapPost("/habits/{id:guid}/pill-slot-text", async (Guid id, SealPillSlotsRequest request, ClaimsPrincipal principal,
            HabitService habits, UserSettingsService settings, ReminderService reminders, JournalService journal) =>
        {
            var userId = principal.UserId();
            var errors = new Dictionary<string, string[]>();
            if (request.PillSlotText is null) errors["pillSlotText"] = ["Required."];
            if (request.PillSlotsWas is null) errors["pillSlotsWas"] = ["Required."];
            else if (request.PillSlotsWas.Length > Limits.TimesPerDay || request.PillSlotsWas.Any(s => s is null
                || s.Name?.Length > Limits.PillSlotNameLength || s.Note?.Length > Limits.PillSlotNoteLength
                || s.Name?.Contains('\0') == true || s.Note?.Contains('\0') == true))
                errors["pillSlotsWas"] = [$"At most {Limits.TimesPerDay} slots, each name at most {Limits.PillSlotNameLength} and each note at most {Limits.PillSlotNoteLength} characters, without null characters."];
            var cipher = request.PillSlotText is null
                ? null
                : JournalValidation.WriteForm(request.PillSlotText.ToValue(), false, false, await journal.GetJournalKeyAsync(userId), errors,
                    JournalLimits.PillSlotsCipherTextLength, "pillSlotText");
            if (errors.Count > 0 || cipher is null) return Problems.Validation(errors);

            var was = request.PillSlotsWas!.Select(s => new PillSlot(s!.Name ?? "", s.Note ?? "")).ToList();
            return await habits.SealPillSlotsAsync(userId, id, cipher, was) switch
            {
                PillSlotSealResult.Sealed => await HabitResult(habits, settings, reminders, userId, id),
                PillSlotSealResult.NotFound => Problems.NotFound(),
                PillSlotSealResult.PrivateModeOff => Problems.Conflict("Private mode isn't on."),
                _ => Problems.Conflict("The slot text changed meanwhile or is already sealed. Reload and try again."),
            };
        }).Produces<HabitDto>();

        api.MapDelete("/habits/{id:guid}", async (Guid id, ClaimsPrincipal principal, HabitService habits) =>
            await habits.DeleteHabitAsync(principal.UserId(), id) ? Results.NoContent() : Problems.NotFound());

        api.MapPost("/habits/{id:guid}/pause", async (Guid id, PauseRequest request, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            var userId = principal.UserId();
            DateOnly? until = null;
            if (request.Until is not null)
            {
                if (!Formats.TryParseDate(request.Until, out var date)) return Problems.Validation("until", Formats.DateMessage);
                if (date < await settings.GetLocalTodayAsync(userId)) return Problems.Validation("until", "Can't be before today.");
                until = date;
            }

            return await habits.PauseHabitAsync(userId, id, until) is null
                ? Problems.NotFound()
                : await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapGet("/habits/{id:guid}/days", async (Guid id, string? from, string? to, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings) =>
        {
            var userId = principal.UserId();
            var (start, end, errors) = Formats.DayRange(from, to, await settings.GetLocalTodayAsync(userId), defaultDays: 13);
            if (errors.Count > 0) return Problems.Validation(errors);
            if ((await habits.GetHabitKindsAsync(userId)).GetValueOrDefault(id) == HabitKind.LetGo)
                return Problems.DayEdit(DayEditResult.LetGoHabit)!;

            var days = await habits.GetHabitDaysAsync(userId, id, start, end);
            return days is null ? Problems.NotFound() : Results.Ok(days.Select(ToDayDto).ToList());
        }).Produces<List<DayDto>>();

        api.MapPut("/habits/{id:guid}/days/{date}", async (Guid id, string date, DayRequest request, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            var errors = new Dictionary<string, string[]>();
            if (!Formats.TryParseDate(date, out var day)) errors["date"] = [Formats.DateMessage];
            if (request.Completed is null && request.Count is null && request.Slots is null) errors["completed"] = ["Send completed, count or slots."];
            if (request.Completed is not null && request.Count is not null) errors["count"] = ["Can't be combined with completed."];
            if (request.Slots is not null && (request.Completed is not null || request.Count is not null))
                errors["slots"] = ["Can't be combined with completed or count."];
            if (errors.Count > 0) return Problems.Validation(errors);

            var userId = principal.UserId();
            if (request.Slots is { } slots)
            {
                if (await habits.GetHabitAsync(userId, id) is not { } slotted) return Problems.NotFound();
                if (!DaySlots.AreValid(slots, slotted.TimesPerDay))
                    return Problems.Validation("slots", $"Must be different slots from 0 to {slotted.TimesPerDay - 1}.");
                return Problems.DayEdit(await habits.SetSlotsAsync(userId, id, day, slots))
                    ?? await HabitResult(habits, settings, reminders, userId, id);
            }
            if (request.Count is not { } count)
                return Problems.DayEdit(await habits.CheckInAsync(userId, id, day, request.Completed!.Value))
                    ?? await HabitResult(habits, settings, reminders, userId, id);

            if (await habits.GetHabitAsync(userId, id) is not { } habit) return Problems.NotFound();
            if (count < 0) return Problems.Validation("count", "Can't be negative.");
            return Problems.DayEdit(await habits.SetCountAsync(userId, id, day, Math.Min(count, habit.TimesPerDay)))
                ?? await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapDelete("/habits/{id:guid}/days/{date}", async (Guid id, string date, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            var userId = principal.UserId();
            return Problems.DayEdit(await habits.ClearDayAsync(userId, id, day))
                ?? await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapGet("/habits/{id:guid}/slips", async (Guid id, string? from, string? to, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings) =>
        {
            var userId = principal.UserId();
            var (start, end, errors) = Formats.DayRange(from, to, await settings.GetLocalTodayAsync(userId), defaultDays: 13);
            if (errors.Count > 0) return Problems.Validation(errors);

            var slips = await habits.GetSlipsAsync(userId, id, start, end);
            return slips is null ? Problems.NotFound() : Results.Ok(slips.Select(s => new SlipDto(s.Date, s.Count, s.Reasons)).ToList());
        }).Produces<List<SlipDto>>();

        api.MapPost("/habits/{id:guid}/slips", async (Guid id, SlipRequest request, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            var errors = new Dictionary<string, string[]>();
            if (!Formats.TryParseDate(request.Date, out var day)) errors["date"] = [Formats.DateMessage];
            if (request.Reason is not null && !HabitSlip.ReasonIds.Contains(request.Reason))
                errors["reason"] = [$"Must be one of {string.Join(", ", HabitSlip.ReasonIds)}."];
            if (errors.Count > 0) return Problems.Validation(errors);

            var userId = principal.UserId();
            return SlipProblem(await habits.AddSlipAsync(userId, id, day, request.Reason))
                ?? await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapDelete("/habits/{id:guid}/slips/{date}", async (Guid id, string date, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            var userId = principal.UserId();
            return SlipProblem(await habits.RemoveSlipsAsync(userId, id, day)) ?? await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapGet("/habits/{id:guid}/made-it", async (Guid id, string? from, string? to, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings) =>
        {
            var userId = principal.UserId();
            var (start, end, errors) = Formats.DayRange(from, to, await settings.GetLocalTodayAsync(userId), defaultDays: 13);
            if (errors.Count > 0) return Problems.Validation(errors);

            var days = await habits.GetMadeItDaysAsync(userId, id, start, end);
            return days is null ? Problems.NotFound() : Results.Ok(days.Select(m => new MadeItDto(m.Date)).ToList());
        }).Produces<List<MadeItDto>>();

        api.MapPut("/habits/{id:guid}/made-it/{date}", async (Guid id, string date, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            var userId = principal.UserId();
            return MadeItProblem(await habits.MarkMadeItAsync(userId, id, day)) ?? await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        api.MapDelete("/habits/{id:guid}/made-it/{date}", async (Guid id, string date, ClaimsPrincipal principal, HabitService habits,
            UserSettingsService settings, ReminderService reminders) =>
        {
            if (!Formats.TryParseDate(date, out var day)) return Problems.Validation("date", Formats.DateMessage);

            var userId = principal.UserId();
            return MadeItProblem(await habits.RemoveMadeItAsync(userId, id, day)) ?? await HabitResult(habits, settings, reminders, userId, id);
        }).Produces<HabitDto>();

        return api;
    }

    public static RouteGroupBuilder MapHabitTemplates(this RouteGroupBuilder api)
    {
        api.MapGet("/habit-templates", () => HabitTemplates.All
            .Select(t => new TemplateDto(t.Key, t.DisplayName, t.Description, Formats.Time(t.SuggestedReminderTime), t.Frequency,
                t.Frequency == HabitTemplates.FrequencyHint.Weekly ? t.WeeklyTarget : null))
            .ToList());
        return api;
    }

    /// <summary>The day a request's <c>startDate</c> names, or null when it sent none; a malformed or out of range one adds an error on <c>startDate</c>.</summary>
    private static async Task<DateOnly?> ParseStartDateAsync(string? value, UserSettingsService settings, Guid userId,
        Dictionary<string, string[]> errors)
    {
        if (value is null) return null;
        if (!Formats.TryParseDate(value, out var date))
        {
            errors["startDate"] = [Formats.DateMessage];
            return null;
        }
        HabitValidation.ValidateStartDate(date, await settings.GetLocalTodayAsync(userId), errors);
        return date;
    }

    private static IResult? StartDateProblem(StartDateResult result, DateOnly? firstEntry) => result switch
    {
        StartDateResult.Saved => null,
        StartDateResult.NotFound => Problems.NotFound(),
        StartDateResult.InFuture => Problems.Validation("startDate", "Can't be after today."),
        StartDateResult.BeforeEarliestDate => Problems.Validation("startDate", $"Can't be before {Limits.EarliestDate:yyyy-MM-dd}."),
        StartDateResult.AfterFirstEntry => Problems.Validation("startDate", $"Can't be after the first entry on {firstEntry:yyyy-MM-dd}."),
        _ => throw new ArgumentOutOfRangeException(nameof(result), result, null),
    };

    private static IResult? SlipProblem(SlipResult result) => result switch
    {
        SlipResult.Saved => null,
        SlipResult.HabitNotFound => Problems.NotFound(),
        SlipResult.NotLetGo => Problems.Validation("kind", "Only for let-go habits."),
        SlipResult.InFuture => Problems.Validation("date", "Can't be after today."),
        SlipResult.BeforeHabitStart => Problems.Validation("date", "Can't be before the habit's start."),
        SlipResult.ConsentRequired => Problems.ConsentRequired(),
        _ => throw new ArgumentOutOfRangeException(nameof(result), result, null),
    };

    private static IResult? MadeItProblem(MadeItResult result) => result switch
    {
        MadeItResult.Saved => null,
        MadeItResult.HabitNotFound => Problems.NotFound(),
        MadeItResult.NotLetGo => Problems.Validation("kind", "Only for let-go habits."),
        MadeItResult.InFuture => Problems.Validation("date", "Can't be after today."),
        MadeItResult.BeforeHabitStart => Problems.Validation("date", "Can't be before the habit's start."),
        MadeItResult.Paused => Problems.Validation("date", "Can't be on a paused day."),
        MadeItResult.Slipped => Problems.Validation("date", "That day has a slip noted."),
        MadeItResult.ConsentRequired => Problems.ConsentRequired(),
        _ => throw new ArgumentOutOfRangeException(nameof(result), result, null),
    };

    private static async Task<IResult> HabitResult(HabitService habits, UserSettingsService settings, ReminderService reminders, Guid userId, Guid id)
        => await habits.GetHabitAsync(userId, id) is { } habit
            ? Results.Ok(ToDto(habit, await LoadUserDays(habits, settings, reminders, userId)))
            : Problems.NotFound();

    private static async Task<UserDays> LoadUserDays(HabitService habits, UserSettingsService settings, ReminderService reminders, Guid userId)
    {
        var destinations = await reminders.GetUserWithDestinationsAsync(userId) ?? new User { Id = userId };
        return new(await settings.GetTimeZoneAsync(userId), await settings.GetLocalTodayAsync(userId),
            await settings.GetGraceDaysAsync(userId), await habits.GetLowDaysAsync(userId), destinations, ReminderDestinations.Ids(destinations));
    }

    private static HabitDto ToDto(Habit habit, UserDays user)
    {
        HabitTodayDto today;
        HabitStatsDto stats;
        DayDto? yesterday = null;
        if (habit.Kind == HabitKind.LetGo)
        {
            var day = LetGoRules.DayOn(habit, user.Today, user.Tz);
            var l = LetGoRules.StatsOn(habit, user.Today, user.Tz);
            today = new LetGoDayDto(day.Date, day.State, day.Slips, day.MadeIt);
            stats = new LetGoStatsDto(l.DaysFree, l.LongestStretch, l.FreeDaysThisMonth, l.SlipDaysLast30);
        }
        else
        {
            var s = HabitRules.StatsOn(habit, user.Today, user.GraceDays, user.LowDays, user.Tz);
            today = ToDayDto(HabitRules.DayOn(habit, user.Today, user.Today, user.Tz, user.LowDays));
            yesterday = ToDayDto(HabitRules.DayOn(habit, user.Today.AddDays(-1), user.Today, user.Tz, user.LowDays));
            stats = new StatsDto(s.Streak, s.GraceUsed, s.BestStreak, s.Last7, s.Week is { } week ? new WeekDto(week.Done, week.Target) : null,
                s.Period is { } period ? new PeriodDto(period.From, period.To, period.Done, period.Target) : null);
        }
        var targets = ReminderDestinations.Resolve(user.Destinations, habit.ReminderExclusions);

        return new HabitDto(
            habit.Id, habit.Name, habit.FrequencyType, habit.WeeklyTarget,
            habit.ReminderTime is { } time ? Formats.Time(time) : null,
            habit.PausedFrom, habit.PausedUntil, HabitRules.IsPausedOn(habit, user.Today),
            DateTime.SpecifyKind(habit.CreatedAt, DateTimeKind.Utc), HabitRules.StartDate(habit, user.Tz),
            today, stats,
            ReminderDestinations.LegacyChannels(targets),
            habit.FrequencyType == FrequencyType.Weekdays && habit.Days is { } days ? ScheduleDayNames.ToNames(days) : null,
            habit.TimesPerDay, habit.RoutineId, habit.ReminderTimes.Select(Formats.Time).ToList(),
            habit.ReminderExclusions.Where(user.DestinationIds.Contains).ToList(), targets.Any,
            habit.Kind, habit.TimerMinutes,
            habit.Picture, habit.PortionAmount, habit.PortionUnit, habit.PictureOfferAnswered,
            PictureRules.PillSlotsOf(habit).Select(s => new PillSlotDto(s.Name, s.Note, s.Time is { } t ? Formats.Time(t) : null)).ToList(),
            habit.OfferNote,
            habit.PillSlotsCipherVersion is { } version
                ? new JournalEndpoints.EncryptedBlobDto(version, habit.PillSlotsCipherIv!, habit.PillSlotsCipherText!)
                : null,
            habit.FrequencyType == FrequencyType.Weekly ? habit.PeriodWeeks ?? 1 : null,
            habit.ReminderDay,
            yesterday);
    }

    private static DayDto ToDayDto(HabitDay day) => new(day.Date, day.State, day.Completed, day.Count, day.Skipped, DaySlots.Indices(day.SlotMask));
}
