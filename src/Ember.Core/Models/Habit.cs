using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;

namespace Ember.Core.Models;

/// <summary>How often a habit is due; stored as its integer value, so new members are only ever appended.</summary>
public enum FrequencyType { Daily, Weekly, Weekdays, Monthly }

/// <summary>Build = a habit to build up (check-ins, streaks). LetGo = something to stop or do less (slips, days free); set at creation, never changed.</summary>
public enum HabitKind { Build, LetGo }

/// <summary>The picture Today shows for a build habit (<see cref="Habit.Picture"/>); stored as its integer value.</summary>
public enum HabitPicture { Bottle, Pills, Kindling, Shelf, Trail }

/// <summary>The canonical unit of a habit's portion (<see cref="Habit.PortionUnit"/>); stored as its integer value. On the wire each is its short unit.</summary>
public enum PortionUnit
{
    [JsonStringEnumMemberName("ml")]
    Milliliters,

    [JsonStringEnumMemberName("min")]
    Minutes,

    Pages,

    [JsonStringEnumMemberName("m")]
    Meters,
}

/// <summary>
/// One pill box slot (<see cref="Habit.PillSlots"/>): an empty <c>Name</c> keeps the slot's default label, an empty <c>Note</c> shows
/// none. <c>Time</c> is the slot's reminder time, null for none; it is left out of the JSON when null.
/// </summary>
public sealed record PillSlot(string Name, string Note,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] TimeOnly? Time = null);

/// <summary>
/// The server channels the bot dispatches by (<see cref="Discord"/>, <see cref="WebPush"/>) and the names of the deprecated
/// <c>reminderChannels</c> field (v1.14 derives them, <see cref="Services.ReminderDestinations.LegacyChannels"/>).
/// </summary>
[Flags]
public enum ReminderChannels
{
    None = 0,
    Discord = 1,
    WebPush = 2,

    /// <summary>Only a name of the deprecated <c>reminderChannels</c> field (v1.14 derives it when no server destination is a target); never dispatched.</summary>
    Mobile = 4,
}

public class Habit
{
    /// <summary>A new UUIDv7 (<see cref="Rules.Ids.New"/>) unless the creator chose one; rows from before UUID ids carry <see cref="Rules.Ids.LegacyId"/>.</summary>
    public Guid Id { get; set; } = Rules.Ids.New();
    public Guid UserId { get; set; }
    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// Whether the habit is built up or let go of. A <see cref="HabitKind.LetGo"/> habit is daily, once a day, has at most one reminder
    /// time, no routine and no <see cref="Logs"/>; it records <see cref="Slips"/> and <see cref="MadeItDays"/> instead.
    /// </summary>
    public HabitKind Kind { get; set; } = HabitKind.Build;

    /// <summary>
    /// Times of day to send the reminder, in the user's local time, sorted ascending without repeats; at most
    /// <see cref="TimesPerDay"/> of them. Empty means no reminder.
    /// </summary>
    public List<TimeOnly> ReminderTimes { get; set; } = [];

    /// <summary>The first of <see cref="ReminderTimes"/>, or null. Setting it replaces all of them with this one time, or clears them when null.</summary>
    [NotMapped]
    public TimeOnly? ReminderTime
    {
        get => ReminderTimes.Count > 0 ? ReminderTimes[0] : null;
        set => ReminderTimes = value is { } time ? [time] : [];
    }

    /// <summary>UTC instant of the next reminder (the next local time of any of the <see cref="ReminderTimes"/>, or a snooze). Null means nothing is due.</summary>
    public DateTime? NextReminderUtc { get; set; }

    /// <summary>
    /// UTC instant of the pending second reminder (<see cref="UserSettings.SecondReminderMinutes"/> after the regular reminder was sent,
    /// on the same local day). Null when none is pending; a snooze clears it.
    /// </summary>
    public DateTime? SecondReminderUtc { get; set; }

    /// <summary>
    /// Last local day of the pause. Days from <see cref="PausedFrom"/> through this day are paused: reminders are
    /// suppressed and the days are excluded from streak calculations.
    /// </summary>
    public DateOnly? PausedUntil { get; set; }

    /// <summary>First local day of the pause. Null with a <see cref="PausedUntil"/> means every day up to it is paused (pauses from before this field existed).</summary>
    public DateOnly? PausedFrom { get; set; }

    /// <summary>
    /// Daily = check in every day. Weekly = check in WeeklyTarget times per week, or once every <see cref="PeriodWeeks"/> weeks.
    /// Weekdays = check in on the <see cref="Days"/> only. Monthly = check in once per calendar month.
    /// </summary>
    public FrequencyType FrequencyType { get; set; } = FrequencyType.Daily;

    /// <summary>
    /// Target number of check-ins per week of a weekly habit that is due every week. Null for other habits, every-few-weeks ones
    /// (<see cref="PeriodWeeks"/>) included: they need one check-in per period.
    /// </summary>
    public int? WeeklyTarget { get; set; }

    /// <summary>
    /// How many weeks one period of a weekly habit spans, 2 to <see cref="Rules.Limits.PeriodWeeks"/>; null for every week and for
    /// any other frequency.
    /// </summary>
    public int? PeriodWeeks { get; set; }

