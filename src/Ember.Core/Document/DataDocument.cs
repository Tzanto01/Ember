using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;
using Ember.Core.Models;
using Ember.Core.Rules;

namespace Ember.Core.Document;

/// <summary>
/// A user's data document, format version 3: the export (GDPR Art. 15/20) and, from step 4 on, the import and merge format.
/// Keys and enums are camelCase (<see cref="WireFormat"/>), dates ISO 8601, timestamps UTC, times of day <c>HH:mm</c> and ids lowercase
/// dashed UUIDs. A section is null when the export it belongs to leaves it out (the Discord export) or, for <see cref="JournalKey"/> and
/// <see cref="Helps"/>, when there is none. <see cref="Account"/> is a report only: applying a document never reads it.
/// The registry (<see cref="Privacy.DataLifecycle"/>) names the section of every exported entity.
/// </summary>
public sealed record DataDocument(
    UserSettings Settings, List<HabitRecord> Habits, List<RoutineRecord> Routines, List<LogRecord> Logs, List<SlipRecord> Slips,
    List<MadeItDayRecord> MadeItDays, List<HabitNoteRecord>? HabitNotes, List<DayMarkRecord> DayMarks, List<DayNoteRecord>? DayNotes,
    List<MoodRecord>? Moods, JournalKeyRecord? JournalKey, HelpsRecord? Helps, AccountRecord Account)
{
    /// <summary>The version written to <see cref="FormatVersion"/>.</summary>
    public const int CurrentFormatVersion = 3;

    /// <summary>
    /// The document's JSON options: camelCase keys and enums, <c>HH:mm</c> times, indented, and text unescaped where JSON allows it, so
    /// the file reads as written (it is a download, never embedded in HTML).
    /// </summary>
    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { WireFormat.EnumConverter, new WireFormat.TimeConverter() },
        TypeInfoResolver = new DefaultJsonTypeInfoResolver(),
    };

    /// <summary>The format version (<see cref="CurrentFormatVersion"/>), written first.</summary>
    [JsonPropertyOrder(-1)]
    public int FormatVersion { get; init; } = CurrentFormatVersion;

    /// <summary>The document as JSON (<see cref="JsonOptions"/>).</summary>
    public string ToJson() => JsonSerializer.Serialize(this, JsonOptions);
}

/// <summary>
/// One habit. <c>Days</c> lists the weekdays (<c>mon</c> … <c>sun</c>, Monday first) of a <c>weekdays</c> habit, null otherwise.
/// <c>RoutinePosition</c> is the habit's order inside its routine, null without one. <c>PillSlots</c> is
/// empty unless the picture is pills. <c>ReminderExclusions</c> lists the reminder destination ids the habit does not remind on.
/// <c>OfferNote</c> may be missing (files from before v1.41), which reads as true. <c>PillSlotText</c> is the sealed names and notes of
/// the pill slots while Private mode holds them (their names and notes in <c>PillSlots</c> are then empty), null otherwise and in files
/// from before v1.43. <c>PeriodWeeks</c> and <c>PeriodAnchor</c> (weekly habits due every few weeks) and <c>ReminderDay</c> (weekly and
/// monthly habits) are written only when set, so files without such habits read as before v1.44. <c>StartedOn</c> (the day a build
/// habit counts from, when the user chose one other than its creation day) is written only when set, so files without one read as before v1.45.
/// </summary>
public sealed record HabitRecord(
    Guid Id, string Name, HabitKind Kind, FrequencyType Frequency, int? WeeklyTarget, List<string>? Days, int TimesPerDay,
    List<TimeOnly> ReminderTimes, int? TimerMinutes, HabitPicture? Picture, int? PortionAmount, PortionUnit? PortionUnit,
    bool PictureOfferAnswered, List<PillSlot> PillSlots, Guid? RoutineId, int? RoutinePosition, List<string> ReminderExclusions,
    DateOnly? PausedFrom, DateOnly? PausedUntil, DateTime CreatedAt, DateTime? NextReminderUtc, bool OfferNote = true,
    EncryptedValue? PillSlotText = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PeriodWeeks = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateOnly? PeriodAnchor = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? ReminderDay = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateOnly? StartedOn = null);

/// <summary>One routine, in the account's routine order; its members are the habits with its id as <c>RoutineId</c>.</summary>
public sealed record RoutineRecord(
    Guid Id, string Name, TimeOnly? ReminderTime, List<string> ReminderExclusions, DateTime CreatedAt, DateTime? NextReminderUtc);

/// <summary>
/// One habit's check-ins on one local day. <c>Completed</c> is the stored done flag, <c>Skipped</c> marks a day written by a skip and
/// <c>GuildId</c> is a string because Discord snowflakes exceed JSON's safe integer range.
/// <c>Slots</c> lists the slots the check-ins ticked (0-based, ascending, as many as <c>Count</c>); files from before v1.42 miss it, which reads as
/// the first <c>Count</c> slots.
/// </summary>
public sealed record LogRecord(Guid HabitId, DateOnly Date, int Count, bool Completed, bool Skipped, string? GuildId, List<int>? Slots = null);

