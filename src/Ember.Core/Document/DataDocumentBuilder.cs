using System.Globalization;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Privacy;
using Ember.Core.Rules;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Document;

/// <summary>
/// Builds a user's <see cref="DataDocument"/>. Which sections an export holds follows the registry's <see cref="ExportRule"/> of the
/// entity behind each section (<see cref="DataLifecycle"/>); the Discord export also leaves out the email, the creation time and the Today order.
/// Records are in a stable order: habits by creation, routines by their position, day records by date.
/// </summary>
public static class DataDocumentBuilder
{
    /// <summary>The document of <paramref name="userId"/>, or null when Ember stores nothing about them.</summary>
    public static async Task<DataDocument?> BuildAsync(EmberDbContext db, Guid userId, bool forDiscord = false,
        CancellationToken cancellationToken = default)
    {
        var user = await LoadUserAsync(db, userId, withHabitNotes: Exported<HabitNote>(forDiscord), cancellationToken);
        if (user is null) return null;

        var feedback = Exported<Feedback>(forDiscord)
            ? await db.Feedback.AsNoTracking().Where(f => f.UserId == userId).ToListAsync(cancellationToken)
            : [];
        var sessions = Exported<AuthSession>(forDiscord)
            ? await db.AuthSessions.AsNoTracking().Where(s => s.UserId == userId).ToListAsync(cancellationToken)
            : [];
        return Build(user, forDiscord, feedback, sessions);
    }

    /// <summary>
    /// The document of <paramref name="user"/>, with its logins, habits (with their logs, slips, made-it days and, unless
    /// <paramref name="forDiscord"/>, notes), day marks, push subscriptions, phones, routines, day notes, moods, journal key and "What helps
    /// me" list loaded; <paramref name="feedback"/> and <paramref name="sessions"/> are the user's linked feedback reports and sign-in sessions.
    /// </summary>
    public static DataDocument Build(User user, bool forDiscord, IEnumerable<Feedback> feedback, IEnumerable<AuthSession> sessions)
    {
        var web = !forDiscord;
        var habits = user.Habits.OrderBy(h => h.CreatedAt).ThenBy(h => h.Id).ToList();
        return new DataDocument(
            web ? user.Settings : user.Settings with { TodayOrder = null },
            Exported<Habit>(forDiscord) ? habits.Select(h => forDiscord ? HabitRecordOf(h) with { PillSlotText = null } : HabitRecordOf(h)).ToList() : [],
            Exported<Routine>(forDiscord)
                ? user.Routines.OrderBy(r => r.Position).ThenBy(r => r.CreatedAt).ThenBy(r => r.Id)
                    .Select(r => new RoutineRecord(r.Id, r.Name, r.ReminderTime, r.ReminderExclusions.ToList(), Utc(r.CreatedAt), Utc(r.NextReminderUtc)))
                    .ToList()
                : [],
            Exported<HabitLog>(forDiscord)
                ? habits.SelectMany(h => h.Logs.OrderBy(l => l.Date).Select(l => new LogRecord(
                    h.Id, l.Date, l.Count, l.Completed, l.Skipped, l.GuildId?.ToString(CultureInfo.InvariantCulture), [.. DaySlots.Of(l)]))).ToList()
                : [],
            Exported<HabitSlip>(forDiscord)
                ? habits.SelectMany(h => h.Slips.OrderBy(s => s.Date).Select(s => new SlipRecord(h.Id, s.Date, s.Count, s.Reasons.ToList()))).ToList()
                : [],
            Exported<MadeItDay>(forDiscord)
                ? habits.SelectMany(h => h.MadeItDays.OrderBy(m => m.Date).Select(m => new MadeItDayRecord(h.Id, m.Date))).ToList()
                : [],
            Exported<HabitNote>(forDiscord)
                ? habits.SelectMany(h => h.Notes.OrderBy(n => n.Date).Select(n => new HabitNoteRecord(
                    h.Id, n.Date, n.Text, Encrypted(n.CipherVersion, n.CipherIv, n.CipherText)))).ToList()
                : null,
            Exported<DayMark>(forDiscord) ? user.DayMarks.OrderBy(m => m.Date).ThenBy(m => m.Kind).Select(m => new DayMarkRecord(m.Date, m.Kind)).ToList() : [],
            Exported<DayNote>(forDiscord)
                ? user.DayNotes.OrderBy(n => n.Date)
                    .Select(n => new DayNoteRecord(n.Date, n.Text, n.Mood, Encrypted(n.CipherVersion, n.CipherIv, n.CipherText))).ToList()
                : null,
            Exported<Mood>(forDiscord)
                ? user.Moods.OrderBy(m => m.CreatedAt).ThenBy(m => m.Id).Select(MoodRecordOf).ToList()
                : null,
            Exported<JournalKey>(forDiscord) && user.JournalKey is { } k
                ? new JournalKeyRecord(k.Version, k.TurningOff,
                    k.HasPassphrase ? new PassphraseWrap(k.PassphraseSalt!, k.PassphraseIterations!.Value, k.PassphraseIv!, k.PassphraseWrapped!) : null,
                    new RecoveryWrap(k.RecoverySalt, k.RecoveryIv, k.RecoveryWrapped))
                : null,
            Exported<UserHelps>(forDiscord) && user.Helps is { } helps ? new HelpsRecord(helps.Encrypted, helps.Items) : null,
            Account(user, forDiscord, feedback, sessions));
    }

