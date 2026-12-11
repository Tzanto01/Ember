using Ember.Core.Models;

namespace Ember.Core.Rules;

/// <summary>
/// A habit as a create or an import sends it, each field as sent (null when missing). <c>ReminderTimes</c>, when sent, replaces
/// <c>ReminderTime</c>. A pill slot's missing name or note is sent as empty, a missing time as null. <c>Id</c> is the id the creator
/// chose, if any. <c>PeriodWeeks</c> 1 means every week.
/// </summary>
public sealed record HabitDraft(
    string? Name, string? ReminderTime, string? Frequency, int? WeeklyTarget, string?[]? Days, int? TimesPerDay, string?[]? ReminderTimes,
    string? Kind, int? TimerMinutes, string? Picture, int? PortionAmount, string? PortionUnit, PillSlot?[]? PillSlots = null, Guid? Id = null,
    int? PeriodWeeks = null, int? ReminderDay = null);

/// <summary>
/// A change to a habit as a PATCH sends it, each field as sent (null keeps it); the clear flags remove the reminder, the timer, the
/// picture or the reminder day. A pill slot's missing name or note is sent as empty, a missing time as null; <c>PillSlotTimesSent</c>
/// says whether some sent slot carried a time, even a null one (<see cref="PillSlotChange.TimesSent"/>). <c>PeriodWeeks</c> 1 means
/// every week.
/// </summary>
public sealed record HabitChange(
    string? Name, string? ReminderTime, bool ClearReminder, string? Frequency, int? WeeklyTarget, string?[]? Days, int? TimesPerDay,
    string?[]? ReminderTimes, string? Kind, int? TimerMinutes, bool ClearTimer, string? Picture, int? PortionAmount, string? PortionUnit,
    bool ClearPicture, PillSlot?[]? PillSlots = null, bool PillSlotTimesSent = false, int? PeriodWeeks = null, int? ReminderDay = null,
    bool ClearReminderDay = false);

/// <summary>
/// A <see cref="HabitChange"/> in Core types; null keeps the current value. <c>Frequency</c> is the sent one; <c>Days</c>,
/// <c>TimesPerDay</c>, <c>PeriodWeeks</c> (null for every week) and <c>ReminderDay</c> are those of the schedule the change leads to.
/// <c>NextPicture</c> is the picture the change leads to and <c>PillSlots</c> the sent slots normalized
/// (<see cref="PictureRules.NormalizePillSlots"/>).
/// </summary>
public sealed record HabitChangeValues(
    string? Name, TimeOnly? ReminderTime, FrequencyType? Frequency, ScheduleDays? Days, int TimesPerDay, List<TimeOnly>? ReminderTimes,
    HabitPicture? Picture, PortionUnit? PortionUnit, HabitPicture? NextPicture, List<PillSlot>? PillSlots, int? PeriodWeeks, int? ReminderDay);

/// <summary>
/// The habit rules every write path checks: the API's create and PATCH and the import parse and check what they were sent here, and
/// <see cref="Services.HabitService"/> checks what it is about to store. Errors are keyed by the API's field names (camelCase) in the
/// order found, each with the API's message; an empty result means the write may happen.
/// </summary>
public static class HabitValidation
{
    private const string FrequencyMessage = "Must be daily, weekly, weekdays or monthly.";

