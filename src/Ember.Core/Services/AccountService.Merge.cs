using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Privacy;
using Ember.Core.Rules;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

/// <summary>
/// Merging a bot-only account (no email, no password) into the web account that links its Discord login.
/// Needs PostgreSQL: the merge locks both user rows.
/// </summary>
public partial class AccountService
{
    /// <summary>
    /// The entities the registry marks <see cref="UserData.MovesOnMerge"/> whose rows go to the target as they are; subscriptions and
    /// phones also join the session and limit, and the reminder bookkeeping of the source's habits and routines is carried across their
    /// deletion and re-creation by the apply.
    /// </summary>
    private static readonly Type[] PlainMoves = UserRows.Matching(e => e.MovesOnMerge)
        .Except([typeof(PushSubscription), typeof(ReminderPhone), typeof(ReminderMessage), typeof(PushReminder), typeof(ReminderActionToken)])
        .ToArray();

    /// <summary>
    /// What merging <paramref name="sourceUserId"/> into <paramref name="targetUserId"/> would move, or null when it is no longer a bot-only account
    /// owning the Discord login of <paramref name="discordUserId"/>.
    /// </summary>
    public async Task<MergePreview?> GetMergePreviewAsync(Guid targetUserId, Guid sourceUserId, ulong discordUserId,
        CancellationToken cancellationToken = default)
    {
        if (!await IsMergeableSourceAsync(sourceUserId, discordUserId, cancellationToken)) return null;

        var habitNames = await _db.Habits
            .Where(h => h.UserId == sourceUserId)
            .OrderBy(h => h.CreatedAt).ThenBy(h => h.Id)
            .Select(h => h.Name)
            .ToListAsync(cancellationToken);
        var logs = await _db.HabitLogs.CountAsync(l => l.Habit.UserId == sourceUserId, cancellationToken);
        var dayMarks = await _db.DayMarks.CountAsync(m => m.UserId == sourceUserId, cancellationToken);
        var (moving, sourceFriends) = await _fireside.FiresideMovesAsync(targetUserId, sourceUserId, cancellationToken);
        return new MergePreview(habitNames.Count, logs, dayMarks, habitNames, sourceFriends - moving.Count,
            await KeptNoteDatesAsync(targetUserId, sourceUserId, cancellationToken));
    }

