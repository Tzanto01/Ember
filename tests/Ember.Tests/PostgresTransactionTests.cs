using System.Data.Common;
using System.Globalization;
using Ember.Core.Data;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>A failure late in a multi-statement service call must leave the database exactly as it was; run on Postgres, where the services lock rows.</summary>
[Collection("Postgres")]
public class PostgresTransactionTests(PostgresFixture postgres)
{
    private static readonly DateTimeOffset Now = new(2027, 1, 15, 12, 0, 0, TimeSpan.Zero);

    /// <summary>Throws on the first write that starts with <c>verb</c> and touches <c>table</c>, counting the writes that went through before it.</summary>
    private sealed class FailOnWrite : DbCommandInterceptor
    {
        private string? _verb;
        private string? _table;

        public int WritesBefore { get; private set; }
        public bool Fired { get; private set; }

        public void Arm(string verb, string table)
        {
            (_verb, _table, WritesBefore, Fired) = (verb, table, 0, false);
        }

        private void Check(DbCommand command)
        {
            if (_verb is null) return;
            var text = command.CommandText.TrimStart();
            if (!text.StartsWith("INSERT", StringComparison.Ordinal) && !text.StartsWith("UPDATE", StringComparison.Ordinal)
                && !text.StartsWith("DELETE", StringComparison.Ordinal))
                return;
            if (text.StartsWith(_verb, StringComparison.Ordinal) && text.Contains($"\"{_table}\"", StringComparison.Ordinal))
            {
                (_verb, Fired) = (null, true);
                throw new InvalidOperationException("injected failure");
            }
            WritesBefore++;
        }

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Check(command);
            return base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Check(command);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    /// <summary>
    /// Runs <c>action</c> once, before the first write that starts with <c>verb</c> and touches <c>table</c>, and lets that write go on when
    /// the action is done or after <see cref="BlockedAfter"/>, so an action that waits for the caller's locks doesn't hang it.
    /// </summary>
    private sealed class BeforeWrite : DbCommandInterceptor
    {
        public static readonly TimeSpan BlockedAfter = TimeSpan.FromSeconds(2);

        private (string Verb, string Table, Func<Task> Action)? _armed;

        public Task? Running { get; private set; }

        public bool Blocked { get; private set; }

        public void Arm(string verb, string table, Func<Task> action) => _armed = (verb, table, action);

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (_armed is { } armed && command.CommandText.TrimStart().StartsWith(armed.Verb, StringComparison.Ordinal)
                && command.CommandText.Contains($"\"{armed.Table}\"", StringComparison.Ordinal))
            {
                _armed = null;
                Running = Task.Run(armed.Action, CancellationToken.None);
                await Task.WhenAny(Running, Task.Delay(BlockedAfter, cancellationToken));
                Blocked = !Running.IsCompleted;
            }
            return await base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    private async Task<(IntegrationTestHost Host, FailOnWrite Failure)> HostAsync()
    {
        var failure = new FailOnWrite();
        var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now), configureDb: o => o.AddInterceptors(failure),
            postgresConnectionString: await postgres.CreateDatabaseAsync());
        return (host, failure);
    }