    /// <summary>
    /// The Monday the periods of an every-few-weeks habit (<see cref="PeriodWeeks"/>) are counted from; set by the server whenever
    /// <see cref="PeriodWeeks"/> is set and null otherwise (<see cref="Rules.HabitRules.PeriodOf"/>).
    /// </summary>
    public DateOnly? PeriodAnchor { get; set; }

    /// <summary>
    /// The day a periodic habit's reminder is for (<see cref="Rules.HabitRules.IsReminderDay"/>): for a weekly habit the ISO weekday,
    /// 1 (Monday) to 7, for a monthly one the day of the month, 1 to 31. Null for none and for any other frequency.
    /// </summary>
    public int? ReminderDay { get; set; }

    /// <summary>The weekdays a <see cref="FrequencyType.Weekdays"/> habit is scheduled on. Null for daily and weekly habits.</summary>
    public ScheduleDays? Days { get; set; }

    /// <summary>Check-ins needed for a day to be done (always 1 for weekly and monthly habits).</summary>
    public int TimesPerDay { get; set; } = 1;

    /// <summary>
    /// Length of the habit's timer in minutes, 1 to <see cref="Rules.Limits.TimerMinutes"/>; null without one, always for a
    /// <see cref="HabitKind.LetGo"/> habit. The running timer lives on the device only.
    /// </summary>
    public int? TimerMinutes { get; set; }

    /// <summary>The picture Today shows; null for a plain habit, always for a <see cref="HabitKind.LetGo"/> habit (<see cref="Rules.PictureRules"/>).</summary>
    public HabitPicture? Picture { get; set; }

    /// <summary>What one check-in means in <see cref="PortionUnit"/>; set together with it, null when the picture takes no portion.</summary>
    public int? PortionAmount { get; set; }

    /// <summary>The canonical unit of <see cref="PortionAmount"/>; set together with it.</summary>
    public PortionUnit? PortionUnit { get; set; }

    /// <summary>Whether the picture offer for this habit was answered (either way); once true it is never offered again.</summary>
    public bool PictureOfferAnswered { get; set; }

    /// <summary>
    /// Whether a check-in that finishes this habit's day offers a short note; only while the account's
    /// <see cref="UserSettings.OfferHabitNote"/> is on too. The bot never reads it.
    /// </summary>
    public bool OfferNote { get; set; } = true;

    /// <summary>
    /// The pill box slots' names, notes and times, entry i for slot i. Empty unless <see cref="Picture"/> is
    /// <see cref="HabitPicture.Pills"/>; stored as <see cref="Rules.PictureRules.NormalizePillSlots"/> leaves them, in one <c>jsonb</c>
    /// column. For a pills habit the slot times are the reminder schedule and <see cref="ReminderTimes"/> is derived from them
    /// (<see cref="Rules.PictureRules.ApplyPillSlots"/>); where the two disagree (rows from before slot times, or edited by older code),
    /// <see cref="ReminderTimes"/> wins (<see cref="Rules.PictureRules.PillSlotsOf"/>).
    /// </summary>
    public List<PillSlot> PillSlots { get; set; } = [];

    /// <summary>
    /// Encryption format version of the pill slots' names and notes while the user has Private mode on; null while they are plaintext
    /// in <see cref="PillSlots"/>. A habit holds slot text in one form only: with a ciphertext its slots' names and notes are empty
    /// and only their times are plain. The sealed payload is <c>{v:1, slots:[{name, note}]}</c>, entry i for slot i; it may hold more
    /// entries than <see cref="PillSlots"/> (trailing empty slots are dropped there), which the client ignores.
    /// </summary>
    public int? PillSlotsCipherVersion { get; set; }

    /// <summary>AES-GCM IV (base64) of the sealed slot text.</summary>
    public string? PillSlotsCipherIv { get; set; }

    /// <summary>AES-GCM ciphertext (base64) of the sealed slot text.</summary>
    public string? PillSlotsCipherText { get; set; }

    /// <summary>The routine this habit belongs to, if any.</summary>
    public Guid? RoutineId { get; set; }

    /// <summary>Order of this habit inside its routine.</summary>
    public int RoutinePosition { get; set; }

    /// <summary>Reminder destination ids (<see cref="Services.ReminderDestinations"/>) this habit does not remind on; empty means everywhere.</summary>
    public List<string> ReminderExclusions { get; set; } = [];

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>
    /// The first local day the user counts the habit from, when they chose one other than the day they made it; null means the creation
    /// day. Never after the habit's first entry or before <see cref="Rules.Limits.EarliestDate"/>, and null for let-go habits. Read it
    /// only through <see cref="Rules.HabitRules.StartDate"/>.
    /// </summary>
    public DateOnly? StartedOn { get; set; }

    public User User { get; set; } = null!;
    public Routine? Routine { get; set; }
    public ICollection<HabitLog> Logs { get; set; } = new List<HabitLog>();
    public ICollection<HabitSlip> Slips { get; set; } = new List<HabitSlip>();
    public ICollection<MadeItDay> MadeItDays { get; set; } = new List<MadeItDay>();
    public ICollection<HabitNote> Notes { get; set; } = new List<HabitNote>();
}