    /// <summary>
    /// In one transaction: locks both user rows; re-checks that the source is still a bot-only account owning the Discord login
    /// (<see cref="IsMergeableSourceAsync"/>), that the target still has no Discord login and has agreed to the current health-data
    /// consent, and that not both accounts have a journal key; locks the source's habits and their day rows (<see cref="LockHabitsAsync"/>)
    /// and builds the source's data document (<see cref="DataDocumentBuilder"/>);
    /// moves the Discord login, the rows the registry marks <see cref="UserData.MovesOnMerge"/> (push subscriptions and phones without a
    /// session join <paramref name="sessionId"/>, each kept at most at its per-user limit), the source's Discord reminder answer
    /// (<see cref="User.DiscordReminders"/>, <see cref="User.DiscordRemindersAskedAt"/>) when the target has none, and Fireside
    /// (<see cref="FiresideService.MergeFiresideAsync"/>); deletes the source; applies its document in <see cref="ApplyMode.Merge"/>
    /// (<see cref="DataApply"/>: ids kept, the target's settings kept with the seen tips combined, a day both hold combined, plain moods
    /// with the same label combined, the source's routines after the target's, no habit or routine limit); and gives the target a new
    /// security stamp. Returns <see cref="AccountMergeResult.JournalConflict"/>, <see cref="AccountMergeResult.ConsentRequired"/>,
    /// <see cref="AccountMergeResult.Conflict"/> or <see cref="AccountMergeResult.Invalid"/> without changes. On a merge it stops tracking
    /// every entity of the database context, since the merge writes past it, so reads later in the same scope see the merged account;
    /// the caller reschedules the target's reminders.
    /// </summary>
    public async Task<AccountMerge> MergeBotOnlyAccountAsync(Guid targetUserId, Guid sourceUserId, ulong discordUserId,
        Guid? sessionId = null, CancellationToken cancellationToken = default)
    {
        if (targetUserId == sourceUserId) return AccountMerge.Of(AccountMergeResult.Conflict);

        IReadOnlyList<DateOnly> keptNoteDates;
        await using (var transaction = await _db.Database.BeginTransactionAsync(cancellationToken))
        {
            await _db.Database.ExecuteSqlAsync(
                $"""SELECT 1 FROM "AspNetUsers" WHERE "Id" IN ({targetUserId}, {sourceUserId}) ORDER BY "Id" FOR UPDATE""",
                cancellationToken);
            if (!await _db.Users.AnyAsync(u => u.Id == targetUserId, cancellationToken)
                || await _db.UserLogins.AnyAsync(l => l.UserId == targetUserId && l.LoginProvider == DiscordLogin.Provider, cancellationToken)
                || !await IsMergeableSourceAsync(sourceUserId, discordUserId, cancellationToken))
                return AccountMerge.Of(AccountMergeResult.Conflict);
            if (!await _consent.HasHealthDataConsentAsync(targetUserId)) return AccountMerge.Of(AccountMergeResult.ConsentRequired);
            if (await _db.JournalKeys.CountAsync(k => k.UserId == targetUserId || k.UserId == sourceUserId, cancellationToken) == 2)
                return AccountMerge.Of(AccountMergeResult.JournalConflict);

            await LockHabitsAsync(sourceUserId, cancellationToken);
            var document = (await DataDocumentBuilder.BuildAsync(_db, sourceUserId, cancellationToken: cancellationToken))!;

            var key = DiscordLogin.Key(discordUserId);
            await _db.UserLogins
                .Where(l => l.LoginProvider == DiscordLogin.Provider && l.ProviderKey == key)
                .ExecuteUpdateAsync(s => s.SetProperty(l => l.UserId, targetUserId), cancellationToken);
            await UserRows.MoveAsync(_db, PlainMoves, sourceUserId, targetUserId, cancellationToken);
            await _db.PushSubscriptions
                .Where(s => s.UserId == sourceUserId)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.UserId, targetUserId).SetProperty(p => p.SessionId, p => p.SessionId ?? sessionId), cancellationToken);
            await _reminders.TrimPushSubscriptionsAsync(targetUserId, cancellationToken);
            await _db.ReminderPhones
                .Where(p => p.UserId == sourceUserId)
                .ExecuteUpdateAsync(s => s.SetProperty(p => p.UserId, targetUserId).SetProperty(p => p.SessionId, p => p.SessionId ?? sessionId), cancellationToken);
            await _reminders.TrimReminderPhonesAsync(targetUserId, cancellationToken);
            var reminderMessages = await _db.ReminderMessages.AsNoTracking().Where(m => m.UserId == sourceUserId).ToListAsync(cancellationToken);
            var pushReminders = await _db.PushReminders.AsNoTracking().Where(r => r.UserId == sourceUserId).ToListAsync(cancellationToken);
            var actionTokens = await _db.ReminderActionTokens.AsNoTracking().Where(t => t.UserId == sourceUserId).ToListAsync(cancellationToken);