    /// <summary>Every row of every mapped table as text, so any change to any column of any table shows.</summary>
    private static Task<Dictionary<string, List<string>>> SnapshotAsync(IntegrationTestHost host)
        => host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var connection = db.Database.GetDbConnection();
            await connection.OpenAsync();
            var snapshot = new Dictionary<string, List<string>>();
            foreach (var table in db.Model.GetEntityTypes().Select(t => t.GetTableName()!).Distinct().Order())
            {
                await using var command = connection.CreateCommand();
                command.CommandText = $"SELECT * FROM \"{table}\"";
                await using var reader = await command.ExecuteReaderAsync();
                var rows = new List<string>();
                while (await reader.ReadAsync())
                    rows.Add(string.Join("|", Enumerable.Range(0, reader.FieldCount).Select(i => reader.GetValue(i) switch
                    {
                        DBNull => "null",
                        byte[] bytes => Convert.ToHexString(bytes),
                        var value => Convert.ToString(value, CultureInfo.InvariantCulture) ?? "",
                    })));
                snapshot[table] = rows.Order().ToList();
            }
            return snapshot;
        });

    private static async Task AssertRolledBackAsync(IntegrationTestHost host, FailOnWrite failure, Dictionary<string, List<string>> before, Func<Task> operation)
    {
        await operation.Should().ThrowAsync<Exception>();

        failure.Fired.Should().BeTrue("the failure must be injected at the late write");
        failure.WritesBefore.Should().BeGreaterThan(0, "earlier writes already ran, so the rollback has something to undo");
        (await SnapshotAsync(host)).Should().BeEquivalentTo(before);
    }

    private static Task SeedAsync(IntegrationTestHost host, Action<EmberDbContext> seed)
        => host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            seed(db);
            await db.SaveChangesAsync();
        });

    private static User Consented(User user)
    {
        user.HealthDataConsentAt = Now.UtcDateTime.AddDays(-30);
        user.ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion;
        return user;
    }

    [DockerFact]
    public async Task Merge_failing_when_the_source_account_is_deleted_leaves_both_accounts_untouched()
    {
        var (host, failure) = await HostAsync();
        await using var _ = host;
        var source = Consented(new User { Id = TestUsers.Id(5), Logins = TestUsers.Discord(5), Settings = new() { Timezone = "UTC" } });
        var sourceHabit = new Habit { Name = "Walk", CreatedAt = Now.UtcDateTime.AddDays(-20) };
        sourceHabit.Logs.Add(new HabitLog { Date = new DateOnly(2027, 1, 10), Completed = true, Count = 1 });
        source.Habits.Add(sourceHabit);
        source.Routines.Add(new Routine { Name = "Morning" });
        source.DayMarks.Add(new DayMark { Date = new DateOnly(2027, 1, 11) });
        source.DayNotes.Add(new DayNote { Date = new DateOnly(2027, 1, 12), Text = "Fine" });
        source.Moods.Add(new Mood { Label = "Calm" });
        var target = Consented(new User { Id = TestUsers.Id(6), UserName = "web@example.test", NormalizedUserName = "WEB@EXAMPLE.TEST", Email = "web@example.test" });
        target.Habits.Add(new Habit { Name = "Read", CreatedAt = Now.UtcDateTime.AddDays(-20) });
        await SeedAsync(host, db => db.Users.AddRange(source, target));
        var before = await SnapshotAsync(host);
        failure.Arm("DELETE", "AspNetUsers");

        await AssertRolledBackAsync(host, failure, before, () => host.WithScopeAsync(sp =>
            sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TestUsers.Id(6), TestUsers.Id(5), 5)));
    }

    [DockerFact]
    public async Task A_bot_check_in_during_a_merge_waits_for_it_and_is_never_lost_unseen()
    {
        var race = new BeforeWrite();
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now),
            configureDb: o => o.AddInterceptors(race), postgresConnectionString: await postgres.CreateDatabaseAsync());
        var today = DateOnly.FromDateTime(Now.UtcDateTime);
        var source = Consented(new User { Id = TestUsers.Id(5), Logins = TestUsers.Discord(5), Settings = new() { Timezone = "UTC" } });
        var walk = new Habit { Name = "Walk", TimesPerDay = 2, CreatedAt = Now.UtcDateTime.AddDays(-20) };
        walk.Logs.Add(new HabitLog { Date = today.AddDays(-1), Count = 1 });
        source.Habits.Add(walk);
        var target = Consented(new User { Id = TestUsers.Id(6), UserName = "web@example.test", NormalizedUserName = "WEB@EXAMPLE.TEST", Email = "web@example.test" });
        await SeedAsync(host, db => db.Users.AddRange(source, target));
        var checkIns = new List<Task<DayEditResult>>();
        race.Arm("UPDATE", "AspNetUserLogins", () =>
        {
            Task<DayEditResult> CheckIn(DateOnly date)
                => host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().AddCheckInAsync(TestUsers.Id(5), walk.Id, date));
            checkIns.AddRange([CheckIn(today), CheckIn(today.AddDays(-1))]);
            return Task.WhenAll(checkIns);
        });

        var merge = await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TestUsers.Id(6), TestUsers.Id(5), 5));
        await race.Running!.ContinueWith(_ => { });

        merge.Result.Should().Be(AccountMergeResult.Merged);
        var counts = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().HabitLogs
            .Where(l => l.HabitId == walk.Id).ToDictionaryAsync(l => l.Date, l => l.Count));
        if (checkIns[0].IsCompletedSuccessfully) counts.GetValueOrDefault(today).Should().Be(1, "a check-in saved today must not be lost");
        if (checkIns[1].IsCompletedSuccessfully) counts[today.AddDays(-1)].Should().Be(2, "a second check-in saved yesterday must not be lost");
        race.Blocked.Should().BeTrue("the check-ins wait for the merge's locks");
    }

    [DockerFact]
    public async Task Merge_failing_while_applying_the_sources_document_after_deleting_the_source_leaves_both_accounts_untouched()
    {
        var (host, failure) = await HostAsync();
        await using var _ = host;
        var target = Consented(new User { Id = TestUsers.Id(6), UserName = "web@example.test", NormalizedUserName = "WEB@EXAMPLE.TEST", Email = "web@example.test" });
        target.Habits.Add(new Habit { Name = "Read", CreatedAt = Now.UtcDateTime.AddDays(-20) });
        await SeedAsync(host, db => db.Users.AddRange(DataApplyTests.FilledSource(), target));
        var before = await SnapshotAsync(host);
        failure.Arm("INSERT", "HabitLogs");

        await AssertRolledBackAsync(host, failure, before, () => host.WithScopeAsync(sp =>
            sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TestUsers.Id(6), TestUsers.Id(5), 5)));
    }

    [DockerFact]
    public async Task Merge_failing_while_moving_the_sources_Fireside_friends_leaves_both_accounts_and_the_friendship_untouched()
    {
        var (host, failure) = await HostAsync();
        await using var _ = host;
        var source = Consented(new User { Id = TestUsers.Id(5), Logins = TestUsers.Discord(5), Settings = new() { Timezone = "UTC" }, FiresideEnabled = true, FiresideName = "Bo" });
        source.Habits.Add(new Habit { Name = "Walk", CreatedAt = Now.UtcDateTime.AddDays(-20) });
        var target = Consented(new User { Id = TestUsers.Id(6), UserName = "web@example.test", NormalizedUserName = "WEB@EXAMPLE.TEST", Email = "web@example.test" });
        var friend = new User { Id = TestUsers.Id(30), Logins = TestUsers.Discord(30), Settings = new() { Timezone = "UTC" }, FiresideEnabled = true, FiresideName = "Kit" };
        await SeedAsync(host, db =>
        {
            db.Users.AddRange(source, target, friend);
            db.FiresideLinks.AddRange(
                new FiresideLink { OwnerId = source.Id, FriendId = friend.Id, KnownName = "Kit", CreatedAt = Now.UtcDateTime.AddDays(-3) },
                new FiresideLink { OwnerId = friend.Id, FriendId = source.Id, KnownName = "Bo", CreatedAt = Now.UtcDateTime.AddDays(-3) });
            db.Warmth.Add(new Warmth { FromUserId = friend.Id, ToUserId = source.Id, Message = "hug", SentAtUtc = Now.UtcDateTime.AddDays(-1) });
        });
        var before = await SnapshotAsync(host);
        failure.Arm("UPDATE", "FiresideLinks");

        await AssertRolledBackAsync(host, failure, before, () => host.WithScopeAsync(sp =>
            sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TestUsers.Id(6), TestUsers.Id(5), 5)));
    }

    [DockerFact]
    public async Task Import_failing_on_the_final_settings_update_leaves_the_account_empty()
    {
        var (host, failure) = await HostAsync();
        await using var _ = host;
        await SeedAsync(host, db => db.Users.Add(Consented(new User { Id = TestUsers.Id(7), Logins = TestUsers.Discord(7), Settings = new() { Timezone = "UTC" } })));
        var before = await SnapshotAsync(host);
        var document = DataDocumentBuilder.Build(DataApplyTests.FilledSource(), forDiscord: false, [], []);
        failure.Arm("UPDATE", "AspNetUsers");

        await AssertRolledBackAsync(host, failure, before,
            () => host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().ImportAsync(TestUsers.Id(7), document)));
    }

    [DockerFact]
    public async Task Turning_the_private_journal_off_for_good_failing_at_the_last_delete_keeps_key_notes_moods_and_helps()
    {
        var (host, failure) = await HostAsync();
        await using var _ = host;
        var user = Consented(new User { Id = TestUsers.Id(8), Logins = TestUsers.Discord(8), Settings = new() { Timezone = "UTC" } });
        var habit = new Habit { Name = "Walk", CreatedAt = Now.UtcDateTime.AddDays(-5) };
        habit.Notes.Add(new HabitNote { Date = new DateOnly(2027, 1, 10), CipherVersion = 1, CipherIv = "aXY=", CipherText = "Y3Q=" });
        user.Habits.Add(habit);
        user.DayNotes.Add(new DayNote { Date = new DateOnly(2027, 1, 12), CipherVersion = 1, CipherIv = "aXY=", CipherText = "Y3Q=" });
        user.Moods.Add(new Mood { CipherVersion = 1, CipherIv = "aXY=", CipherText = "Y3Q=" });
        user.JournalKey = new JournalKey { Version = 2, TurningOff = true, PassphraseSalt = "cw==", PassphraseIv = "aXY=", PassphraseWrapped = "d3I=", RecoverySalt = "cw==", RecoveryIv = "aXY=", RecoveryWrapped = "d3I=" };
        user.Helps = new UserHelps { Encrypted = "aGVscHM=", Version = 1, UpdatedAt = Now.UtcDateTime };
        await SeedAsync(host, db => db.Users.Add(user));
        var before = await SnapshotAsync(host);
        failure.Arm("DELETE", "UserHelps");

        await AssertRolledBackAsync(host, failure, before, () => host.WithScopeAsync(sp =>
            sp.GetRequiredService<JournalService>().DeleteJournalKeyAsync(TestUsers.Id(8), discardEncrypted: true)));
    }

    [DockerFact]
    public async Task Fireside_join_failing_when_the_friendship_is_stored_keeps_the_code_and_creates_no_link()
    {
        var (host, failure) = await HostAsync();
        await using var _ = host;
        await SeedAsync(host, db => db.Users.AddRange(
            new User { Id = TestUsers.Id(10), Logins = TestUsers.Discord(10), Settings = new() { Timezone = "UTC" }, FiresideEnabled = true, FiresideName = "Rae" },
            new User { Id = TestUsers.Id(20), Logins = TestUsers.Discord(20), Settings = new() { Timezone = "UTC" }, FiresideEnabled = true, FiresideName = "Sam" }));
        var code = await host.WithScopeAsync(sp => sp.GetRequiredService<FiresideService>().CreateCodeAsync(TestUsers.Id(10)));
        var before = await SnapshotAsync(host);
        failure.Arm("INSERT", "FiresideLinks");

        await AssertRolledBackAsync(host, failure, before, () => host.WithScopeAsync(sp =>
            sp.GetRequiredService<FiresideService>().JoinAsync(TestUsers.Id(20), code!.Code)));
    }
}
