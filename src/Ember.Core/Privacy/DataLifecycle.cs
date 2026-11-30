using Ember.Core.Models;
using Microsoft.AspNetCore.Identity;

namespace Ember.Core.Privacy;

/// <summary>What happens to an entity's rows when the health data of a user whose consent stayed withdrawn is deleted.</summary>
public enum WithdrawalRule
{
    /// <summary>Health data: every row of the user is deleted.</summary>
    Deleted,

    /// <summary>Not health data itself; the rows tied to a habit go with the habit, the others stay.</summary>
    DeletedWithHabit,

    /// <summary>Kept.</summary>
    Kept,
}

/// <summary>Which data exports hold an entity's rows.</summary>
public enum ExportRule
{
    /// <summary>The web export and the Discord export.</summary>
    WebAndDiscord,

    /// <summary>The web export only.</summary>
    WebOnly,

    /// <summary>No export.</summary>
    Never,
}

/// <summary>What merging a bot-only account into a web account does with the source's rows.</summary>
public enum MergeRule
{
    /// <summary>Every row moves to the target.</summary>
    Moves,

    /// <summary>The rows move to the target, except where the target already has the same one.</summary>
    MovesUnlessTargetHasIt,

    /// <summary>The rows move with the parent row they belong to.</summary>
    MovesWithParent,

    /// <summary>The rows go with the source account's deletion.</summary>
    DeletedWithSource,

    /// <summary>The source and target rows are combined into the target's.</summary>
    Combined,

    /// <summary>The rows aren't keyed to a user, so the merge leaves them as they are.</summary>
    Untouched,
}

/// <summary>
/// Where the data document (format version 3) holds an entity's rows: <paramref name="Path"/> is the section's JSON path (the
/// account's own lists are nested, as in <c>account.sessions</c>) and <paramref name="RecordType"/> the CSV <c>record_type</c> of its rows.
/// </summary>
public sealed record DocumentSection(string Path, string RecordType);

/// <summary>
/// One entity of the EF model and its place in the data lifecycle: whose it is (<paramref name="Owner"/>, the path to the user),
/// what a health-data deletion does with it, whether it makes an account non-empty for an import, whether it keeps a stale
/// unconfirmed email signup from being cleaned up, which exports hold it, where the data document holds it (<paramref name="Section"/>,
/// null exactly when it is never exported) and what an account merge does with it. <paramref name="MovesOnMerge"/> marks rows a merge
/// gives to the target as they are, rather than applying them from the source's document.
/// <paramref name="ExportNote"/> and <paramref name="MergeNote"/> give the detail and, for <see cref="ExportRule.Never"/>, the reason.
/// </summary>
public sealed record UserData(
    Type Entity, string Owner, WithdrawalRule Withdrawal, bool BlocksImport, bool KeepsUnconfirmedSignup, ExportRule Export,
    string ExportNote, DocumentSection? Section, MergeRule Merge, string MergeNote, bool MovesOnMerge)
{
    /// <summary>Whether the rows are health data, deleted when the consent stays withdrawn.</summary>
    public bool HealthData => Withdrawal == WithdrawalRule.Deleted;
}

