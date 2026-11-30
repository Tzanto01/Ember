using System.Globalization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using Ember.Core.Models;
using Ember.Core.Rules;

namespace Ember.Core.Services;

/// <summary>
/// Builds a user's complete data export (GDPR Art. 15/20): settings, every habit (including habits
/// without logs), every log, every slip, every made-it day, every day mark, every push subscription endpoint, every registered phone, every routine, journal entry, habit note
/// and own mood, the wrapped private-journal key, the encrypted "What helps me" list and, in the web export, the linked feedback reports and
/// the sign-in sessions (decision D7, passed in as <see cref="FeedbackAndSessions"/>). Expects <see cref="User.Habits"/>, each habit's logs, slips, made-it
/// days and (for the full export) notes, <see cref="User.DayMarks"/>,
/// <see cref="User.Routines"/>, <see cref="User.DayNotes"/>, <see cref="User.Moods"/>, <see cref="User.JournalKey"/> and <see cref="User.Helps"/> to be loaded.
/// The JSON document is also the import format.
/// </summary>
public static class ExportBuilder
{
    /// <summary>
    /// Column header of the CSV export. One row per record, discriminated by <c>record_type</c>. Columns after <c>discord_id</c>:
    /// <c>two_factor_enabled</c> (settings); <c>days</c> (habit weekdays joined with <c>;</c>), <c>times_per_day</c>, <c>timer_minutes</c>, <c>picture</c>,
    /// <c>portion_amount</c>, <c>portion_unit</c>, <c>picture_offer_answered</c>, <c>pill_slots</c> (habit, the pill box slots as one
    /// JSON array of <c>{"name","note"}</c>, empty without slots), <c>routine_id</c> (habit, routine);
    /// <c>count</c> (log); <c>routine_position</c> (habit, its order inside its routine); <c>text</c>, <c>mood</c> (day_note);
    /// <c>mood_id</c>, <c>label</c>, <c>emoji</c>, <c>archived</c> (mood); <c>cipher_version</c>, <c>cipher_iv</c>, <c>cipher_text</c>
    /// (encrypted day_note or mood); <c>version</c>, <c>turning_off</c>, <c>passphrase_salt</c>, <c>passphrase_iterations</c>,
    /// <c>passphrase_iv</c>, <c>passphrase_wrapped</c>, <c>recovery_salt</c>, <c>recovery_iv</c>, <c>recovery_wrapped</c> (journal_key);
    /// <c>second_reminder_minutes</c> (settings); <c>enabled</c> (push_subscription, phone); <c>show_streaks</c>, <c>language</c>, <c>calm_mode</c> (settings);
    /// <c>helps_encrypted</c> (helps); <c>tips_seen</c> (settings, the seen tip ids joined with <c>;</c>);
    /// <c>fireside_enabled</c>, <c>fireside_name</c>, <c>fireside_notify</c> (settings; Fireside friends, warmth and codes are never exported); <c>reasons</c> (slip, its reason ids joined
    /// with <c>;</c>); <c>offer_habit_note</c>, <c>today_order</c> (settings, the order keys joined with <c>;</c>),
    /// <c>suggest_pictures</c>, <c>units</c>, <c>discord_weekly_summary</c> (settings). A habit_note uses <c>habit_id</c>,
    /// <c>date</c>, <c>text</c> and the cipher columns. <c>reminder_exclusions</c> joins a habit's or routine's excluded reminder destination ids with <c>;</c>. <c>kind</c> is
    /// <c>build</c> or <c>let_go</c> for a habit, the mark's kind for a day_mark; a slip uses <c>habit_id</c>, <c>date</c> and <c>count</c>;
    /// a made_it uses <c>habit_id</c> and <c>date</c>. A feedback row uses <c>feedback_id</c>, <c>platform</c>, <c>app_version</c>, <c>title</c>,
    /// <c>text</c> and <c>created_at</c>; a session row <c>created_at</c>, <c>expires_at</c>, <c>last_seen_at</c>,
    /// <c>platform</c>, <c>app_version</c> and <c>widget_key_set</c>. <c>skipped</c> (log) is true for a day written by a skip.
    /// </summary>
    public const string CsvHeader =
        "record_type,timezone,grace_days_per_week,theme," +
        "dm_failure_count,dm_reminders_paused_at,dm_pause_notice_sent_at," +
        "health_data_consent_at,consent_policy_version,consent_prompted_on,consent_withdrawn_at," +
        "habit_id,name,frequency,weekly_target,reminder_time,paused_until,paused_from,created_at,next_reminder_utc," +
        "date,completed,guild_id,kind,reminder_exclusions,endpoint,email,discord_id,account_created_at," +
        "two_factor_enabled,days,times_per_day,timer_minutes,picture,portion_amount,portion_unit,picture_offer_answered,pill_slots," +
        "routine_id,count,routine_position,text,mood,mood_id,label,emoji,archived," +
        "cipher_version,cipher_iv,cipher_text,version,turning_off," +
        "passphrase_salt,passphrase_iterations,passphrase_iv,passphrase_wrapped,recovery_salt,recovery_iv,recovery_wrapped," +
        "second_reminder_minutes,enabled,show_streaks,language,calm_mode,helps_encrypted,tips_seen," +
        "fireside_enabled,fireside_name,fireside_notify,reasons,offer_habit_note,today_order,suggest_pictures,units,discord_weekly_summary," +
        "feedback_id,platform,app_version,title,expires_at,last_seen_at,widget_key_set," +
        "skipped";