    /// <summary>
    /// Parses and checks a new habit. The definition comes back either way: a field that fails falls back to its default (build,
    /// daily, no days, reminder times or picture) so an import can still check what refers to the habit; only store it without errors.
    /// </summary>
    public static (HabitDefinition Definition, Dictionary<string, string[]> Errors) ValidateNew(HabitDraft draft)
    {
        var errors = new Dictionary<string, string[]>();
        var name = ValidName(draft.Name, errors);
        var reminder = draft.ReminderTimes is null ? ParseReminder(draft.ReminderTime, errors) : null;
        var frequency = Parse<FrequencyType>(draft.Frequency);
        if (frequency is null) errors["frequency"] = [FrequencyMessage];
        var periodWeeks = ValidatePeriodWeeks(draft.PeriodWeeks, frequency, errors);
        ValidateWeeklyTarget(draft.WeeklyTarget, frequency, periodWeeks, errors);
        ValidateReminderDay(draft.ReminderDay, frequency, errors);
        var days = ValidateDays(draft.Days, frequency, null, errors);
        var timesPerDay = ValidateTimesPerDay(draft.TimesPerDay ?? 1, frequency, errors);
        var reminderTimes = ParseReminderTimes(draft.ReminderTimes, timesPerDay, frequency, errors);
        var kind = draft.Kind is null ? HabitKind.Build : Parse<HabitKind>(draft.Kind);
        if (kind is null) errors["kind"] = ["Must be build or letGo."];
        else if (kind == HabitKind.LetGo)
            ValidateLetGo(frequency, draft.TimesPerDay, draft.WeeklyTarget, draft.Days is not null, draft.ReminderTimes?.Length, errors);
        ValidateTimer(draft.TimerMinutes, kind, errors);
        var (picture, portionUnit) = ValidatePicture(draft.Picture, draft.PortionAmount, draft.PortionUnit, false, kind, default, errors);
        var definition = new HabitDefinition(name ?? "", kind ?? HabitKind.Build, frequency ?? FrequencyType.Daily, draft.WeeklyTarget, days,
            timesPerDay, reminder, reminderTimes, draft.TimerMinutes, picture, draft.PortionAmount, portionUnit,
            draft.PillSlots is null ? null : PictureRules.NormalizePillSlots(draft.PillSlots), draft.Id, periodWeeks, draft.ReminderDay);
        AddPillSlotError(definition.PillSlotWrite, errors);
        return (definition, errors);
    }

    /// <summary>
    /// Parses and checks a change to <paramref name="current"/>. The kind can't change; a schedule field is checked against the
    /// schedule the change leads to. A weekly habit stays every few weeks and a periodic habit keeps its reminder day while the change
    /// keeps its frequency; removing the reminder removes the reminder day too. Only apply the values without errors.
    /// </summary>
    public static (HabitChangeValues Values, Dictionary<string, string[]> Errors) ValidateChange(HabitChange change, Habit current)
    {
        var errors = new Dictionary<string, string[]>();
        var name = change.Name is null ? null : ValidName(change.Name, errors);
        var reminder = change.ReminderTimes is null ? ParseReminder(change.ReminderTime, errors) : null;
        if (change.ReminderTime is not null && change.ClearReminder) errors["reminderTime"] = ["Can't be combined with clearReminder."];
        if (change.ReminderTimes is not null && change.ClearReminder) errors["reminderTimes"] = ["Can't be combined with clearReminder."];
        var frequency = Parse<FrequencyType>(change.Frequency);
        if (change.Frequency is not null && frequency is null) errors["frequency"] = [FrequencyMessage];
        var schedule = change.Frequency is null ? current.FrequencyType : frequency;
        var periodWeeks = change.PeriodWeeks is not null ? ValidatePeriodWeeks(change.PeriodWeeks, schedule, errors)
            : schedule == FrequencyType.Weekly && current.FrequencyType == FrequencyType.Weekly ? current.PeriodWeeks
            : null;
        ValidateWeeklyTarget(change.WeeklyTarget, frequency ?? current.FrequencyType, periodWeeks, errors);
        if (change.ReminderDay is not null && change.ClearReminderDay) errors["reminderDay"] = ["Can't be combined with clearReminderDay."];
        else if (change.ReminderDay is not null && change.ClearReminder) errors["reminderDay"] = ["Can't be combined with clearReminder."];
        else ValidateReminderDay(change.ReminderDay, schedule, errors);
        var reminderDay = change.ClearReminderDay || change.ClearReminder ? null
            : change.ReminderDay ?? (schedule == current.FrequencyType ? current.ReminderDay : null);
        var days = ValidateDays(change.Days, schedule, current.Days, errors);
        var timesPerDay = ValidateTimesPerDay(
            change.TimesPerDay ?? (HabitRules.IsPeriodic(schedule) ? 1 : current.TimesPerDay), schedule, errors);
        var reminderTimes = ParseReminderTimes(change.ReminderTimes, timesPerDay, schedule, errors);
        if (change.Kind is not null && Parse<HabitKind>(change.Kind) != current.Kind) errors["kind"] = ["Can't be changed."];
        if (current.Kind == HabitKind.LetGo)
            ValidateLetGo(frequency, change.TimesPerDay, change.WeeklyTarget, change.Days is not null, change.ReminderTimes?.Length, errors);
        ValidateTimer(change.TimerMinutes, current.Kind, errors);
        if (change.TimerMinutes is not null && change.ClearTimer) errors["timerMinutes"] = ["Can't be combined with clearTimer."];
        var (picture, portionUnit) = ValidatePicture(change.Picture, change.PortionAmount, change.PortionUnit, change.ClearPicture,
            current.Kind, HabitPictureState.Of(current), errors);
        var nextPicture = PictureRules.Apply(HabitPictureState.Of(current), picture, change.PortionAmount, portionUnit, change.ClearPicture)
            .Picture;
        var pillSlots = change.PillSlots is null ? null : PictureRules.NormalizePillSlots(change.PillSlots);
        AddPillSlotError(PictureRules.ApplyPillSlots(current.PillSlots, current.ReminderTimes, nextPicture,
            HabitRules.IsPeriodic(schedule) ? 1 : timesPerDay,
            new(pillSlots, change.PillSlotTimesSent, reminderTimes ?? (reminder is { } time ? [time] : null), change.ClearReminder)), errors);
        return (new HabitChangeValues(name, reminder, frequency, days, timesPerDay, reminderTimes, picture, portionUnit, nextPicture, pillSlots,
            periodWeeks, reminderDay), errors);
    }