    /// <summary>
    /// The user with every row an export reads, untracked, or null when Ember stores nothing about them. Habit notes only with
    /// <paramref name="withHabitNotes"/>.
    /// </summary>
    internal static Task<User?> LoadUserAsync(EmberDbContext db, Guid userId, bool withHabitNotes, CancellationToken cancellationToken = default)
        => (withHabitNotes ? db.Users.Include(u => u.Habits).ThenInclude(h => h.Notes) : (IQueryable<User>)db.Users)
            .AsNoTracking()
            .Include(u => u.Logins)
            .Include(u => u.Habits).ThenInclude(h => h.Logs)
            .Include(u => u.Habits).ThenInclude(h => h.Slips)
            .Include(u => u.Habits).ThenInclude(h => h.MadeItDays)
            .Include(u => u.DayMarks)
            .Include(u => u.PushSubscriptions)
            .Include(u => u.ReminderPhones)
            .Include(u => u.Routines)
            .Include(u => u.DayNotes)
            .Include(u => u.Moods)
            .Include(u => u.JournalKey)
            .Include(u => u.Helps)
            .AsSplitQuery()
            .FirstOrDefaultAsync(u => u.Id == userId, cancellationToken);

    /// <summary>The record of a stored mood.</summary>
    internal static MoodRecord MoodRecordOf(Mood m)
        => new(m.Id, m.Label, m.Emoji, m.Archived, Encrypted(m.CipherVersion, m.CipherIv, m.CipherText), Utc(m.CreatedAt));

    /// <summary>The record of a stored habit, its pill slots with their times as its reminder times say (<see cref="PictureRules.PillSlotsOf"/>).</summary>
    internal static HabitRecord HabitRecordOf(Habit h) => new(
        h.Id, h.Name, h.Kind, h.FrequencyType, h.WeeklyTarget, h.Days is { } days ? ScheduleDayNames.ToNames(days) : null, h.TimesPerDay,
        h.ReminderTimes.ToList(), h.TimerMinutes, h.Picture, h.PortionAmount, h.PortionUnit, h.PictureOfferAnswered, PictureRules.PillSlotsOf(h),
        h.RoutineId, h.RoutineId is null ? null : h.RoutinePosition, h.ReminderExclusions.ToList(), h.PausedFrom, h.PausedUntil,
        Utc(h.CreatedAt), Utc(h.NextReminderUtc), h.OfferNote, Encrypted(h.PillSlotsCipherVersion, h.PillSlotsCipherIv, h.PillSlotsCipherText),
        h.PeriodWeeks, h.PeriodAnchor, h.ReminderDay, h.StartedOn);

    private static AccountRecord Account(User user, bool forDiscord, IEnumerable<Feedback> feedback, IEnumerable<AuthSession> sessions)
    {
        var web = !forDiscord;
        return new AccountRecord(
            web ? user.Email : null,
            Exported<IdentityUserLogin<Guid>>(forDiscord) && user.DiscordId() is { } discordId
                ? DiscordLogin.Key(discordId)
                : null,
            web ? Utc(user.CreatedUtc) : null,
            user.TwoFactorEnabled,
            Utc(user.HealthDataConsentAt), user.ConsentPolicyVersion, user.ConsentPromptedOn, Utc(user.ConsentWithdrawnAt),
            user.DmFailureCount, Utc(user.DmRemindersPausedAt), Utc(user.DmPauseNoticeSentAt),
            user.DiscordReminders, Utc(user.DiscordRemindersAskedAt),
            user.FiresideEnabled, user.FiresideName, user.FiresideNotify,
            Exported<PushSubscription>(forDiscord)
                ? user.PushSubscriptions.OrderBy(p => p.CreatedAt).ThenBy(p => p.Id)
                    .Select(p => new PushSubscriptionRecord(p.Endpoint, p.Label, p.Enabled, Utc(p.CreatedAt))).ToList()
                : null,
            Exported<ReminderPhone>(forDiscord)
                ? user.ReminderPhones.OrderBy(p => p.CreatedAt).ThenBy(p => p.Id).Select(p => new PhoneRecord(p.Label, p.Enabled, Utc(p.CreatedAt))).ToList()
                : null,
            Exported<AuthSession>(forDiscord)
                ? sessions.OrderBy(s => s.CreatedUtc).ThenBy(s => s.ExpiresUtc).Select(s => new SessionRecord(
                    s.CreatedUtc.UtcDateTime, s.ExpiresUtc.UtcDateTime, s.LastSeenUtc?.UtcDateTime, s.Platform, s.AppVersion, s.WidgetKeyHash is not null)).ToList()
                : null,
            Exported<Feedback>(forDiscord)
                ? feedback.OrderBy(f => f.CreatedAt).ThenBy(f => f.Id)
                    .Select(f => new FeedbackRecord(f.Id, f.Platform, f.Version, f.Title, f.Text, Utc(f.CreatedAt))).ToList()
                : null);
    }

    private static bool Exported<T>(bool forDiscord)
        => DataLifecycle.Entities.Single(e => e.Entity == typeof(T)).Export switch
        {
            ExportRule.WebAndDiscord => true,
            ExportRule.WebOnly => !forDiscord,
            _ => false,
        };

    private static EncryptedValue? Encrypted(int? version, string? iv, string? ct)
        => version is { } v ? new EncryptedValue(v, iv ?? "", ct ?? "") : null;

    private static DateTime Utc(DateTime value) => DateTime.SpecifyKind(value, DateTimeKind.Utc);

    private static DateTime? Utc(DateTime? value) => value is { } v ? Utc(v) : null;
}