            var source = await _db.Users.Where(u => u.Id == sourceUserId)
                .Select(u => new { u.DiscordReminders, u.DiscordRemindersAskedAt })
                .FirstAsync(cancellationToken);
            await _db.Users
                .Where(u => u.Id == targetUserId && u.DiscordReminders == null)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(u => u.DiscordReminders, source.DiscordReminders)
                    .SetProperty(u => u.DiscordRemindersAskedAt, source.DiscordRemindersAskedAt), cancellationToken);
            await _fireside.MergeFiresideAsync(targetUserId, sourceUserId, cancellationToken);

            await _db.Users.Where(u => u.Id == sourceUserId).ExecuteDeleteAsync(cancellationToken);

            var applied = await Apply.ApplyAsync(targetUserId, document, ApplyMode.Merge, cancellationToken);
            if (applied.Outcome != ApplyOutcome.Applied)
            {
                _db.ChangeTracker.Clear();
                return AccountMerge.Of(applied.Outcome == ApplyOutcome.Invalid ? AccountMergeResult.Invalid : AccountMergeResult.Conflict);
            }
            foreach (var row in reminderMessages) (row.Id, row.UserId) = (0, targetUserId);
            foreach (var row in pushReminders) (row.Id, row.UserId) = (0, targetUserId);
            foreach (var row in actionTokens) (row.Id, row.UserId) = (0, targetUserId);
            _db.ReminderMessages.AddRange(reminderMessages);
            _db.PushReminders.AddRange(pushReminders);
            _db.ReminderActionTokens.AddRange(actionTokens);
            await _db.SaveChangesAsync(cancellationToken);

            var securityStamp = Guid.NewGuid().ToString("N").ToUpperInvariant();
            var concurrencyStamp = Guid.NewGuid().ToString();
            await _db.Users
                .Where(u => u.Id == targetUserId)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(u => u.SecurityStamp, securityStamp)
                    .SetProperty(u => u.ConcurrencyStamp, concurrencyStamp), cancellationToken);

            await transaction.CommitAsync(cancellationToken);
            keptNoteDates = applied.KeptNoteDates;
        }

        _db.ChangeTracker.Clear();
        return new AccountMerge(AccountMergeResult.Merged, keptNoteDates);
    }

    /// <summary>
    /// Locks the habits of <paramref name="userId"/> and their day rows until the transaction ends, so a check-in from the bot (an insert,
    /// which takes a key-share lock on its habit, or a change to a day row) waits for the merge instead of landing between the document and
    /// the delete, where the delete would drop it unseen.
    /// </summary>
    private async Task LockHabitsAsync(Guid userId, CancellationToken cancellationToken)
    {
        await _db.Database.ExecuteSqlAsync($"""SELECT 1 FROM "Habits" WHERE "UserId" = {userId} FOR UPDATE""", cancellationToken);
        await _db.Database.ExecuteSqlAsync(
            $"""SELECT 1 FROM "HabitLogs" d JOIN "Habits" h ON h."Id" = d."HabitId" WHERE h."UserId" = {userId} FOR UPDATE OF d""", cancellationToken);
        await _db.Database.ExecuteSqlAsync(
            $"""SELECT 1 FROM "HabitSlips" d JOIN "Habits" h ON h."Id" = d."HabitId" WHERE h."UserId" = {userId} FOR UPDATE OF d""", cancellationToken);
        await _db.Database.ExecuteSqlAsync(
            $"""SELECT 1 FROM "MadeItDays" d JOIN "Habits" h ON h."Id" = d."HabitId" WHERE h."UserId" = {userId} FOR UPDATE OF d""", cancellationToken);
        await _db.Database.ExecuteSqlAsync(
            $"""SELECT 1 FROM "HabitNotes" d JOIN "Habits" h ON h."Id" = d."HabitId" WHERE h."UserId" = {userId} FOR UPDATE OF d""", cancellationToken);
    }

    /// <summary>The days, in order, on which both accounts have a journal entry that a merge would not join (<see cref="DataApply.KeepsTargetNote"/>).</summary>
    private async Task<List<DateOnly>> KeptNoteDatesAsync(Guid targetUserId, Guid sourceUserId, CancellationToken cancellationToken)
    {
        var sourceNotes = await _db.DayNotes.AsNoTracking().Where(n => n.UserId == sourceUserId).ToListAsync(cancellationToken);
        var dates = sourceNotes.Select(n => n.Date).ToList();
        var targetNotes = await _db.DayNotes.AsNoTracking().Where(n => n.UserId == targetUserId && dates.Contains(n.Date))
            .ToDictionaryAsync(n => n.Date, cancellationToken);
        return sourceNotes
            .Where(s => targetNotes.TryGetValue(s.Date, out var t) && DataApply.KeepsTargetNote(
                t.Text, DataApply.Cipher(t.CipherVersion, t.CipherIv, t.CipherText),
                s.Text, DataApply.Cipher(s.CipherVersion, s.CipherIv, s.CipherText), JournalLimits.TextLength))
            .Select(n => n.Date)
            .Order()
            .ToList();
    }

    /// <summary>Whether <paramref name="sourceUserId"/> is a bot-only account (no password, email or two-step sign-in) owning the Discord login of <paramref name="discordUserId"/>.</summary>
    private async Task<bool> IsMergeableSourceAsync(Guid sourceUserId, ulong discordUserId, CancellationToken cancellationToken)
        => await _db.Users.AnyAsync(u => u.Id == sourceUserId && u.PasswordHash == null && u.Email == null && !u.TwoFactorEnabled, cancellationToken)
           && await _habits.FindDiscordUserAsync(discordUserId, cancellationToken) == sourceUserId;
}