    /// <summary>
    /// The rules the habit <paramref name="definition"/> makes (<see cref="HabitDefinition.ToHabit"/>) breaks. Schedule fields its
    /// frequency doesn't use are dropped, not refused, except on a let-go habit.
    /// </summary>
    public static Dictionary<string, string[]> Check(HabitDefinition definition)
    {
        var habit = definition.ToHabit();
        var errors = CheckSchedule(definition.Kind, habit.FrequencyType, habit.WeeklyTarget, habit.Days, habit.TimesPerDay, habit.PeriodWeeks,
            habit.ReminderDay);
        ValidName(definition.Name, errors);
        if (definition.Kind == HabitKind.LetGo)
            ValidateLetGo(definition.Frequency, definition.TimesPerDay, definition.WeeklyTarget, definition.Days is not null,
                definition.ReminderTimes?.Distinct().Count(), errors);
        ValidateTimer(definition.TimerMinutes, definition.Kind, errors);
        AddPictureError(definition.Kind, definition.PictureState, errors);
        AddPillSlotError(definition.PillSlotWrite, errors);
        return errors;
    }

    /// <summary>
    /// The rules a new schedule breaks for a habit of <paramref name="kind"/>: the weekly target of a weekly habit due every week (a
    /// stored one is dropped for other weekly habits), the <paramref name="periodWeeks"/> of a weekly habit (1 is every week), the
    /// <paramref name="reminderDay"/> of a periodic habit, the days of a weekdays habit, the times per day (always 1 for periodic
    /// habits), and a let-go habit stays daily and once a day.
    /// </summary>
    public static Dictionary<string, string[]> CheckSchedule(HabitKind kind, FrequencyType frequency, int? weeklyTarget, ScheduleDays? days,
        int timesPerDay, int? periodWeeks = null, int? reminderDay = null)
    {
        var errors = new Dictionary<string, string[]>();
        var weeks = ValidatePeriodWeeks(periodWeeks, frequency, errors);
        if (frequency == FrequencyType.Weekly && weeks is null) ValidateWeeklyTarget(weeklyTarget, frequency, null, errors);
        ValidateReminderDay(reminderDay, frequency, errors);
        if (frequency == FrequencyType.Weekdays) ValidateDays(days is { } set ? ScheduleDayNames.ToNames(set) : null, frequency, null, errors);
        ValidateTimesPerDay(HabitRules.IsPeriodic(frequency) ? 1 : timesPerDay, frequency, errors);
        if (kind == HabitKind.LetGo) ValidateLetGo(frequency, timesPerDay, null, false, null, errors);
        return errors;
    }