/// <summary>
/// The data-lifecycle registry: every entity type the EF model maps, with what consent withdrawal, import, export and account merge
/// do with it today. The health-data check and deletion, the import emptiness check, the unconfirmed-signup cleanup, the
/// merge's plain moves and the data document's sections and CSV record types read their tables from it; the architecture tests hold
/// the model and the export to it, so a new entity can't be added without deciding each of these.
/// </summary>
public static class DataLifecycle
{
    /// <summary>Every entity type of <see cref="Data.EmberDbContext"/>.</summary>
    public static readonly IReadOnlyList<UserData> Entities =
    [
        new(typeof(User), "Id", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebAndDiscord, "Settings and consent; email, creation time and Today order in the web export only. Secrets (password hash, email codes) never. "
            + "The document holds the settings in settings and the account state (consent, reminder delivery, two-step flag, Fireside switches) in account.",
            Section: new("settings", "settings"),
            MergeRule.Combined,
            "The target keeps its settings; it takes the source's Discord reminder answer when it has none, the union of seen tips and the "
            + "source's Fireside settings when its Fireside is off. The source is deleted.",
            MovesOnMerge: false),
        new(typeof(IdentityUserLogin<Guid>), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: true,
            ExportRule.WebOnly, "The Discord ID only.", Section: new("account", "account"),
            MergeRule.Moves, "The Discord login moves; the target has none.", MovesOnMerge: false),
        new(typeof(IdentityUserClaim<Guid>), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Unused by Ember.", Section: null, MergeRule.DeletedWithSource, "Unused by Ember.", MovesOnMerge: false),
        new(typeof(IdentityUserToken<Guid>), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Authenticator keys and recovery codes are secrets.", Section: null,
            MergeRule.DeletedWithSource, "A bot-only account has no two-step sign-in.", MovesOnMerge: false),
        new(typeof(Habit), "UserId", WithdrawalRule.Deleted, BlocksImport: true, KeepsUnconfirmedSignup: true,
            ExportRule.WebAndDiscord, "", Section: new("habits", "habit"),
            MergeRule.Moves, "The habit limit does not apply.", MovesOnMerge: false),
        new(typeof(HabitLog), "Habit.UserId", WithdrawalRule.Deleted, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebAndDiscord, "", Section: new("logs", "log"), MergeRule.MovesWithParent, "With its habit.", MovesOnMerge: false),
        new(typeof(HabitSlip), "Habit.UserId", WithdrawalRule.Deleted, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebAndDiscord, "", Section: new("slips", "slip"), MergeRule.MovesWithParent, "With its habit.", MovesOnMerge: false),
        new(typeof(MadeItDay), "Habit.UserId", WithdrawalRule.Deleted, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebAndDiscord, "", Section: new("madeItDays", "made_it"), MergeRule.MovesWithParent, "With its habit.", MovesOnMerge: false),
        new(typeof(HabitNote), "Habit.UserId", WithdrawalRule.Deleted, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebOnly, "", Section: new("habitNotes", "habit_note"), MergeRule.MovesWithParent, "With its habit.", MovesOnMerge: false),
        new(typeof(DayMark), "UserId", WithdrawalRule.Deleted, BlocksImport: true, KeepsUnconfirmedSignup: true,
            ExportRule.WebAndDiscord, "", Section: new("dayMarks", "day_mark"),
            MergeRule.MovesUnlessTargetHasIt, "One per day and kind.", MovesOnMerge: false),
        new(typeof(DayNote), "UserId", WithdrawalRule.Deleted, BlocksImport: true, KeepsUnconfirmedSignup: true,
            ExportRule.WebOnly, "", Section: new("dayNotes", "day_note"),
            MergeRule.MovesUnlessTargetHasIt, "The target's entry wins on a date both have.", MovesOnMerge: false),
        new(typeof(Mood), "UserId", WithdrawalRule.Deleted, BlocksImport: true, KeepsUnconfirmedSignup: true,
            ExportRule.WebOnly, "", Section: new("moods", "mood"), MergeRule.MovesUnlessTargetHasIt,
            "A plaintext mood with the same trimmed label (ignoring case) as a target mood is combined into it, unless the source has encrypted entries.",
            MovesOnMerge: false),
        new(typeof(UserHelps), "UserId", WithdrawalRule.Deleted, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebOnly, "The ciphertext as stored.", Section: new("helps", "helps"),
            MergeRule.MovesUnlessTargetHasIt, "Dropped with the source when the target has a list.", MovesOnMerge: false),
        new(typeof(Routine), "UserId", WithdrawalRule.Kept, BlocksImport: true, KeepsUnconfirmedSignup: true,
            ExportRule.WebAndDiscord, "", Section: new("routines", "routine"),
            MergeRule.Moves, "After the target's routines, keeping their order; the routine limit does not apply.", MovesOnMerge: false),
        new(typeof(JournalKey), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: true,
            ExportRule.WebOnly, "The wrapped key; the server never has the unwrapped one.", Section: new("journalKey", "journal_key"),
            MergeRule.Moves, "The merge is refused when both accounts have one.", MovesOnMerge: false),
        new(typeof(PushSubscription), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: true,
            ExportRule.WebOnly, "Endpoint, label, enabled and time; keys never.", Section: new("account.pushSubscriptions", "push_subscription"),
            MergeRule.Moves, "One without a session joins the merging session; kept at most at the per-user limit.", MovesOnMerge: true),
        new(typeof(ReminderPhone), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebOnly, "", Section: new("account.phones", "phone"),
            MergeRule.Moves, "One without a session joins the merging session; kept at most at the per-user limit.", MovesOnMerge: true),
        new(typeof(ReminderMessage), "UserId", WithdrawalRule.DeletedWithHabit, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Delivery state of sent reminders.", Section: null, MergeRule.Moves, "", MovesOnMerge: true),
        new(typeof(PushReminder), "UserId", WithdrawalRule.DeletedWithHabit, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Delivery state of sent reminders.", Section: null, MergeRule.Moves, "", MovesOnMerge: true),
        new(typeof(ReminderActionToken), "UserId", WithdrawalRule.DeletedWithHabit, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Only a hash of a one-time token.", Section: null, MergeRule.Moves, "", MovesOnMerge: true),
        new(typeof(AuthSession), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebOnly, "Times, platform, app version and whether a widget key is set (decision D7); the session id (a credential) and the widget key hash never.",
            Section: new("account.sessions", "session"),
            MergeRule.DeletedWithSource, "The source's sessions are ended before the merge.", MovesOnMerge: false),
        new(typeof(Feedback), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.WebOnly, "Linked reports only (decision D7).", Section: new("account.feedback", "feedback"),
            MergeRule.Moves, "", MovesOnMerge: true),
        new(typeof(FeedbackImage), "Feedback.UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Kept until Lookout confirmed the report and it is 30 days old, at most 12 months; the operator sends pictures on request.",
            Section: null, MergeRule.MovesWithParent, "With its feedback.", MovesOnMerge: true),
        new(typeof(FeedbackIntake), "None (counts only)", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Times and byte counts for the 24-hour limits, not tied to a user.", Section: null, MergeRule.Untouched, "",
            MovesOnMerge: false),
        new(typeof(FiresideCode), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Fireside codes are never exported.", Section: null, MergeRule.DeletedWithSource, "", MovesOnMerge: false),
        new(typeof(FiresideLink), "OwnerId, FriendId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Fireside friends are never exported.", Section: null, MergeRule.MovesUnlessTargetHasIt,
            "Up to the friend limit, none the target already has; links between the two accounts are dropped.", MovesOnMerge: false),
        new(typeof(Warmth), "FromUserId, ToUserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Warmth is never exported.", Section: null,
            MergeRule.MovesUnlessTargetHasIt, "Between the friends that move; the rest goes with the source.", MovesOnMerge: false),
        new(typeof(LookoutUserRef), "UserId", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "A pseudonymous reference for the feedback board.", Section: null, MergeRule.Moves, "", MovesOnMerge: true),
        new(typeof(LookoutOutbox), "UserRef (no foreign key)", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "The queue to the feedback board, keyed by reference, not by user.", Section: null, MergeRule.Untouched, "",
            MovesOnMerge: false),
        new(typeof(LookoutDiagnostic), "None (anonymous uploads)", WithdrawalRule.Kept, BlocksImport: false, KeepsUnconfirmedSignup: false,
            ExportRule.Never, "Anonymous diagnostics uploads queued for the feedback board, not tied to a user.", Section: null,
            MergeRule.Untouched, "", MovesOnMerge: false),
    ];
}