/// <summary>The slips of a let-go habit on one local day: how many and the reason ids picked (may be empty).</summary>
public sealed record SlipRecord(Guid HabitId, DateOnly Date, int Count, List<string> Reasons);

/// <summary>A let-go habit's "made it today" mark on one local day.</summary>
public sealed record MadeItDayRecord(Guid HabitId, DateOnly Date);

/// <summary>A client-side AES-GCM ciphertext as stored: format version <c>V</c>, base64 <c>Iv</c> and <c>Ct</c>.</summary>
public sealed record EncryptedValue(int V, string Iv, string Ct);

/// <summary>The note on one habit for one local day: plaintext <c>Text</c>, or <c>Encrypted</c> with <c>Text</c> null.</summary>
public sealed record HabitNoteRecord(Guid HabitId, DateOnly Date, string? Text, EncryptedValue? Encrypted);

/// <summary>One mark on a local day, such as a low day.</summary>
public sealed record DayMarkRecord(DateOnly Date, DayMarkKind Kind);

/// <summary>The journal entry of one local day: plaintext <c>Text</c> and <c>Mood</c>, or <c>Encrypted</c> with both null.</summary>
public sealed record DayNoteRecord(DateOnly Date, string? Text, string? Mood, EncryptedValue? Encrypted);

/// <summary>One own mood: plaintext <c>Label</c> and <c>Emoji</c>, or <c>Encrypted</c> with both null.</summary>
public sealed record MoodRecord(Guid Id, string? Label, string? Emoji, bool Archived, EncryptedValue? Encrypted, DateTime CreatedAt);

/// <summary>The journal key wrapped by the passphrase-derived key (base64).</summary>
public sealed record PassphraseWrap(string Salt, int Iterations, string Iv, string Wrapped);

/// <summary>The journal key wrapped by the recovery-code-derived key (base64).</summary>
public sealed record RecoveryWrap(string Salt, string Iv, string Wrapped);

/// <summary>The wrapped Private mode key as stored; the server never has the unwrapped key. <c>Passphrase</c> is null without one.</summary>
public sealed record JournalKeyRecord(int Version, bool TurningOff, PassphraseWrap? Passphrase, RecoveryWrap Recovery);

/// <summary>
/// The "What helps me" list as stored, in one form: <c>Encrypted</c>, the client's envelope (JSON text of <c>{ v, iv, ct }</c>), or
/// plaintext <c>Items</c> with <c>Encrypted</c> null. <c>Items</c> is written only when set, so a file with a sealed list reads as
/// before v1.46.
/// </summary>
public sealed record HelpsRecord(string? Encrypted,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<HelpItem>? Items = null);

/// <summary>
/// The account's state, for the user to read (GDPR Art. 15, decision D7); applying a document never reads it. <c>Email</c> is null for
/// accounts created through Discord, <c>DiscordId</c> (a string) when no Discord account is linked and <c>CreatedAt</c> when unknown.
/// <c>TwoFactorEnabled</c> only says whether two-step sign-in is on; its keys and recovery codes are never exported.
/// <c>DiscordReminders</c> is the answer to whether reminders go to Discord (null: never answered) and <c>DiscordRemindersAskedAt</c>
/// when Ember asked or the answer was first given.
/// In the Discord export the email, Discord ID, creation time and the lists are null.
/// </summary>
public sealed record AccountRecord(
    string? Email, string? DiscordId, DateTime? CreatedAt, bool TwoFactorEnabled,
    DateTime? HealthDataConsentAt, string? ConsentPolicyVersion, DateOnly? ConsentPromptedOn, DateTime? ConsentWithdrawnAt,
    int DmFailureCount, DateTime? DmRemindersPausedAt, DateTime? DmPauseNoticeSentAt, bool? DiscordReminders, DateTime? DiscordRemindersAskedAt,
    bool FiresideEnabled, string? FiresideName, bool FiresideNotify,
    List<PushSubscriptionRecord>? PushSubscriptions, List<PhoneRecord>? Phones, List<SessionRecord>? Sessions, List<FeedbackRecord>? Feedback);

/// <summary>One browser push subscription: its endpoint, browser label, whether reminders go to it and when it was last saved. Keys never.</summary>
public sealed record PushSubscriptionRecord(string Endpoint, string? Label, bool Enabled, DateTime CreatedAt);

/// <summary>One registered phone: its label, whether reminders go to it and when it was last registered.</summary>
public sealed record PhoneRecord(string Label, bool Enabled, DateTime CreatedAt);

/// <summary>
/// One sign-in session: when it was created, expires and was last used, the client's platform and app version and whether a widget key
/// is set. The session id (a credential) and the widget key hash never.
/// </summary>
public sealed record SessionRecord(DateTime CreatedAt, DateTime ExpiresAt, DateTime? LastSeenAt, string? Platform, string? AppVersion, bool WidgetKeySet);

/// <summary>One feedback report linked to the account, without its pictures. <c>AppVersion</c> is the version the client reported.</summary>
public sealed record FeedbackRecord(int Id, string Platform, string? AppVersion, string Title, string Text, DateTime CreatedAt);