    /// <summary>
    /// The rules an edit's result breaks for a habit of <paramref name="kind"/>: a <paramref name="newName"/> when given, at most one of
    /// <paramref name="reminderTimes"/> and no timer for a let-go habit, the <paramref name="timerMinutes"/> range, the picture rules
    /// and the rule the pill slot write breaks (<paramref name="pillSlots"/>).
    /// </summary>
    public static Dictionary<string, string[]> CheckEdit(HabitKind kind, string? newName, int reminderTimes, int? timerMinutes,
        HabitPictureState picture, PillSlotWrite pillSlots)
    {
        var errors = new Dictionary<string, string[]>();
        if (newName is not null) ValidName(newName, errors);
        if (kind == HabitKind.LetGo) ValidateLetGo(null, null, null, false, reminderTimes, errors);
        ValidateTimer(timerMinutes, kind, errors);
        AddPictureError(kind, picture, errors);
        AddPillSlotError(pillSlots, errors);
        return errors;
    }

    /// <summary>
    /// Adds an error on <paramref name="field"/> when the day a habit of <paramref name="kind"/> is said to start on breaks a rule: only
    /// build habits have one, and it lies between <see cref="Limits.EarliestDate"/> and the user's local <paramref name="today"/>.
    /// </summary>
    public static void ValidateStartDate(DateOnly? date, HabitKind kind, DateOnly today, Dictionary<string, string[]> errors, string field = "startDate")
    {
        if (date is not { } day) return;
        if (kind == HabitKind.LetGo) errors[field] = ["Only for build habits."];
        else if (day > today) errors[field] = ["Can't be after today."];
        else if (day < Limits.EarliestDate) errors[field] = [$"Can't be before {Limits.EarliestDate:yyyy-MM-dd}."];
    }

    /// <summary>The trimmed <paramref name="name"/> of a habit (or, with its <paramref name="maxLength"/>, a routine), or null with an error on <c>name</c>.</summary>
    public static string? ValidName(string? name, Dictionary<string, string[]> errors, int maxLength = Limits.HabitNameLength)
    {
        var trimmed = name?.Trim();
        if (trimmed is { Length: >= 1 } && trimmed.Length <= maxLength) return trimmed;
        errors["name"] = [$"Must be 1 to {maxLength} characters."];
        return null;
    }

    /// <summary>The time of a <c>reminderTime</c> as <c>HH:mm</c>, or null when missing or malformed (with an error).</summary>
    public static TimeOnly? ParseReminder(string? value, Dictionary<string, string[]> errors)
    {
        if (value is null) return null;
        if (WireFormat.TryParseTime(value, out var time)) return time;
        errors["reminderTime"] = ["Must be a time as HH:mm."];
        return null;
    }

    private static T? Parse<T>(string? name) where T : struct, Enum => WireFormat.TryParse<T>(name, out var value) ? value : null;

    /// <summary>
    /// The reminder times in <paramref name="values"/> sorted ascending, or null when <paramref name="values"/> is null or invalid:
    /// each must be HH:mm, without repeats, and at most <paramref name="timesPerDay"/> of them (one for a periodic habit). Empty clears
    /// the reminder.
    /// </summary>
    private static List<TimeOnly>? ParseReminderTimes(string?[]? values, int timesPerDay, FrequencyType? frequency,
        Dictionary<string, string[]> errors)
    {
        if (values is null) return null;
        var times = new List<TimeOnly>();
        foreach (var value in values)
        {
            if (!WireFormat.TryParseTime(value, out var time))
            {
                errors["reminderTimes"] = ["Each must be a time as HH:mm."];
                return null;
            }
            times.Add(time);
        }

        var max = HabitRules.IsPeriodic(frequency) ? 1 : Math.Min(timesPerDay, Limits.TimesPerDay);
        if (times.Distinct().Count() != times.Count) errors["reminderTimes"] = ["Each time can appear only once."];
        else if (times.Count > max) errors["reminderTimes"] = [$"At most {max}, the habit's timesPerDay."];
        else return times.Order().ToList();
        return null;
    }