    private static readonly string[] CsvColumns = CsvHeader.Split(',');

    /// <summary>The version written to <see cref="ExportDocument.FormatVersion"/>; import accepts only this one.</summary>
    public const int CurrentFormatVersion = 2;

    /// <summary>The JSON options of the export (snake_case), also used to read an import.</summary>
    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        WriteIndented = true,
    };

    private static readonly JsonSerializerOptions PillSlotsJson = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>The export file's spelling of a habit's kind: <c>build</c> or <c>let_go</c> (the API's is <c>letGo</c>).</summary>
    public static string KindName(HabitKind kind) => kind == HabitKind.LetGo ? "let_go" : "build";

    /// <summary>The kind a file spells <paramref name="name"/> as <see cref="KindName"/> does, build when missing; null for any other text.</summary>
    public static HabitKind? ParseKind(string? name) => name switch
    {
        null or "build" => HabitKind.Build,
        "let_go" => HabitKind.LetGo,
        _ => null,
    };

    /// <summary>The file's spelling for <see cref="HabitValidation.ValidateNew"/>: its kind names and its <c>times_per_day</c> field.</summary>
    public static readonly HabitSpelling FileSpelling = new(ParseKind, "Must be build or let_go.", "times_per_day");

    /// <summary>
    /// The exported user's <see cref="UserSettings"/>, reminder delivery state, health-data consent and Fireside switches. Timestamps are UTC.
    /// <c>TwoFactorEnabled</c> only says whether two-factor sign-in is on; authenticator keys and recovery codes are never exported.
    /// <c>TodayOrder</c> is the account's Today order (<see cref="UserSettings.TodayOrder"/>), only in the full export; import remaps its keys to the new ids.
    /// </summary>
    public sealed record SettingsRecord(
        string Timezone, int GraceDaysPerWeek, string? Theme,
        int DmFailureCount, DateTime? DmRemindersPausedAt, DateTime? DmPauseNoticeSentAt,
        DateTime? HealthDataConsentAt, string? ConsentPolicyVersion, DateOnly? ConsentPromptedOn, bool TwoFactorEnabled,
        int SecondReminderMinutes, bool ShowStreaks, string Language, bool CalmMode, IReadOnlyList<string> TipsSeen,
        bool FiresideEnabled = false, string? FiresideName = null, bool FiresideNotify = false, DateTime? ConsentWithdrawnAt = null,
        bool OfferHabitNote = false, IReadOnlyList<string>? TodayOrder = null, bool SuggestPictures = true, string Units = "metric",
        bool DiscordWeeklySummary = true);

    /// <summary>
    /// One habit. Dates are ISO 8601; <c>CreatedAt</c> and <c>NextReminderUtc</c> are UTC. <c>ReminderExclusions</c> lists the reminder destination ids (<c>discord</c>, <c>browser-…</c>, <c>phone-…</c>) the habit does not remind on.
    /// <c>Days</c> lists the weekdays (<c>mon</c> … <c>sun</c>, Monday first) of a <c>weekdays</c> habit, null otherwise.
    /// <c>RoutinePosition</c> is the habit's order inside its routine, null when it has none.
    /// <c>ReminderTimes</c> lists all reminder times, sorted; <c>ReminderTime</c> is the first of them, or null.
    /// <c>TimerMinutes</c> is null without a timer. <c>Kind</c> is <c>build</c> or <c>let_go</c>.
    /// <c>Picture</c> (<c>bottle</c>, <c>pills</c>, <c>kindling</c>, <c>shelf</c>, <c>trail</c>) and the portion (<c>PortionUnit</c> <c>ml</c>,
    /// <c>min</c>, <c>pages</c> or <c>m</c>) are null for a plain habit; <c>PictureOfferAnswered</c> says the picture offer was answered.
    /// <c>PillSlots</c> are the pill box slots, each a <c>name</c> and a <c>note</c> (empty when unset); empty unless the picture is pills.
    /// </summary>
    public sealed record HabitRecord(
        Guid Id, string Name, string Frequency, int? WeeklyTarget,
        TimeOnly? ReminderTime, DateOnly? PausedUntil, DateOnly? PausedFrom, DateTime CreatedAt, DateTime? NextReminderUtc,
        List<string> ReminderExclusions, List<string>? Days, int TimesPerDay, int? TimerMinutes,
        string? Picture, int? PortionAmount, string? PortionUnit, bool PictureOfferAnswered, List<PillSlot> PillSlots, Guid? RoutineId, int? RoutinePosition,
        List<TimeOnly> ReminderTimes, string Kind);

    /// <summary>The slips of a let-go habit on one local day: how many and the reason ids picked (may be empty).</summary>
    public sealed record SlipRecord(Guid HabitId, DateOnly Date, int Count, List<string> Reasons);

    /// <summary>A let-go habit's "made it today" mark on one local day.</summary>
    public sealed record MadeItDayRecord(Guid HabitId, DateOnly Date);

    /// <summary>One routine; its members are the habits with its <c>RoutineId</c>. Timestamps are UTC. <c>ReminderExclusions</c> as for a habit.</summary>
    public sealed record RoutineRecord(
        Guid Id, string Name, TimeOnly? ReminderTime, DateTime? NextReminderUtc, List<string> ReminderExclusions, DateTime CreatedAt);

    /// <summary>A client-side AES-GCM ciphertext as stored (<c>V</c> format version, base64 <c>Iv</c> and <c>Ct</c>).</summary>
    public sealed record EncryptedRecord(int V, string Iv, string Ct);

    /// <summary>The journal entry of one local day: plaintext <c>Text</c>/<c>Mood</c>, or <c>Encrypted</c> with both null.</summary>
    public sealed record DayNoteRecord(DateOnly Date, string? Text, string? Mood, EncryptedRecord? Encrypted);

    /// <summary>The note on one habit for one local day: plaintext <c>Text</c>, or <c>Encrypted</c> with <c>Text</c> null.</summary>
    public sealed record HabitNoteRecord(Guid HabitId, DateOnly Date, string? Text, EncryptedRecord? Encrypted);

    /// <summary>One own mood: plaintext <c>Label</c>/<c>Emoji</c>, or <c>Encrypted</c> with both null. <c>CreatedAt</c> is UTC.</summary>
    public sealed record MoodRecord(Guid Id, string? Label, string? Emoji, bool Archived, EncryptedRecord? Encrypted, DateTime CreatedAt);

    /// <summary>The journal key wrapped by the passphrase-derived key (base64).</summary>
    public sealed record PassphraseWrapRecord(string Salt, int Iterations, string Iv, string Wrapped);

    /// <summary>The journal key wrapped by the recovery-code-derived key (base64).</summary>
    public sealed record RecoveryWrapRecord(string Salt, string Iv, string Wrapped);

    /// <summary>The wrapped private-journal key as stored; the server never has the unwrapped key.</summary>
    public sealed record JournalKeyRecord(int Version, bool TurningOff, PassphraseWrapRecord Passphrase, RecoveryWrapRecord Recovery);

    /// <summary>
    /// One browser push subscription: its endpoint, when (UTC) it was last saved, its browser label and whether reminders go to it.
    /// Keys are not exported.
    /// </summary>
    public sealed record PushSubscriptionRecord(string Endpoint, DateTime CreatedAt, string? Label, bool Enabled);

    /// <summary>One registered phone: its label, whether reminders go to it and when (UTC) it was last registered.</summary>
    public sealed record PhoneRecord(string Label, bool Enabled, DateTime CreatedAt);

    /// <summary>
    /// One check-in log. <c>GuildId</c> is a string because Discord snowflakes exceed JSON's safe integer range.
    /// <c>Completed</c> is the stored done flag (set when <c>Count</c> reached the target at the time of the check-in);
    /// <c>Skipped</c> is true for a day written by a skip (<see cref="HabitLog.Skipped"/>).
    /// </summary>
    public sealed record LogRecord(Guid HabitId, DateOnly Date, bool Completed, string? GuildId, int Count, bool Skipped);

    /// <summary>One mark on a local day, such as a low day (<c>Kind</c> = <c>low_day</c>).</summary>
    public sealed record DayMarkRecord(DateOnly Date, string Kind);

    /// <summary>
    /// The account's email (null for accounts created through Discord), Discord ID (a string, null when not linked) and creation time
    /// (UTC, null when unknown).
    /// </summary>
    public sealed record AccountRecord(string? Email, string? DiscordId, DateTime? CreatedAt = null);

    /// <summary>
    /// One feedback report linked to the account. <c>Version</c> is the app version the client reported; <c>CreatedAt</c> is UTC.
    /// </summary>
    public sealed record FeedbackRecord(int Id, string Platform, string? Version, string Title, string Text, DateTime CreatedAt);

    /// <summary>
    /// One sign-in session: when (UTC) it was created, expires and was last used, the client's platform and app version and whether a widget
    /// key is set. The session id (a credential) and the widget key hash are never exported.
    /// </summary>
    public sealed record SessionRecord(DateTime CreatedAt, DateTime ExpiresAt, DateTime? LastSeenAt, string? Platform, string? AppVersion,
        bool WidgetKeySet);

    /// <summary>The account's linked feedback reports (oldest first) and sign-in sessions, for the web export.</summary>
    public sealed record FeedbackAndSessions(List<FeedbackRecord> Feedback, List<SessionRecord> Sessions);

    /// <summary>
    /// The JSON export document. <c>JournalKey</c> is null while the private journal is off. <c>HelpsEncrypted</c> is the "What helps me"
    /// ciphertext as stored, or null when there is none. <c>Slips</c> holds the let-go habits' slips and <c>MadeItDays</c> their made-it marks. <c>HabitNotes</c> holds the notes on habits.
    /// <c>Feedback</c> and <c>Sessions</c> are only in the web export and left out of the JSON when null.
    /// </summary>
    public sealed record ExportDocument(SettingsRecord Settings, List<HabitRecord> Habits, List<LogRecord> Logs, List<DayMarkRecord> DayMarks,
        AccountRecord? Account = null, List<PushSubscriptionRecord>? PushSubscriptions = null,
        List<RoutineRecord>? Routines = null, List<DayNoteRecord>? DayNotes = null, List<MoodRecord>? Moods = null,
        JournalKeyRecord? JournalKey = null, List<PhoneRecord>? Phones = null, string? HelpsEncrypted = null, List<SlipRecord>? Slips = null,
        List<HabitNoteRecord>? HabitNotes = null, List<MadeItDayRecord>? MadeItDays = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<FeedbackRecord>? Feedback = null,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<SessionRecord>? Sessions = null)
    {
        /// <summary>The export format version (<see cref="CurrentFormatVersion"/>), written first.</summary>
        [JsonPropertyOrder(-1)]
        public int FormatVersion { get; init; } = CurrentFormatVersion;
    }

    /// <summary>
    /// Builds the export. <see cref="ExportDocument.Account"/> needs <see cref="User.Logins"/> loaded for the Discord ID,
    /// <see cref="ExportDocument.PushSubscriptions"/> needs <see cref="User.PushSubscriptions"/>, <see cref="ExportDocument.Phones"/>
    /// needs <see cref="User.ReminderPhones"/>. <see cref="ExportDocument.Feedback"/> and <see cref="ExportDocument.Sessions"/> come from
    /// <paramref name="feedbackAndSessions"/> (null leaves them out).
    /// With <paramref name="forDiscord"/> it holds only what the bot shows (settings, habits, logs, slips, made-it days, day marks and routines):
    /// account, push subscriptions, phones, day notes, habit notes, the Today order, moods, the journal key, the "What helps me" list, feedback and
    /// sessions are left out.
    /// </summary>
    public static ExportDocument BuildDocument(User user, bool forDiscord = false, FeedbackAndSessions? feedbackAndSessions = null)
    {
        var habits = user.Habits.OrderBy(h => h.CreatedAt).ThenBy(h => h.Id).ToList();
        var full = !forDiscord;
        var settings = user.Settings;
        return new ExportDocument(
            new SettingsRecord(settings.Timezone, settings.GraceDaysPerWeek, settings.Theme,
                user.DmFailureCount, AsUtc(user.DmRemindersPausedAt), AsUtc(user.DmPauseNoticeSentAt),
                AsUtc(user.HealthDataConsentAt), user.ConsentPolicyVersion, user.ConsentPromptedOn, user.TwoFactorEnabled,
                settings.SecondReminderMinutes, settings.ShowStreaks, settings.Language, settings.CalmMode, settings.TipsSeen,
                user.FiresideEnabled, user.FiresideName, user.FiresideNotify, AsUtc(user.ConsentWithdrawnAt),
                settings.OfferHabitNote, full ? settings.TodayOrder : null, settings.SuggestPictures, settings.Units.ToString().ToLowerInvariant(),
                settings.DiscordWeeklySummary),
            habits.Select(h => new HabitRecord(
                h.Id, h.Name, h.FrequencyType.ToString().ToLowerInvariant(), h.WeeklyTarget,
                h.ReminderTime, h.PausedUntil, h.PausedFrom, DateTime.SpecifyKind(h.CreatedAt, DateTimeKind.Utc),
                AsUtc(h.NextReminderUtc), h.ReminderExclusions.ToList(),
                h.Days is { } days ? ScheduleDayNames.ToNames(days) : null, h.TimesPerDay, h.TimerMinutes,
                h.Picture is { } picture ? PictureRules.Name(picture) : null, h.PortionAmount,
                h.PortionUnit is { } unit ? PictureRules.Name(unit) : null, h.PictureOfferAnswered, h.PillSlots.ToList(), h.RoutineId,
                h.RoutineId is null ? null : h.RoutinePosition, h.ReminderTimes.ToList(),
                KindName(h.Kind))).ToList(),
            habits.SelectMany(h => h.Logs.OrderBy(l => l.Date).Select(l => new LogRecord(
                h.Id, l.Date, l.Completed, l.GuildId?.ToString(CultureInfo.InvariantCulture), l.Count, l.Skipped))).ToList(),
            user.DayMarks.OrderBy(m => m.Date).ThenBy(m => m.Kind)
                .Select(m => new DayMarkRecord(m.Date, JsonNamingPolicy.SnakeCaseLower.ConvertName(m.Kind.ToString()))).ToList(),
            full ? new AccountRecord(user.Email, user.DiscordId() is { } discordId ? DiscordLogin.Key(discordId) : null, AsUtc(user.CreatedUtc)) : null,
            full
                ? user.PushSubscriptions.OrderBy(p => p.CreatedAt).ThenBy(p => p.Id)
                    .Select(p => new PushSubscriptionRecord(p.Endpoint, DateTime.SpecifyKind(p.CreatedAt, DateTimeKind.Utc), p.Label, p.Enabled)).ToList()
                : null,
            user.Routines.OrderBy(r => r.Position).ThenBy(r => r.CreatedAt).ThenBy(r => r.Id).Select(r => new RoutineRecord(
                r.Id, r.Name, r.ReminderTime, AsUtc(r.NextReminderUtc), r.ReminderExclusions.ToList(),
                DateTime.SpecifyKind(r.CreatedAt, DateTimeKind.Utc))).ToList(),
            full
                ? user.DayNotes.OrderBy(n => n.Date).Select(n => new DayNoteRecord(
                    n.Date, n.Text, n.Mood, Encrypted(n.CipherVersion, n.CipherIv, n.CipherText))).ToList()
                : null,
            full
                ? user.Moods.OrderBy(m => m.CreatedAt).ThenBy(m => m.Id).Select(m => new MoodRecord(
                    m.Id, m.Label, m.Emoji, m.Archived, Encrypted(m.CipherVersion, m.CipherIv, m.CipherText),
                    DateTime.SpecifyKind(m.CreatedAt, DateTimeKind.Utc))).ToList()
                : null,
            full && user.JournalKey is { } k
                ? new JournalKeyRecord(k.Version, k.TurningOff,
                    new PassphraseWrapRecord(k.PassphraseSalt, k.PassphraseIterations, k.PassphraseIv, k.PassphraseWrapped),
                    new RecoveryWrapRecord(k.RecoverySalt, k.RecoveryIv, k.RecoveryWrapped))
                : null,
            full
                ? user.ReminderPhones.OrderBy(p => p.CreatedAt).ThenBy(p => p.Id)
                    .Select(p => new PhoneRecord(p.Label, p.Enabled, DateTime.SpecifyKind(p.CreatedAt, DateTimeKind.Utc))).ToList()
                : null,
            full ? user.Helps?.Encrypted : null,
            habits.SelectMany(h => h.Slips.OrderBy(s => s.Date).Select(s => new SlipRecord(h.Id, s.Date, s.Count, s.Reasons.ToList()))).ToList(),
            full
                ? habits.SelectMany(h => h.Notes.OrderBy(n => n.Date).Select(n => new HabitNoteRecord(
                    h.Id, n.Date, n.Text, Encrypted(n.CipherVersion, n.CipherIv, n.CipherText)))).ToList()
                : null,
            habits.SelectMany(h => h.MadeItDays.OrderBy(m => m.Date).Select(m => new MadeItDayRecord(h.Id, m.Date))).ToList(),
            full ? feedbackAndSessions?.Feedback : null,
            full ? feedbackAndSessions?.Sessions : null);
    }

    private static EncryptedRecord? Encrypted(int? version, string? iv, string? ct)
        => version is { } v ? new EncryptedRecord(v, iv ?? "", ct ?? "") : null;

    /// <summary>The export as JSON; see <see cref="BuildDocument"/> for <paramref name="forDiscord"/> and <paramref name="feedbackAndSessions"/>.</summary>
    public static string BuildJson(User user, bool forDiscord = false, FeedbackAndSessions? feedbackAndSessions = null)
        => JsonSerializer.Serialize(BuildDocument(user, forDiscord, feedbackAndSessions), JsonOptions);

    /// <summary>
    /// One CSV file with <see cref="CsvHeader"/> columns: a <c>settings</c> row, one <c>habit</c> row per habit,
    /// one <c>log</c> row per log, one <c>slip</c> row per slip day, one <c>made_it</c> row per made-it day, one <c>day_mark</c> row per day mark, one <c>push_subscription</c> row per push subscription,
    /// one <c>phone</c> row per registered phone, one <c>routine</c> row per routine, one <c>day_note</c> row per journal entry, one <c>habit_note</c> row per habit note,
    /// one <c>mood</c> row per own mood and a
    /// <c>journal_key</c> row when the private journal is on, a <c>helps</c> row when there is a "What helps me" list, one <c>feedback</c> row per
    /// feedback report and one <c>session</c> row per
    /// sign-in session (reminder exclusions and a habit's reminder times are joined with <c>;</c>); columns that don't apply to a record type are empty.
    /// Cells starting with a formula character are prefixed with <c>'</c> so spreadsheets don't evaluate them, except the base64
    /// cipher and journal key columns, which are written verbatim. See <see cref="BuildDocument"/> for <paramref name="forDiscord"/> and
    /// <paramref name="feedbackAndSessions"/>.
    /// </summary>
    public static string BuildCsv(User user, bool forDiscord = false, FeedbackAndSessions? feedbackAndSessions = null)
    {
        var doc = BuildDocument(user, forDiscord, feedbackAndSessions);
        var csv = new StringBuilder();
        csv.Append(CsvHeader).Append("\r\n");

        var s = doc.Settings;
        AppendRow(csv, "settings", ("timezone", s.Timezone), ("grace_days_per_week", Num(s.GraceDaysPerWeek)), ("theme", s.Theme ?? ""),
            ("dm_failure_count", Num(s.DmFailureCount)), ("dm_reminders_paused_at", Utc(s.DmRemindersPausedAt)),
            ("dm_pause_notice_sent_at", Utc(s.DmPauseNoticeSentAt)), ("health_data_consent_at", Utc(s.HealthDataConsentAt)),
            ("consent_policy_version", s.ConsentPolicyVersion ?? ""), ("consent_prompted_on", Date(s.ConsentPromptedOn)),
            ("consent_withdrawn_at", Utc(s.ConsentWithdrawnAt)),
            ("email", doc.Account?.Email ?? ""), ("discord_id", doc.Account?.DiscordId ?? ""),
            ("account_created_at", Utc(doc.Account?.CreatedAt)),
            ("two_factor_enabled", Bool(s.TwoFactorEnabled)), ("second_reminder_minutes", Num(s.SecondReminderMinutes)),
            ("show_streaks", Bool(s.ShowStreaks)), ("language", s.Language), ("calm_mode", Bool(s.CalmMode)),
            ("tips_seen", string.Join(';', s.TipsSeen)), ("fireside_enabled", Bool(s.FiresideEnabled)),
            ("fireside_name", s.FiresideName ?? ""), ("fireside_notify", Bool(s.FiresideNotify)),
            ("offer_habit_note", Bool(s.OfferHabitNote)), ("today_order", string.Join(';', s.TodayOrder ?? [])),
            ("suggest_pictures", Bool(s.SuggestPictures)), ("units", s.Units),
            ("discord_weekly_summary", Bool(s.DiscordWeeklySummary)));

        foreach (var h in doc.Habits)
            AppendRow(csv, "habit", ("habit_id", h.Id.ToString()), ("name", h.Name), ("frequency", h.Frequency),
                ("weekly_target", h.WeeklyTarget is { } t ? Num(t) : ""), ("reminder_time", string.Join(';', h.ReminderTimes.Select(r => Time(r)))),
                ("paused_until", Date(h.PausedUntil)), ("paused_from", Date(h.PausedFrom)),
                ("created_at", Utc(h.CreatedAt)), ("next_reminder_utc", Utc(h.NextReminderUtc)),
                ("reminder_exclusions", string.Join(';', h.ReminderExclusions)), ("days", string.Join(';', h.Days ?? [])),
                ("times_per_day", Num(h.TimesPerDay)), ("timer_minutes", h.TimerMinutes is { } m ? Num(m) : ""),
                ("picture", h.Picture ?? ""), ("portion_amount", h.PortionAmount is { } amount ? Num(amount) : ""),
                ("portion_unit", h.PortionUnit ?? ""), ("picture_offer_answered", Bool(h.PictureOfferAnswered)),
                ("pill_slots", h.PillSlots.Count == 0 ? "" : JsonSerializer.Serialize(h.PillSlots, PillSlotsJson)),
                ("routine_id", h.RoutineId is { } r ? r.ToString() : ""),
                ("routine_position", h.RoutinePosition is { } p ? Num(p) : ""), ("kind", h.Kind));

        foreach (var l in doc.Logs)
            AppendRow(csv, "log", ("habit_id", l.HabitId.ToString()), ("date", Date(l.Date)), ("completed", Bool(l.Completed)),
                ("guild_id", l.GuildId ?? ""), ("count", Num(l.Count)), ("skipped", Bool(l.Skipped)));

        foreach (var sl in doc.Slips ?? [])
            AppendRow(csv, "slip", ("habit_id", sl.HabitId.ToString()), ("date", Date(sl.Date)), ("count", Num(sl.Count)),
                ("reasons", string.Join(';', sl.Reasons)));

        foreach (var m in doc.MadeItDays ?? [])
            AppendRow(csv, "made_it", ("habit_id", m.HabitId.ToString()), ("date", Date(m.Date)));

        foreach (var m in doc.DayMarks)
            AppendRow(csv, "day_mark", ("date", Date(m.Date)), ("kind", m.Kind));

        foreach (var p in doc.PushSubscriptions ?? [])
            AppendRow(csv, "push_subscription", ("created_at", Utc(p.CreatedAt)), ("endpoint", p.Endpoint), ("label", p.Label ?? ""),
                ("enabled", Bool(p.Enabled)));

        foreach (var p in doc.Phones ?? [])
            AppendRow(csv, "phone", ("label", p.Label), ("enabled", Bool(p.Enabled)), ("created_at", Utc(p.CreatedAt)));

        foreach (var r in doc.Routines ?? [])
            AppendRow(csv, "routine", ("routine_id", r.Id.ToString()), ("name", r.Name), ("reminder_time", Time(r.ReminderTime)),
                ("next_reminder_utc", Utc(r.NextReminderUtc)), ("reminder_exclusions", string.Join(';', r.ReminderExclusions)),
                ("created_at", Utc(r.CreatedAt)));

        foreach (var n in doc.DayNotes ?? [])
            AppendRow(csv, "day_note", [("date", Date(n.Date)), ("text", n.Text ?? ""), ("mood", n.Mood ?? ""), .. Cipher(n.Encrypted)]);

        foreach (var n in doc.HabitNotes ?? [])
            AppendRow(csv, "habit_note", [("habit_id", n.HabitId.ToString()), ("date", Date(n.Date)), ("text", n.Text ?? ""), .. Cipher(n.Encrypted)]);

        foreach (var m in doc.Moods ?? [])
            AppendRow(csv, "mood", [("mood_id", m.Id.ToString()), ("label", m.Label ?? ""), ("emoji", m.Emoji ?? ""),
                ("archived", Bool(m.Archived)), ("created_at", Utc(m.CreatedAt)), .. Cipher(m.Encrypted)]);

        if (doc.JournalKey is { } k)
            AppendRow(csv, "journal_key", ("version", Num(k.Version)), ("turning_off", Bool(k.TurningOff)),
                ("passphrase_salt", k.Passphrase.Salt), ("passphrase_iterations", Num(k.Passphrase.Iterations)),
                ("passphrase_iv", k.Passphrase.Iv), ("passphrase_wrapped", k.Passphrase.Wrapped),
                ("recovery_salt", k.Recovery.Salt), ("recovery_iv", k.Recovery.Iv), ("recovery_wrapped", k.Recovery.Wrapped));

        if (doc.HelpsEncrypted is { } helps)
            AppendRow(csv, "helps", ("helps_encrypted", helps));

        foreach (var f in doc.Feedback ?? [])
            AppendRow(csv, "feedback", ("feedback_id", Num(f.Id)), ("platform", f.Platform), ("app_version", f.Version ?? ""), ("title", f.Title),
                ("text", f.Text), ("created_at", Utc(f.CreatedAt)));

        foreach (var x in doc.Sessions ?? [])
            AppendRow(csv, "session", ("created_at", Utc(x.CreatedAt)), ("expires_at", Utc(x.ExpiresAt)), ("last_seen_at", Utc(x.LastSeenAt)),
                ("platform", x.Platform ?? ""), ("app_version", x.AppVersion ?? ""), ("widget_key_set", Bool(x.WidgetKeySet)));

        return csv.ToString();
    }

    private static string Num(int value) => value.ToString(CultureInfo.InvariantCulture);
    private static string Bool(bool value) => value ? "true" : "false";
    private static string Date(DateOnly? value) => value?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "";
    private static string Utc(DateTime? value) => value?.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture) ?? "";
    private static DateTime? AsUtc(DateTime? value) => value is { } v ? DateTime.SpecifyKind(v, DateTimeKind.Utc) : null;

    private static string Time(TimeOnly? value) => value?.ToString("HH:mm", CultureInfo.InvariantCulture) ?? "";

    private static (string, string)[] Cipher(EncryptedRecord? encrypted) => encrypted is { } e
        ? [("cipher_version", Num(e.V)), ("cipher_iv", e.Iv), ("cipher_text", e.Ct)]
        : [];

    private static void AppendRow(StringBuilder csv, string recordType, params (string Column, string Value)[] cells)
    {
        var row = new string[CsvColumns.Length];
        Array.Fill(row, "");
        row[0] = recordType;
        foreach (var (column, value) in cells)
        {
            var index = Array.IndexOf(CsvColumns, column);
            if (index < 0) throw new ArgumentException($"Unknown CSV column {column}.", nameof(cells));
            row[index] = value;
        }
        csv.AppendJoin(',', row.Select((value, i) => Cell(value, !IsBase64Column(CsvColumns[i]))));
        csv.Append("\r\n");
    }

    private static bool IsBase64Column(string column)
        => column is "cipher_iv" or "cipher_text" or "helps_encrypted" || column.StartsWith("passphrase_", StringComparison.Ordinal)
           || column.StartsWith("recovery_", StringComparison.Ordinal);

    private static string Cell(string value, bool formulaGuard)
    {
        var trimmed = value.TrimStart(' ', '\t', '\r', '\n');
        if (formulaGuard && ((trimmed.Length > 0 && trimmed[0] is '=' or '+' or '-' or '@') || (value.Length > 0 && value[0] is '\t' or '\r')))
            value = "'" + value;

        return value.IndexOfAny([',', '"', '\r', '\n']) >= 0
            ? "\"" + value.Replace("\"", "\"\"") + "\""
            : value;
    }
}