    /// <summary>
    /// The let-go constraints: daily, <paramref name="timesPerDay"/> 1 when given, no <paramref name="weeklyTarget"/> or days, at most
    /// one of <paramref name="reminderTimes"/>. Each violation replaces the field's error.
    /// </summary>
    private static void ValidateLetGo(FrequencyType? frequency, int? timesPerDay, int? weeklyTarget, bool hasDays, int? reminderTimes,
        Dictionary<string, string[]> errors)
    {
        if (frequency is not null and not FrequencyType.Daily) errors["frequency"] = ["Let-go habits are daily."];
        if (timesPerDay is not null and not 1) errors["timesPerDay"] = ["Always 1 for let-go habits."];
        if (weeklyTarget is not null) errors["weeklyTarget"] = ["Not for let-go habits."];
        if (hasDays) errors["days"] = ["Not for let-go habits."];
        if (reminderTimes > 1) errors["reminderTimes"] = ["At most one for let-go habits."];
    }

    /// <summary>
    /// The days for <paramref name="frequency"/>: the parsed <paramref name="values"/> (1–6 distinct names, weekdays habits only),
    /// else <paramref name="current"/> for a weekdays habit. Null for daily and weekly habits.
    /// </summary>
    private static ScheduleDays? ValidateDays(IReadOnlyList<string?>? values, FrequencyType? frequency, ScheduleDays? current,
        Dictionary<string, string[]> errors)
    {
        if (frequency is null) return null;
        if (values is null)
        {
            if (frequency != FrequencyType.Weekdays) return null;
            if (current is not null and not ScheduleDays.None) return current;
            errors["days"] = ["Required for weekdays habits."];
            return null;
        }

        if (frequency != FrequencyType.Weekdays) errors["days"] = ["Only for weekdays habits."];
        else if (!ScheduleDayNames.TryParse(values, out var days)) errors["days"] = ["Each must be one of mon, tue, wed, thu, fri, sat, sun, without repeats."];
        else if (values.Count == 7) errors["days"] = ["All seven days: use daily instead."];
        else if (values.Count == 0) errors["days"] = ["Pick 1 to 6 days."];
        else return days;
        return null;
    }

    private static int ValidateTimesPerDay(int timesPerDay, FrequencyType? frequency, Dictionary<string, string[]> errors)
    {
        if (HabitRules.IsPeriodic(frequency) && timesPerDay != 1) errors["timesPerDay"] = ["Always 1 for weekly and monthly habits."];
        else if (timesPerDay is < 1 or > Limits.TimesPerDay) errors["timesPerDay"] = [$"Must be between 1 and {Limits.TimesPerDay}."];
        return timesPerDay;
    }

    private static void ValidateTimer(int? timerMinutes, HabitKind? kind, Dictionary<string, string[]> errors)
    {
        if (timerMinutes is null) return;
        if (kind == HabitKind.LetGo) errors["timerMinutes"] = ["Never set for let-go habits."];
        else if (timerMinutes is < 1 or > Limits.TimerMinutes) errors["timerMinutes"] = [$"Must be between 1 and {Limits.TimerMinutes}."];
    }

    /// <summary>
    /// Checks a write of the picture fields against a habit of <paramref name="kind"/> whose picture is <paramref name="current"/>
    /// (all null for a new one), adding at most one error on <c>picture</c>, <c>portionAmount</c> or <c>portionUnit</c>: an unknown
    /// picture or unit name, <paramref name="clear"/> with a picture or portion, then the first rule <see cref="PictureRules.Validate"/>
    /// finds in the state <see cref="PictureRules.Apply"/> leads to. Returns the parsed picture and unit; the rules are skipped while
    /// <paramref name="kind"/> is unknown.
    /// </summary>
    private static (HabitPicture? Picture, PortionUnit? Unit) ValidatePicture(string? picture, int? portionAmount, string? portionUnit,
        bool clear, HabitKind? kind, HabitPictureState current, Dictionary<string, string[]> errors)
    {
        var parsedPicture = Parse<HabitPicture>(picture);
        var parsedUnit = Parse<PortionUnit>(portionUnit);
        if (picture is not null && parsedPicture is null) errors["picture"] = [PictureRules.PictureMessage];
        else if (portionUnit is not null && parsedUnit is null) errors["portionUnit"] = [PictureRules.UnitMessage];
        else if (clear && (picture is not null || portionAmount is not null || portionUnit is not null))
            errors["picture"] = ["Can't be combined with clearPicture."];
        else if (kind is { } habitKind)
            AddPictureError(habitKind, PictureRules.Apply(current, parsedPicture, portionAmount, parsedUnit, clear), errors);
        return (parsedPicture, parsedUnit);
    }

    private static void AddPictureError(HabitKind kind, HabitPictureState state, Dictionary<string, string[]> errors)
    {
        if (PictureRules.Validate(kind, state) is { } error) errors[error.Field] = [error.Message];
    }

    /// <summary>
    /// Adds the rule a pill slot write (<see cref="PictureRules.ApplyPillSlots"/>) breaks, unless its field or the count it was
    /// checked against already has an error.
    /// </summary>
    private static void AddPillSlotError(PillSlotWrite write, Dictionary<string, string[]> errors)
    {
        if (write.Error is { } error && !errors.ContainsKey("timesPerDay")) errors.TryAdd(error.Field, [error.Message]);
    }

    /// <summary>A sent weekly target: for weekly habits due every week only (<paramref name="periodWeeks"/> null), 1 to <see cref="Limits.WeeklyTarget"/>.</summary>
    private static void ValidateWeeklyTarget(int? weeklyTarget, FrequencyType? frequency, int? periodWeeks, Dictionary<string, string[]> errors)
    {
        if (weeklyTarget is null) return;
        if (frequency != FrequencyType.Weekly) errors["weeklyTarget"] = ["Only for weekly habits."];
        else if (periodWeeks is not null) errors["weeklyTarget"] = ["Only for weekly habits due every week."];
        else if (weeklyTarget is < 1 or > Limits.WeeklyTarget) errors["weeklyTarget"] = [$"Must be between 1 and {Limits.WeeklyTarget}."];
    }

    /// <summary>
    /// The weeks per period of a weekly habit, 1 to <see cref="Limits.PeriodWeeks"/>, as stored: null for every week (1, or none sent)
    /// and after an error.
    /// </summary>
    private static int? ValidatePeriodWeeks(int? periodWeeks, FrequencyType? frequency, Dictionary<string, string[]> errors)
    {
        if (periodWeeks is null) return null;
        if (frequency != FrequencyType.Weekly) errors["periodWeeks"] = ["Only for weekly habits."];
        else if (periodWeeks is < 1 or > Limits.PeriodWeeks) errors["periodWeeks"] = [$"Must be between 1 and {Limits.PeriodWeeks}."];
        else return periodWeeks >= 2 ? periodWeeks : null;
        return null;
    }

    /// <summary>A reminder day: for weekly habits the ISO weekday 1 (Monday) to 7, for monthly ones the day of the month 1 to 31.</summary>
    private static void ValidateReminderDay(int? reminderDay, FrequencyType? frequency, Dictionary<string, string[]> errors)
    {
        if (reminderDay is null) return;
        var max = frequency switch { FrequencyType.Weekly => 7, FrequencyType.Monthly => 31, _ => 0 };
        if (max == 0) errors["reminderDay"] = ["Only for weekly and monthly habits."];
        else if (reminderDay < 1 || reminderDay > max) errors["reminderDay"] = [$"Must be between 1 and {max}."];
    }
}
