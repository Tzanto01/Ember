using System.Globalization;
using Ember.Bot;
using Ember.Core.Data;
using Ember.Core.Data.Migrations;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Postgres")]
public class PostgresMigrationTests(PostgresFixture postgres)
{
    [DockerFact]
    public async Task InitializeAsync_AppliesAllMigrationsAndMatchesModel()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        using var host = AppHost.CreateHostBuilder([], new EmberHostOptions
        {
            IncludeDiscordGateway = false,
            ConfigureDbContext = (options, _) => options.UseNpgsql(connectionString)
        }).Build();

        await AppHost.InitializeAsync(host);

        Guid habitId;
        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EmberDbContext>();
            (await db.Database.GetPendingMigrationsAsync()).Should().BeEmpty();
            db.Database.HasPendingModelChanges().Should().BeFalse();

            var sp = scope.ServiceProvider;
            var service = sp.GetRequiredService<HabitService>();
            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 4242));
            var habit = (await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, 4242), "Stretch", new TimeOnly(7, 30))).Habit!;
            habitId = habit.Id;
            (await service.CheckInAsync(await TestUsers.UserIdAsync(sp, 4242), habitId, await sp.GetRequiredService<UserSettingsService>().GetLocalTodayAsync(await TestUsers.UserIdAsync(sp, 4242)), completed: true, guildId: 99))
                .Should().Be(DayEditResult.Saved);
        }

        await using (var scope = host.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<EmberDbContext>();
            var stored = await db.Habits.Include(h => h.User).ThenInclude(u => u.Logins).Include(h => h.Logs).SingleAsync(h => h.Id == habitId);

            stored.User.DiscordId().Should().Be(4242UL);
            stored.Name.Should().Be("Stretch");
            stored.ReminderTime.Should().Be(new TimeOnly(7, 30));
            stored.Logs.Should().ContainSingle(l => l.Completed && l.GuildId == 99);
        }
    }

    [DockerFact]
    public async Task FeaturesV16Migration_KeepsHabitsAndLogs_AndCountsCompletedDaysOnce()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261102120000_AddUserTheme");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"LeaderboardOptIn\", \"DmFailureCount\", " +
            "\"EmailConfirmed\", \"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\") " +
            "VALUES ('00000000-0000-0000-0000-000000000001', 'Europe/Berlin', 1, TRUE, 0, FALSE, FALSE, FALSE, FALSE, 0);" +
            "INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"CreatedAt\", \"FrequencyType\", \"WeeklyTarget\", \"ReminderChannels\") VALUES " +
            "(1, '00000000-0000-0000-0000-000000000001', 'Stretch', now(), 0, NULL, 1), " +
            "(2, '00000000-0000-0000-0000-000000000001', 'Read', now(), 1, 3, 1);" +
            "INSERT INTO \"HabitLogs\" (\"HabitId\", \"Date\", \"Completed\") VALUES " +
            "(1, '2026-10-01', TRUE), (1, '2026-10-02', FALSE), (2, '2026-10-01', TRUE)");

        await migrator.MigrateAsync();

        var habits = await db.Habits.AsNoTracking().Include(h => h.Logs).OrderBy(h => h.Id).ToListAsync();
        habits.Select(h => h.FrequencyType).Should().Equal(FrequencyType.Daily, FrequencyType.Weekly);
        habits[1].WeeklyTarget.Should().Be(3);
        habits.Should().OnlyContain(h => h.TimesPerDay == 1 && h.Days == null && h.RoutineId == null);
        habits[0].Logs.OrderBy(l => l.Date).Select(l => (l.Completed, l.Count)).Should().Equal((true, 1), (false, 0));
        habits[1].Logs.Should().ContainSingle(l => l.Completed && l.Count == 1);
    }

    [DockerFact]
    public async Task PausedFromMigration_StartsRunningPausesOnTheMigrationDate_AndEmptiesEndedPauses()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261013073035_AddDayMarks");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Users\" (\"DiscordUserId\", \"Timezone\", \"GraceDaysPerWeek\", \"LeaderboardOptIn\") VALUES (1, 'UTC', 1, FALSE);" +
            "INSERT INTO \"Habits\" (\"UserId\", \"Name\", \"CreatedAt\", \"FrequencyType\", \"PausedUntil\") VALUES " +
            "(1, 'Paused', now(), 0, '2999-01-01'), (1, 'Ended', now(), 0, '2020-01-10'), (1, 'Active', now(), 0, NULL)");

        var before = await CurrentDateAsync(db);
        await migrator.MigrateAsync();
        var after = await CurrentDateAsync(db);

        var habits = await db.Habits.AsNoTracking().OrderBy(h => h.Name).ToListAsync();
        habits.Select(h => h.Name).Should().Equal("Active", "Ended", "Paused");
        habits[0].PausedFrom.Should().BeNull();
        habits[1].PausedFrom.Should().Be(new DateOnly(2020, 1, 11));
        habits[1].PausedUntil.Should().Be(new DateOnly(2020, 1, 10));
        HabitRules.IsPausedOn(habits[1], new DateOnly(2020, 1, 1)).Should().BeFalse("an ended pause no longer hides earlier history");
        habits[2].PausedFrom.Should().NotBeNull();
        habits[2].PausedFrom!.Value.Should().BeOnOrAfter(before).And.BeOnOrBefore(after);
    }

    [DockerFact]
    public async Task HabitReminderTimesMigration_CarriesEachReminderTimeOver()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261111163159_PushSubscriptionSession");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\") " +
            "VALUES ('00000000-0000-0000-0000-000000000001', 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0);" +
            "INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"ReminderTime\", \"CreatedAt\", \"FrequencyType\", \"ReminderChannels\", \"RoutinePosition\") VALUES " +
            "(1, '00000000-0000-0000-0000-000000000001', 'Stretch', '07:30', now(), 0, 1, 0), " +
            "(2, '00000000-0000-0000-0000-000000000001', 'Read', NULL, now(), 0, 1, 0)");

        await migrator.MigrateAsync();

        var habits = await db.Habits.AsNoTracking().OrderBy(h => h.Id).ToListAsync();
        habits[0].ReminderTimes.Should().Equal(new TimeOnly(7, 30));
        habits[1].ReminderTimes.Should().BeEmpty();
    }

    [DockerFact]
    public async Task MultiDeviceRemindersMigration_StartsEverythingEverywhere_KeepsTodaysDiscordUsersAsYes_AndGoesBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261112001345_AddFeedback");
        string Id(int n) => $"'00000000-0000-0000-0000-00000000000{n}'";
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\") VALUES " +
            string.Join(", ", Enumerable.Range(1, 4).Select(n => $"({Id(n)}, 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0)")) + ";" +
            "INSERT INTO \"AspNetUserLogins\" (\"LoginProvider\", \"ProviderKey\", \"ProviderDisplayName\", \"UserId\") VALUES " +
            $"('Discord', '101', 'Discord', {Id(1)}), ('Discord', '102', 'Discord', {Id(2)}), ('Discord', '103', 'Discord', {Id(3)});" +
            "INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"ReminderTimes\", \"CreatedAt\", \"FrequencyType\", \"ReminderChannels\", \"RoutinePosition\") VALUES " +
            $"(1, {Id(1)}, 'Stretch', ARRAY['07:30'::time], now(), 0, 3, 0), " +
            $"(2, {Id(2)}, 'Read', ARRAY[]::time[], now(), 0, 1, 0), " +
            $"(3, {Id(4)}, 'Walk', ARRAY['09:00'::time], now(), 0, 1, 0);" +
            "INSERT INTO \"Routines\" (\"Id\", \"UserId\", \"Name\", \"ReminderTime\", \"CreatedAt\", \"ReminderChannels\") VALUES " +
            $"(1, {Id(2)}, 'Evening', '21:00', now(), 2), (2, {Id(3)}, 'Morning', '07:00', now(), 1);" +
            "INSERT INTO \"PushSubscriptions\" (\"UserId\", \"Endpoint\", \"P256dh\", \"Auth\", \"CreatedAt\") VALUES " +
            $"({Id(1)}, 'https://fcm.googleapis.com/fcm/send/a', 'k', 'a', now())");

        await migrator.MigrateAsync();

        (await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.DiscordReminders).ToListAsync()).Should().Equal(true, null, true, null);
        (await db.Habits.AsNoTracking().ToListAsync()).Should().OnlyContain(h => h.ReminderExclusions.Count == 0);
        (await db.Routines.AsNoTracking().ToListAsync()).Should().OnlyContain(r => r.ReminderExclusions.Count == 0);
        (await db.PushSubscriptions.AsNoTracking().SingleAsync()).Should().Match<Ember.Core.Models.PushSubscription>(s => s.Enabled && s.Label == null);

        await db.Habits.Where(h => h.Id == TestIds.Habit(1)).ExecuteUpdateAsync(s => s.SetProperty(h => h.ReminderExclusions, new List<string> { "discord" }));
        await db.Database.ExecuteSqlRawAsync(
            $"INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"ReminderTimes\", \"CreatedAt\", \"FrequencyType\", \"RoutinePosition\") VALUES ('{TestIds.Habit(4)}', {Id(1)}, 'Water', ARRAY[]::time[], now(), 0, 0);" +
            $"INSERT INTO \"ReminderPhones\" (\"UserId\", \"InstallId\", \"Label\", \"Enabled\", \"CreatedAt\") VALUES ({Id(1)}, 'install-0000000001', 'Pixel 8', TRUE, now());" +
            $"INSERT INTO \"PushReminders\" (\"UserId\", \"HabitId\", \"Date\") VALUES ({Id(1)}, '{TestIds.Habit(4)}', '2027-01-15')");

        await migrator.MigrateAsync("20261112001345_AddFeedback");

        (await db.Database.SqlQueryRaw<int>("SELECT \"ReminderChannels\" AS \"Value\" FROM \"Habits\" ORDER BY \"Id\"").ToListAsync())
            .Should().Equal(6, 6, 6, 7);
        (await db.Database.SqlQueryRaw<int>("SELECT \"ReminderChannels\" AS \"Value\" FROM \"Routines\" ORDER BY \"Id\"").ToListAsync())
            .Should().Equal(6, 7);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.tables WHERE table_name IN ('ReminderPhones', 'PushReminders')").ToListAsync())
            .Should().Equal(0);
    }

    [DockerFact]
    public async Task FeedbackTitleMigration_GivesEachExistingReportATitleFromItsFirstLine()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261112001345_AddFeedback");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Feedback\" (\"Platform\", \"Text\", \"CreatedAt\") VALUES " +
            "('web', E'Dark mode please\r\nIt hurts my eyes at night', now()), " +
            "('android', E'one line', now()), " +
            "('web', repeat('x', 150), now())");

        await migrator.MigrateAsync();

        var stored = await db.Feedback.AsNoTracking().OrderBy(f => f.Id).ToListAsync();
        stored.Select(f => f.Title).Should().Equal("Dark mode please", "one line", new string('x', 100));
        stored.Select(f => f.Text).Should().Equal("Dark mode please\r\nIt hurts my eyes at night", "one line", new string('x', 150));
    }

    [DockerFact]
    public async Task ShowStreaksMigration_KeepsStreaksOnForExistingAccounts_NewAccountsStartWithThemOff()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261112101409_AddFeedbackTitleAndImages");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\") " +
            "VALUES ('00000000-0000-0000-0000-000000000001', 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0)");

        await migrator.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\") " +
            "VALUES ('00000000-0000-0000-0000-000000000002', 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0)");

        (await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.Settings.ShowStreaks).ToListAsync()).Should().Equal(true, false);

        await migrator.MigrateAsync("20261112101409_AddFeedbackTitleAndImages");
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.columns WHERE column_name = 'ShowStreaks'").ToListAsync())
            .Should().Equal(0);
    }

    [DockerFact]
    public async Task LanguageCalmModeAndHelpsMigration_GivesExistingAccountsEnglishAndCalmModeOff_AndGoesBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261113125055_AddShowStreaks";

        await migrator.MigrateAsync(previous);
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\") " +
            "VALUES ('00000000-0000-0000-0000-000000000001', 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0)");

        await migrator.MigrateAsync();
        var user = await db.Users.AsNoTracking().SingleAsync();
        (user.Settings.Language, user.Settings.CalmMode).Should().Be(("en", false));
        db.UserHelps.Add(new UserHelps { UserId = user.Id, Encrypted = "ciphertext", Version = 1, UpdatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();

        await migrator.MigrateAsync(previous);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.columns " +
            "WHERE table_name = 'AspNetUsers' AND column_name IN ('Language', 'CalmMode')").ToListAsync()).Should().Equal(0);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.tables WHERE table_name = 'UserHelps'")
            .ToListAsync()).Should().Equal(0);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM \"AspNetUsers\"").ToListAsync()).Should().Equal(1);
    }

    [DockerFact]
    public async Task TipsSeenMigration_MarksStreaksSeenForExistingAccounts_NewAccountsStartEmpty_AndGoesBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261113152127_AddLanguageCalmModeAndHelps";
        const string insert =
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\", " +
            "\"ShowStreaks\", \"Language\", \"CalmMode\") VALUES ({0}, 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0, FALSE, 'en', FALSE)";

        await migrator.MigrateAsync(previous);
        await db.Database.ExecuteSqlRawAsync(insert, Guid.Parse("00000000-0000-0000-0000-000000000001"));

        await migrator.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync(insert, Guid.Parse("00000000-0000-0000-0000-000000000002"));
        db.Users.Add(new User { Id = Guid.Parse("00000000-0000-0000-0000-000000000003") });
        await db.SaveChangesAsync();

        (await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.Settings.TipsSeen).ToListAsync())
            .Should().BeEquivalentTo(new List<string>[] { ["streaks"], [], [] }, o => o.WithStrictOrdering());

        await migrator.MigrateAsync(previous);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.columns " +
            "WHERE table_name = 'AspNetUsers' AND column_name = 'TipsSeen'").ToListAsync()).Should().Equal(0);
    }

    [DockerFact]
    public async Task FeedbackStatusMigration_MarksResolvedReportsReleased_OthersOpen()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261114114442_AddTipsSeen");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Feedback\" (\"Platform\", \"Title\", \"Text\", \"CreatedAt\", \"ResolvedAt\") VALUES " +
            "('web', 'handled', 'handled', now(), now()), ('web', 'pending', 'pending', now(), NULL)");

        await migrator.MigrateAsync("20261114234929_AddFeedbackStatus");

        (await db.Database.SqlQueryRaw<string>("SELECT \"Status\" AS \"Value\" FROM \"Feedback\" ORDER BY \"Id\"").ToListAsync())
            .Should().Equal("released", "open");
    }

    [DockerFact]
    public async Task FeedbackIntakeMigration_CountsTheReportsOfTheLast24HoursWithTheirPictureBytes()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        await db.GetService<IMigrator>().MigrateAsync("20261121062801_AddCheckInSkipped");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO "Feedback" ("Id", "Platform", "Title", "Text", "CreatedAt") VALUES
                (1, 'web', 'today', 'today', now() - interval '2 hours'), (2, 'web', 'plain', 'plain', now() - interval '3 hours'),
                (3, 'web', 'older', 'older', now() - interval '25 hours');
            INSERT INTO "FeedbackImages" ("Id", "FeedbackId", "ContentType", "Size", "Data") VALUES
                (gen_random_uuid(), 1, 'image/png', 3, '\x010203'), (gen_random_uuid(), 1, 'image/png', 2, '\x0102'),
                (gen_random_uuid(), 3, 'image/png', 1, '\x01');
            """);

        await db.GetService<IMigrator>().MigrateAsync();

        (await db.FeedbackIntake.AsNoTracking().OrderByDescending(i => i.CreatedAt).Select(i => i.ImageBytes).ToListAsync()).Should().Equal(5, 0);
    }

    [DockerFact]
    public async Task DroppingTheFeedbackBoardColumns_KeepsEveryReportItsPicturesAndItsOutboxRow_InEveryDeliveryState()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        await db.GetService<IMigrator>().MigrateAsync("20261121062801_AddCheckInSkipped");
        await db.Database.ExecuteSqlRawAsync("""
            INSERT INTO "AspNetUsers" ("Id", "Timezone", "GraceDaysPerWeek", "DmFailureCount", "EmailConfirmed", "PhoneNumberConfirmed",
                "TwoFactorEnabled", "LockoutEnabled", "AccessFailedCount")
            VALUES ('00000000-0000-0000-0000-000000000001', 'UTC', 1, 0, FALSE, FALSE, FALSE, FALSE, 0);
            INSERT INTO "LookoutUserRefs" ("Ref", "UserId", "CreatedAt") VALUES ('synthetic-ref-1', '00000000-0000-0000-0000-000000000001', now());
            INSERT INTO "Feedback" ("Id", "UserId", "Platform", "Version", "Title", "Text", "CreatedAt", "Status", "ResolvedAt", "DigestedAt") VALUES
                (1, '00000000-0000-0000-0000-000000000001', 'web', '1.0', 'linked sent', 'a', now() - interval '40 days', 'released', now() - interval '35 days', now()),
                (2, '00000000-0000-0000-0000-000000000001', 'android', NULL, 'linked unsent', 'b', now() - interval '2 days', 'open', NULL, NULL),
                (3, NULL, 'discord', NULL, 'anonymous sent', 'c', now() - interval '3 days', 'planned', NULL, now()),
                (4, NULL, 'web', '1.0', 'anonymous parked', 'd', now() - interval '4 days', 'declined', now(), now()),
                (5, NULL, 'web', '1.0', 'never queued', 'e', now() - interval '1 hour', 'implemented', NULL, now());
            INSERT INTO "FeedbackImages" ("Id", "FeedbackId", "ContentType", "Size", "Data")
                SELECT gen_random_uuid(), id, 'image/png', 3, '\x010203' FROM generate_series(1, 5) id;
            INSERT INTO "LookoutOutbox" ("Kind", "Key", "FeedbackId", "UserRef", "CreatedAt", "SentAt", "ParkedAt", "ParkedStatus") VALUES
                ('ticket', 'key-1', 1, 'synthetic-ref-1', now(), now(), NULL, NULL), ('ticket', 'key-2', 2, 'synthetic-ref-1', now(), NULL, NULL, NULL),
                ('ticket', 'key-3', 3, NULL, now(), now(), NULL, NULL), ('ticket', 'key-4', 4, NULL, now(), NULL, now(), 400),
                ('user-delete', NULL, NULL, 'synthetic-ref-0', now(), NULL, NULL, NULL);
            """);

        await db.GetService<IMigrator>().MigrateAsync();

        (await db.Feedback.AsNoTracking().OrderBy(f => f.Id).Select(f => new { f.Title, f.Text, f.Platform, Linked = f.UserId != null, Pictures = f.Images.Count }).ToListAsync())
            .Select(f => (f.Title, f.Text, f.Platform, f.Linked, f.Pictures)).Should().Equal(
                ("linked sent", "a", "web", true, 1), ("linked unsent", "b", "android", true, 1), ("anonymous sent", "c", "discord", false, 1),
                ("anonymous parked", "d", "web", false, 1), ("never queued", "e", "web", false, 1));
        (await db.LookoutOutbox.AsNoTracking().OrderBy(o => o.Id).ToListAsync())
            .Select(o => (o.Key, o.FeedbackId, o.UserRef, Sent: o.SentAt != null, o.ParkedStatus)).Should().Equal(
                ("key-1", 1, "synthetic-ref-1", true, null), ("key-2", 2, "synthetic-ref-1", false, null), ("key-3", 3, null, true, null),
                ("key-4", 4, null, false, 400), (null, null, "synthetic-ref-0", false, null));
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.columns " +
            "WHERE table_name = 'Feedback' AND column_name IN ('Status', 'ResolvedAt', 'DigestedAt')").ToListAsync()).Should().Equal(0);
    }

    [DockerFact]
    public async Task RoutinePositionMigration_NumbersEachUsersRoutinesOldestFirst()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261118120000_AddPushShowNames");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\") VALUES " +
            "('00000000-0000-0000-0000-000000000001', 'UTC', 1, 0, FALSE, FALSE, FALSE, FALSE, 0), " +
            "('00000000-0000-0000-0000-000000000002', 'UTC', 1, 0, FALSE, FALSE, FALSE, FALSE, 0);" +
            "INSERT INTO \"Routines\" (\"Id\", \"UserId\", \"Name\", \"CreatedAt\", \"ReminderExclusions\") VALUES " +
            "(1, '00000000-0000-0000-0000-000000000001', 'Newest', '2026-11-03', ARRAY[]::text[]), " +
            "(2, '00000000-0000-0000-0000-000000000002', 'Other', '2026-11-02', ARRAY[]::text[]), " +
            "(3, '00000000-0000-0000-0000-000000000001', 'Oldest', '2026-11-01', ARRAY[]::text[]), " +
            "(4, '00000000-0000-0000-0000-000000000001', 'Middle', '2026-11-02', ARRAY[]::text[])");

        await migrator.MigrateAsync();

        (await db.Routines.AsNoTracking().OrderBy(r => r.Name).Select(r => r.Name + " " + r.Position).ToListAsync())
            .Should().Equal("Middle 1", "Newest 2", "Oldest 0", "Other 0");
    }

    [DockerFact]
    public async Task ConsentWithdrawalMigration_WithdrawsOnlyUsersWithHealthDataWhoNeverAgreed_AndTurnsFiresideOffForEveryone()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261119070014_AddWidgetKey");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"HealthDataConsentAt\", \"ConsentPolicyVersion\") VALUES " +
            "('00000000-0000-0000-0000-000000000001', 'UTC', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, NULL, NULL), " +
            "('00000000-0000-0000-0000-000000000002', 'UTC', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, NULL, NULL), " +
            "('00000000-0000-0000-0000-000000000003', 'UTC', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, '2026-11-01', '2026-11');" +
            "INSERT INTO \"DayMarks\" (\"UserId\", \"Date\", \"Kind\") VALUES " +
            "('00000000-0000-0000-0000-000000000001', '2026-11-10', 0), ('00000000-0000-0000-0000-000000000003', '2026-11-10', 0);" +
            "UPDATE \"AspNetUsers\" SET \"FiresideEnabled\" = TRUE, \"FiresideName\" = 'Fi', \"WarmthAskUntilUtc\" = now() + interval '1 hour' " +
            "WHERE \"Id\" IN ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');" +
            "INSERT INTO \"FiresideLinks\" (\"OwnerId\", \"FriendId\", \"Muted\", \"ShareFlame\", \"KnownName\", \"JoinedViaMyCode\", \"JoinNotifyPending\", \"CreatedAt\") VALUES " +
            "('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', FALSE, TRUE, 'Fi', FALSE, FALSE, now()), " +
            "('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', FALSE, TRUE, 'Fi', TRUE, FALSE, now());" +
            "INSERT INTO \"Warmth\" (\"FromUserId\", \"ToUserId\", \"Message\", \"SentAtUtc\", \"NotifyPending\") VALUES " +
            "('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'thinking', now(), FALSE);" +
            "INSERT INTO \"FiresideCodes\" (\"UserId\", \"CodeHash\", \"ExpiresAtUtc\") VALUES " +
            "('00000000-0000-0000-0000-000000000001', 'hash', now() + interval '30 minutes')");

        await migrator.MigrateAsync();

        var withdrawn = await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.ConsentWithdrawnAt).ToListAsync();
        withdrawn[0].Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromMinutes(5));
        withdrawn.Skip(1).Should().OnlyContain(w => w == null).And.HaveCount(2);
        (await db.Users.AsNoTracking().AnyAsync(u => u.FiresideEnabled || u.WarmthAskUntilUtc != null)).Should().BeFalse();
        (await db.FiresideLinks.CountAsync(), await db.Warmth.CountAsync(), await db.FiresideCodes.CountAsync()).Should().Be((0, 0, 0));
        (await db.Users.AsNoTracking().CountAsync(u => u.FiresideName == "Fi")).Should().Be(2, "the name is kept for turning it on again");
    }

    [DockerFact]
    public async Task AccountCreatedMigration_BackfillsTheEarliestOfTheFirstHabitAndTheFirstSession_ElseNull()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync();
        Guid Id(int n) => Guid.Parse($"00000000-0000-0000-0000-{n:D12}");
        DateTime At(int month, int day) => new(2026, month, day, 8, 0, 0, DateTimeKind.Utc);
        db.Users.AddRange(new User { Id = Id(1) }, new User { Id = Id(2) }, new User { Id = Id(3) });
        db.Habits.AddRange(new Habit { Id = TestIds.Habit(1), UserId = Id(1), Name = "Read", CreatedAt = At(10, 1) },
            new Habit { Id = TestIds.Habit(2), UserId = Id(1), Name = "Walk", CreatedAt = At(10, 5) },
            new Habit { Id = TestIds.Habit(3), UserId = Id(2), Name = "Stretch", CreatedAt = At(9, 20) });
        db.AuthSessions.AddRange(
            new AuthSession { Id = Guid.NewGuid(), UserId = Id(1), CreatedUtc = At(9, 15), ExpiresUtc = At(12, 1) },
            new AuthSession { Id = Guid.NewGuid(), UserId = Id(2), CreatedUtc = At(10, 2), ExpiresUtc = At(12, 1) });
        await db.SaveChangesAsync();

        await migrator.MigrateAsync("20261119102403_ConsentWithdrawal");
        await migrator.MigrateAsync();

        (await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.CreatedUtc).ToListAsync())
            .Should().Equal(At(9, 15), At(9, 20), null);
    }

    [DockerFact]
    public async Task RestoreTodayOrderMigration_FillsTheOldTodayOrderForAccountsWithRowsFromBeforeTheRelease_Once()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync();
        Guid Id(int n) => Guid.Parse($"00000000-0000-0000-0000-{n:D12}");
        DateTime At(int month, int day) => new(2026, month, day, 8, 0, 0, DateTimeKind.Utc);
        var release = DateTimeOffset.Parse(RestoreTodayOrder.TodayOrderRelease, CultureInfo.InvariantCulture).UtcDateTime;
        string H(int n) => $"h:{TestIds.Habit(n)}";
        string R(int n) => $"r:{TestIds.Routine(n)}";
        db.Users.AddRange(new User { Id = Id(1) }, new User { Id = Id(2), Settings = new() { TodayOrder = [H(30)] } }, new User { Id = Id(3) },
            new User { Id = Id(4) }, new User { Id = Id(5) }, new User { Id = Id(6) });
        db.Routines.AddRange(
            new Routine { Id = TestIds.Routine(1), UserId = Id(1), Name = "Morning", Position = 1, CreatedAt = At(10, 1) },
            new Routine { Id = TestIds.Routine(2), UserId = Id(1), Name = "Evening", Position = 0, CreatedAt = At(10, 3) },
            new Routine { Id = TestIds.Routine(3), UserId = Id(1), Name = "Noon", Position = 0, CreatedAt = At(10, 2) },
            new Routine { Id = TestIds.Routine(4), UserId = Id(1), Name = "Empty", Position = 2, CreatedAt = At(10, 4) },
            new Routine { Id = TestIds.Routine(5), UserId = Id(1), Name = "Emptied", Position = 3, CreatedAt = At(10, 4) },
            new Routine { Id = TestIds.Routine(6), UserId = Id(4), Name = "Later", Position = 0, CreatedAt = release.AddDays(1) },
            new Routine { Id = TestIds.Routine(7), UserId = Id(5), Name = "Someday", Position = 0, CreatedAt = At(10, 1) },
            new Routine { Id = TestIds.Routine(8), UserId = Id(1), Name = "Lunch", Position = 0, CreatedAt = At(10, 2) },
            new Routine { Id = TestIds.Routine(9), UserId = Id(6), Name = "Morning", Position = 0, CreatedAt = release.AddMinutes(-1) });
        db.Habits.AddRange(
            new Habit { Id = TestIds.Habit(10), UserId = Id(1), RoutineId = TestIds.Routine(1), Name = "Stretch", CreatedAt = At(10, 1) },
            new Habit { Id = TestIds.Habit(11), UserId = Id(1), RoutineId = TestIds.Routine(2), Name = "Floss", CreatedAt = At(10, 3) },
            new Habit { Id = TestIds.Habit(12), UserId = Id(1), RoutineId = TestIds.Routine(3), Name = "Water", CreatedAt = At(10, 2) },
            new Habit { Id = TestIds.Habit(14), UserId = Id(1), RoutineId = TestIds.Routine(8), Name = "Tea", CreatedAt = At(10, 2) },
            new Habit { Id = TestIds.Habit(20), UserId = Id(1), Name = "Read", CreatedAt = At(10, 5) },
            new Habit { Id = TestIds.Habit(21), UserId = Id(1), Name = "Snacking", Kind = HabitKind.LetGo, CreatedAt = At(10, 4) },
            new Habit { Id = TestIds.Habit(23), UserId = Id(1), Name = "Walk", CreatedAt = At(10, 6) },
            new Habit { Id = TestIds.Habit(22), UserId = Id(1), Name = "Journal", Kind = HabitKind.LetGo, CreatedAt = At(10, 6) },
            new Habit { Id = TestIds.Habit(30), UserId = Id(2), Name = "Read", CreatedAt = At(10, 1) },
            new Habit { Id = TestIds.Habit(31), UserId = Id(2), Name = "Walk", CreatedAt = At(10, 2) },
            new Habit { Id = TestIds.Habit(40), UserId = Id(3), Name = "Read", CreatedAt = release },
            new Habit { Id = TestIds.Habit(50), UserId = Id(4), Name = "Read", CreatedAt = release.AddMinutes(-1) },
            new Habit { Id = TestIds.Habit(51), UserId = Id(4), Name = "Walk", CreatedAt = release.AddDays(1) },
            new Habit { Id = TestIds.Habit(52), UserId = Id(4), RoutineId = TestIds.Routine(6), Name = "Stretch", CreatedAt = release.AddDays(1) },
            new Habit { Id = TestIds.Habit(60), UserId = Id(6), RoutineId = TestIds.Routine(9), Name = "Stretch", CreatedAt = release.AddDays(1) });
        var removed = new Habit { Id = TestIds.Habit(13), UserId = Id(1), RoutineId = TestIds.Routine(5), Name = "Gone", CreatedAt = At(10, 4) };
        db.Habits.Add(removed);
        await db.SaveChangesAsync();
        db.Habits.Remove(removed);
        await db.SaveChangesAsync();
        await KeepLegacyIdsAsync(db, "Habits", IdKind.Habit, [10, 11, 12, 14, 20, 21, 22, 23, 30, 31, 40, 50, 51, 52, 60]);
        await KeepLegacyIdsAsync(db, "Routines", IdKind.Routine, Enumerable.Range(1, 9));

        async Task<List<List<string>?>> OrdersAsync()
            => await db.Users.AsNoTracking().OrderBy(u => u.Id).Select(u => u.Settings.TodayOrder).ToListAsync();
        await migrator.MigrateAsync("20261120221811_AddMadeItDays");
        await migrator.MigrateAsync();

        var orders = await OrdersAsync();
        orders.Should().BeEquivalentTo(new List<string>?[]
        {
            [R(3), R(8), R(2), R(1), H(21), H(20), H(22), H(23)],
            [H(30)],
            null,
            [R(6), H(50), H(51)],
            null,
            [R(9)]
        }, o => o.WithStrictOrdering());

        await migrator.MigrateAsync("20261120221811_AddMadeItDays");
        await migrator.MigrateAsync();

        (await OrdersAsync()).Should().BeEquivalentTo(orders, o => o.WithStrictOrdering());
    }

    [DockerFact]
    public async Task HabitTimerMigration_GivesExistingHabitsNoTimer_AndGoesBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261121062801_AddCheckInSkipped";
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = userId });
        db.Habits.Add(new Habit { UserId = userId, Name = "Walk", TimerMinutes = 30 });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.columns " +
            "WHERE table_name = 'Habits' AND column_name = 'TimerMinutes'").ToListAsync()).Should().Equal(0);

        await migrator.MigrateAsync();

        var habit = await db.Habits.AsNoTracking().SingleAsync();
        (habit.Name, habit.TimerMinutes).Should().Be(("Walk", null));
    }

    [DockerFact]
    public async Task HabitPicturesMigration_GivesExistingRowsTheDefaults_AndNewRowsKeepWhatTheyAreGiven()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261124083433_DropFeedbackBoardColumns";
        var existingId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var newId = Guid.Parse("00000000-0000-0000-0000-000000000002");

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = existingId, Settings = new() { SuggestPictures = false, Units = UnitSystem.Imperial } });
        db.Habits.Add(new Habit
        {
            UserId = existingId, Name = "Water", Picture = HabitPicture.Bottle, PortionAmount = 250,
            PortionUnit = PortionUnit.Milliliters, PictureOfferAnswered = true,
        });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        var existing = await db.Users.AsNoTracking().SingleAsync(u => u.Id == existingId);
        (existing.Settings.SuggestPictures, existing.Settings.Units).Should().Be((true, UnitSystem.Metric));
        var habit = await db.Habits.AsNoTracking().SingleAsync();
        (habit.Picture, habit.PortionAmount, habit.PortionUnit, habit.PictureOfferAnswered).Should().Be(((HabitPicture?)null, (int?)null, (PortionUnit?)null, false));

        db.Users.Add(new User { Id = newId, Settings = new() { SuggestPictures = false } });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        (await db.Users.AsNoTracking().SingleAsync(u => u.Id == newId)).Settings.SuggestPictures.Should().BeFalse();
    }

    [DockerFact]
    public async Task DiscordWeeklySummaryMigration_KeepsTheSummaryOnForExistingAccounts_AndNewRowsKeepWhatTheyAreGiven()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var existingId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var newId = Guid.Parse("00000000-0000-0000-0000-000000000002");

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = existingId, Settings = new() { DiscordWeeklySummary = false } });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync("20261129090000_AddPillSlots");
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        (await db.Users.AsNoTracking().SingleAsync(u => u.Id == existingId)).Settings.DiscordWeeklySummary.Should().BeTrue();

        db.Users.Add(new User { Id = newId, Settings = new() { DiscordWeeklySummary = false } });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        (await db.Users.AsNoTracking().SingleAsync(u => u.Id == newId)).Settings.DiscordWeeklySummary.Should().BeFalse();
    }

    [DockerFact]
    public async Task HabitOfferNoteMigration_KeepsTheOfferOnForExistingHabits_AndNewRowsKeepWhatTheyAreGiven()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = userId });
        db.Habits.Add(new Habit { UserId = userId, Name = "Walk", OfferNote = false });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync("20261210130000_AssignPillSlotTimes");
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        (await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Walk")).OfferNote.Should().BeTrue();

        db.Habits.Add(new Habit { UserId = userId, Name = "Read", OfferNote = false });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        (await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Read")).OfferNote.Should().BeFalse();
    }

    [DockerFact]
    public async Task HabitPeriodsMigration_ReadsExistingWeeklyHabitsAsEveryWeek_StoresTheNewValues_AndGoesBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        const string previous = "20261211172215_AddHabitPillSlotsCipher";
        Task<List<int>> PeriodColumnsAsync() => db.Database.SqlQueryRaw<int>(
            "SELECT count(*)::int AS \"Value\" FROM information_schema.columns WHERE table_name = 'Habits' " +
            "AND column_name IN ('PeriodWeeks', 'PeriodAnchor', 'ReminderDay')").ToListAsync();

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = userId });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        (await PeriodColumnsAsync()).Should().Equal(0);
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"FrequencyType\", \"WeeklyTarget\", \"Kind\", \"TimesPerDay\", \"RoutinePosition\", \"CreatedAt\", " +
            "\"ReminderTimes\", \"ReminderExclusions\") VALUES ({0}, {1}, 'Swim', 1, 3, 0, 1, 0, now(), '{{}}', '{{}}')", TestIds.Habit(1), userId);
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        var swim = await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Swim");
        (swim.FrequencyType, swim.PeriodWeeks, swim.PeriodAnchor, swim.ReminderDay).Should().Be((FrequencyType.Weekly, (int?)null, (DateOnly?)null, (int?)null));
        HabitRules.IsEveryWeek(swim).Should().BeTrue();
        HabitRules.PeriodTarget(swim).Should().Be(3);

        db.Habits.Add(new Habit
        {
            UserId = userId, Name = "Hike", FrequencyType = FrequencyType.Weekly, PeriodWeeks = 3,
            PeriodAnchor = new DateOnly(2027, 1, 4), ReminderDay = 6,
        });
        db.Habits.Add(new Habit { UserId = userId, Name = "Budget", FrequencyType = FrequencyType.Monthly, ReminderDay = 31 });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var hike = await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Hike");
        (hike.PeriodWeeks, hike.PeriodAnchor, hike.ReminderDay).Should().Be(((int?)3, (DateOnly?)new DateOnly(2027, 1, 4), (int?)6));
        var budget = await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Budget");
        (budget.FrequencyType, budget.ReminderDay).Should().Be((FrequencyType.Monthly, (int?)31));

        await migrator.MigrateAsync(previous);

        (await PeriodColumnsAsync()).Should().Equal(0);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM \"Habits\"").ToListAsync()).Should().Equal(3);
    }

    [DockerFact]
    public async Task HabitStartedOnMigration_LeavesExistingHabitsOnTheirCreationDay_StoresAStartDay_AndGoesBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        const string previous = "20261211200000_AddHabitPeriods";
        Task<List<int>> StartedOnColumnsAsync() => db.Database.SqlQueryRaw<int>(
            "SELECT count(*)::int AS \"Value\" FROM information_schema.columns WHERE table_name = 'Habits' AND column_name = 'StartedOn'").ToListAsync();

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = userId });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        (await StartedOnColumnsAsync()).Should().Equal(0);
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"FrequencyType\", \"Kind\", \"TimesPerDay\", \"RoutinePosition\", \"CreatedAt\", " +
            "\"ReminderTimes\", \"ReminderExclusions\") VALUES ({0}, {1}, 'Swim', 0, 0, 1, 0, '2027-01-05T12:00:00Z', '{{}}', '{{}}')", TestIds.Habit(1), userId);
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        var swim = await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Swim");
        swim.StartedOn.Should().BeNull();
        HabitRules.StartDate(swim, TimeZoneInfo.Utc).Should().Be(new DateOnly(2027, 1, 5));

        db.Habits.Add(new Habit { UserId = userId, Name = "Hike", StartedOn = new DateOnly(2026, 12, 1) });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        (await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Hike")).StartedOn.Should().Be(new DateOnly(2026, 12, 1));

        await migrator.MigrateAsync(previous);

        (await StartedOnColumnsAsync()).Should().Equal(0);
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM \"Habits\"").ToListAsync()).Should().Equal(2);
    }

    [DockerFact]
    public async Task UserHelpsItemsMigration_KeepsSealedLists_HoldsOneFormPerRow_AndTheRunbookBackupRestoresPlaintextListsAfterDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        Guid[] users = [TestUsers.Id(1), TestUsers.Id(2), TestUsers.Id(3)];
        const string previous = "20261211213000_AddHabitStartedOn";
        var item = new HelpItem("h0", "A walk", "breathing", new DateTime(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc));
        Task<List<int>> RowsAsync() => db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM \"UserHelps\"").ToListAsync();

        await migrator.MigrateAsync();
        foreach (var id in users) db.Users.Add(new User { Id = id });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"UserHelps\" (\"UserId\", \"Encrypted\", \"Version\", \"UpdatedAt\") VALUES ({0}, 'sealed', 3, now())", users[0]);
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        var sealedList = await db.UserHelps.AsNoTracking().SingleAsync();
        (sealedList.Encrypted, sealedList.Items, sealedList.Version).Should().Be(("sealed", (List<HelpItem>?)null, 3));
        db.UserHelps.Add(new UserHelps { UserId = users[1], Items = [item], Version = 2, UpdatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        (await db.UserHelps.AsNoTracking().SingleAsync(h => h.UserId == users[1])).Items.Should().Equal(item);
        foreach (var (encrypted, items) in new (string?, string?)[] { ("sealed", "[]"), (null, null) })
        {
            var insert = () => db.Database.ExecuteSqlAsync(
                $"INSERT INTO \"UserHelps\" (\"UserId\", \"Encrypted\", \"Items\", \"Version\", \"UpdatedAt\") VALUES ({users[2]}, {encrypted}, {items}::jsonb, 1, now())");
            await insert.Should().ThrowAsync<Npgsql.PostgresException>().Where(e => e.ConstraintName == EmberDbContext.UserHelpsOneFormConstraint);
        }

        await db.Database.ExecuteSqlRawAsync(
            "BEGIN; CREATE TABLE \"UserHelpsItemsBackup\" AS SELECT \"UserId\", \"Items\", \"Version\", \"UpdatedAt\" FROM \"UserHelps\" " +
            "WHERE \"Items\" IS NOT NULL; DELETE FROM \"UserHelps\" WHERE \"Items\" IS NOT NULL; COMMIT;");
        await migrator.MigrateAsync(previous);
        (await RowsAsync()).Should().Equal(1);
        await migrator.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync(
            "BEGIN; INSERT INTO \"UserHelps\" (\"UserId\", \"Encrypted\", \"Items\", \"Version\", \"UpdatedAt\") SELECT b.\"UserId\", NULL, " +
            "b.\"Items\", b.\"Version\", b.\"UpdatedAt\" FROM \"UserHelpsItemsBackup\" AS b JOIN \"AspNetUsers\" AS u ON u.\"Id\" = b.\"UserId\" " +
            "WHERE NOT EXISTS (SELECT 1 FROM \"UserHelps\" AS h WHERE h.\"UserId\" = b.\"UserId\"); DROP TABLE \"UserHelpsItemsBackup\"; COMMIT;");
        db.ChangeTracker.Clear();

        var restored = await db.UserHelps.AsNoTracking().SingleAsync(h => h.UserId == users[1]);
        (restored.Encrypted, restored.Version).Should().Be(((string?)null, 2));
        restored.Items.Should().Equal(item);
        db.UserHelps.Add(new UserHelps { UserId = users[2], Items = [item], Version = 1, UpdatedAt = DateTime.UtcNow });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        (await RowsAsync()).Should().Equal([1], "Down deletes the plaintext lists without a backup");
    }

    [DockerFact]
    public async Task DayEndHourMigration_EndsExistingDaysAtMidnight_TakesAnOlderServersInsert_AndTheRunbookBackupRestoresTheHoursAfterDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261212100000_AddUserHelpsItems";
        const string olderServersInsert =
            "INSERT INTO \"AspNetUsers\" (\"Id\", \"Timezone\", \"GraceDaysPerWeek\", \"DmFailureCount\", \"EmailConfirmed\", " +
            "\"PhoneNumberConfirmed\", \"TwoFactorEnabled\", \"LockoutEnabled\", \"AccessFailedCount\", \"SecondReminderMinutes\", " +
            "\"ShowStreaks\", \"Language\", \"CalmMode\", \"TipsSeen\", \"OfferHabitNote\", \"FiresideEnabled\", \"FiresideNotify\") " +
            "VALUES ({0}, 'Europe/Berlin', 1, 0, FALSE, FALSE, FALSE, FALSE, 0, 0, FALSE, 'en', FALSE, '{{}}', FALSE, FALSE, FALSE)";
        var (before, after, nightOwl, picksAgain) = (TestUsers.Id(1), TestUsers.Id(2), TestUsers.Id(3), TestUsers.Id(4));
        async Task<int> HourAsync(Guid id)
        {
            db.ChangeTracker.Clear();
            return (await db.Users.AsNoTracking().SingleAsync(u => u.Id == id)).Settings.DayEndHour;
        }

        await migrator.MigrateAsync(previous);
        await db.Database.ExecuteSqlRawAsync(olderServersInsert, before);
        await migrator.MigrateAsync();
        await db.Database.ExecuteSqlRawAsync(olderServersInsert, after);
        db.Users.Add(new User { Id = nightOwl, Settings = new() { DayEndHour = 10 } });
        db.Users.Add(new User { Id = picksAgain, Settings = new() { DayEndHour = 10 } });
        await db.SaveChangesAsync();

        (await HourAsync(before)).Should().Be(0);
        (await HourAsync(after)).Should().Be(0);
        (await HourAsync(nightOwl)).Should().Be(10);

        await db.Database.ExecuteSqlRawAsync(
            "CREATE TABLE \"DayEndHourBackup\" AS SELECT \"Id\", \"DayEndHour\" FROM \"AspNetUsers\" WHERE \"DayEndHour\" <> 0;");
        await migrator.MigrateAsync(previous);
        await migrator.MigrateAsync();
        await db.Users.Where(u => u.Id == picksAgain).ExecuteUpdateAsync(s => s.SetProperty(u => u.Settings.DayEndHour, 4));
        (await HourAsync(nightOwl)).Should().Be(0, "Down drops the hours without a backup");
        await db.Database.ExecuteSqlRawAsync(
            "BEGIN; UPDATE \"AspNetUsers\" AS u SET \"DayEndHour\" = b.\"DayEndHour\" FROM \"DayEndHourBackup\" AS b WHERE b.\"Id\" = u.\"Id\" " +
            "AND u.\"DayEndHour\" = 0; DROP TABLE \"DayEndHourBackup\"; COMMIT;");

        (await HourAsync(nightOwl)).Should().Be(10);
        (await HourAsync(picksAgain)).Should().Be(4, "an hour chosen after the roll-forward wins over the backup");
        (await HourAsync(before)).Should().Be(0);
    }

    [DockerFact]
    public async Task HabitLogSlotMaskMigration_TicksTheFirstSlotsOfEveryExistingCount_AndTheRunbookSqlThenChangesNothing()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");

        await migrator.MigrateAsync();
        var vitamins = new Habit { UserId = userId, Name = "Vitamins", Picture = HabitPicture.Pills, TimesPerDay = 3 };
        db.Users.Add(new User { Id = userId });
        db.Habits.Add(vitamins);
        foreach (var (day, count) in new[] { (1, 0), (2, 1), (3, 2), (4, 3) })
            vitamins.Logs.Add(new HabitLog { Date = new DateOnly(2027, 1, day), Count = count, Completed = count == 3 });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync("20261211120000_AddHabitOfferNote");
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        (await db.HabitLogs.AsNoTracking().OrderBy(l => l.Date).Select(l => l.SlotMask).ToListAsync()).Should().Equal(0, 0b1, 0b11, 0b111);

        (await db.Database.ExecuteSqlRawAsync(AddHabitLogSlotMask.BackfillSql)).Should().Be(0, "a second run changes nothing");
        db.HabitLogs.Add(new HabitLog { HabitId = vitamins.Id, Date = new DateOnly(2027, 1, 5), Count = 1, SlotMask = 0b100 });
        await db.SaveChangesAsync();
        (await db.Database.ExecuteSqlRawAsync(AddHabitLogSlotMask.BackfillSql)).Should().Be(0, "a log with slots is left alone");
    }

    [DockerFact]
    public async Task PillSlotsMigration_GivesExistingHabitsNoSlots_AndNewRowsKeepTheirSlots()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");

        await migrator.MigrateAsync();
        db.Users.Add(new User { Id = userId });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync("20261128090000_AddHabitPictures");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Habits\" (\"UserId\", \"Name\", \"FrequencyType\", \"Kind\", \"TimesPerDay\", \"RoutinePosition\", \"CreatedAt\", " +
            "\"ReminderTimes\", \"ReminderExclusions\", \"Picture\") VALUES ({0}, 'Meds', 0, 0, 2, 0, now(), '{{}}', '{{}}', 1)", userId);
        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        (await db.Habits.AsNoTracking().SingleAsync()).PillSlots.Should().BeEmpty();

        db.Habits.Add(new Habit
        {
            UserId = userId, Name = "Vitamins", Picture = HabitPicture.Pills,
            PillSlots = [new("Morning", "Vitamin D, magnesium"), new("", "")],
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        (await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Vitamins")).PillSlots
            .Should().Equal(new PillSlot("Morning", "Vitamin D, magnesium"), new PillSlot("", ""));
    }

    [DockerFact]
    public async Task PrivateModeMigrations_KeepAPassphraseKeyAndPlaintextSlotText_AllowAKeyWithoutPassphrase_AndGoBackDown()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        var otherId = Guid.Parse("00000000-0000-0000-0000-000000000002");
        const string previous = "20261211140000_AddHabitLogSlotMask";

        await migrator.MigrateAsync();
        db.Users.AddRange(new User { Id = userId }, new User { Id = otherId });
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"JournalKeys\" (\"UserId\", \"Version\", \"TurningOff\", \"PassphraseSalt\", \"PassphraseIterations\", \"PassphraseIv\", " +
            "\"PassphraseWrapped\", \"RecoverySalt\", \"RecoveryIv\", \"RecoveryWrapped\") VALUES ({0}, 3, FALSE, 'ps', 600000, 'pi', 'pw', 'rs', 'ri', 'rw')", userId);
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO \"Habits\" (\"Id\", \"UserId\", \"Name\", \"FrequencyType\", \"Kind\", \"TimesPerDay\", \"RoutinePosition\", \"CreatedAt\", " +
            "\"ReminderTimes\", \"ReminderExclusions\", \"Picture\", \"PillSlots\") " +
            "VALUES (gen_random_uuid(), {0}, 'Meds', 0, 0, 2, 0, now(), '{{}}', '{{}}', 1, '[{{\"name\":\"Morning\",\"note\":\"Vitamin D\"}}]')", userId);

        await migrator.MigrateAsync();
        db.ChangeTracker.Clear();

        var key = await db.JournalKeys.AsNoTracking().SingleAsync();
        (key.Version, key.PassphraseSalt, key.PassphraseIterations, key.PassphraseIv, key.PassphraseWrapped, key.RecoveryWrapped)
            .Should().Be((3, "ps", 600000, "pi", "pw", "rw"));
        var meds = await db.Habits.AsNoTracking().SingleAsync();
        meds.PillSlots.Should().Equal(new PillSlot("Morning", "Vitamin D"));
        (meds.PillSlotsCipherVersion, meds.PillSlotsCipherIv, meds.PillSlotsCipherText).Should().Be((null, null, null));

        db.JournalKeys.Add(new JournalKey { UserId = otherId, Version = 1, RecoverySalt = "rs", RecoveryIv = "ri", RecoveryWrapped = "rw" });
        db.Habits.Add(new Habit
        {
            UserId = otherId, Name = "Sealed", Picture = HabitPicture.Pills, PillSlots = [new("", "", new TimeOnly(8, 0))],
            PillSlotsCipherVersion = 1, PillSlotsCipherIv = "iv", PillSlotsCipherText = "ct",
        });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var sealedHabit = await db.Habits.AsNoTracking().SingleAsync(h => h.Name == "Sealed");
        (sealedHabit.PillSlotsCipherVersion, sealedHabit.PillSlotsCipherText).Should().Be((1, "ct"));
        (await db.JournalKeys.AsNoTracking().SingleAsync(k => k.UserId == otherId)).HasPassphrase.Should().BeFalse();

        await migrator.MigrateAsync(previous);
        (await db.Database.SqlQueryRaw<string>("SELECT \"PassphraseSalt\" || '/' || \"PassphraseIterations\" AS \"Value\" FROM \"JournalKeys\" " +
            "WHERE \"UserId\" = {0}", otherId).ToListAsync()).Should().Equal("/0");
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM information_schema.columns " +
            "WHERE table_name = 'Habits' AND column_name LIKE 'PillSlotsCipher%'").ToListAsync()).Should().Equal(0);
        (await db.Database.SqlQueryRaw<string>("SELECT \"PassphraseSalt\" AS \"Value\" FROM \"JournalKeys\" WHERE \"UserId\" = {0}", userId)
            .ToListAsync()).Should().Equal("ps");
        (await db.Database.SqlQueryRaw<int>("SELECT count(*)::int AS \"Value\" FROM \"Habits\"").ToListAsync()).Should().Equal(2);
    }

    private static async Task<DateOnly> CurrentDateAsync(EmberDbContext db)
        => (await db.Database.SqlQueryRaw<DateOnly>("SELECT CURRENT_DATE AS \"Value\"").ToListAsync()).Single();

    /// <summary>
    /// Marks rows seeded with <see cref="Ids.LegacyId"/> of <paramref name="numbers"/> as rows from before UUID ids, so migrating down
    /// past <see cref="UseUuidIds"/> gives them those ints back.
    /// </summary>
    private static async Task KeepLegacyIdsAsync(EmberDbContext db, string table, IdKind kind, IEnumerable<int> numbers)
    {
        foreach (var n in numbers)
            await db.Database.ExecuteSqlRawAsync("UPDATE \"" + table + "\" SET \"LegacyId\" = {0} WHERE \"Id\" = {1}", n, Ids.LegacyId(kind, n));
    }

    [DockerFact]
    public async Task UpgradingAnExistingDatabase_FillsNextReminderForHabitsWithAReminder()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using (var db = new EmberDbContext(options))
        {
            await db.GetService<IMigrator>().MigrateAsync("20260428021004_AddFrequencyPauseLeaderboard");
            await db.Database.ExecuteSqlRawAsync(
                "INSERT INTO \"Users\" (\"DiscordUserId\", \"Timezone\", \"GraceDaysPerWeek\", \"LeaderboardOptOut\") VALUES (7, 'Asia/Tokyo', 1, FALSE);" +
                "INSERT INTO \"Habits\" (\"UserId\", \"Name\", \"ReminderTime\", \"CreatedAt\", \"FrequencyType\") " +
                "VALUES (7, 'Stretch', '09:00', now(), 0), (7, 'Read', NULL, now(), 0)");
        }

        var now = new DateTimeOffset(2027, 1, 15, 12, 0, 0, TimeSpan.Zero);
        using var host = AppHost.CreateHostBuilder([], new EmberHostOptions
        {
            IncludeDiscordGateway = false,
            ConfigureDbContext = (o, _) => o.UseNpgsql(connectionString),
            ConfigureServices = (services, _) => services.AddSingleton<TimeProvider>(new FakeTimeProvider(now))
        }).Build();

        await AppHost.InitializeAsync(host);

        await using var scope = host.Services.CreateAsyncScope();
        var next = await scope.ServiceProvider.GetRequiredService<EmberDbContext>().Habits
            .OrderBy(h => h.Name).Select(h => new { h.Name, h.NextReminderUtc }).ToListAsync();
        next.Should().BeEquivalentTo([
            new { Name = "Read", NextReminderUtc = (DateTime?)null },
            new { Name = "Stretch", NextReminderUtc = (DateTime?)new DateTime(2027, 1, 16, 0, 0, 0, DateTimeKind.Utc) }]);
    }

    private sealed record OldPillSlot(string Name, string Note);

    [Fact]
    public void TheReleaseRunbookCarriesTheRepairSqlWordForWord()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(dir!.FullName, "Ember.slnx"))) dir = dir.Parent;
        var runbook = File.ReadAllText(Path.Combine(dir.FullName, "docs", "release", "0.11.0-beta.1-release.md")).ReplaceLineEndings("\n");
        runbook.Should().Contain(AssignPillSlotTimes.Sql.ReplaceLineEndings("\n"));
        runbook.Should().Contain(AddHabitLogSlotMask.BackfillSql.ReplaceLineEndings("\n"));
    }

    [DockerFact]
    public async Task AssignPillSlotTimesMigration_PutsTheReminderTimesOnPillSlotsAsCoreDoes_OnceAndReadableByOldAndNewCode()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var db = new EmberDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync();
        var userId = Guid.Parse("00000000-0000-0000-0000-000000000001");
        db.Users.Add(new User { Id = userId });
        TimeOnly T(string value) => TimeOnly.Parse(value, CultureInfo.InvariantCulture);
        PillSlot S(string name, string? time = null) => new(name, "", time is null ? null : T(time));
        var rows = new Dictionary<string, Habit>();
        void Add(string name, int timesPerDay, List<PillSlot> slots, params string[] times)
            => rows[name] = db.Habits.Add(new Habit
            {
                UserId = userId, Name = name, Picture = HabitPicture.Pills, TimesPerDay = timesPerDay, PillSlots = slots,
                ReminderTimes = times.Select(T).ToList(),
            }).Entity;

        Add("more times than slots", 3, [S("Morning")], "08:00", "13:00", "20:00");
        Add("more slots than times", 3, [S("Morning"), S("Noon"), S("Bedtime")], "08:00");
        Add("times past the count", 2, [], "08:00", "13:00", "20:00");
        Add("count of zero", 0, [S("Morning")], "08:00");
        Add("no slots", 1, [], "09:00");
        Add("seconds", 1, [S("Morning")], "08:00:30.5");
        Add("a duplicate", 2, [], "08:00", "08:00", "20:00");
        Add("already migrated", 2, [S("Morning"), S("Evening", "20:00")], "20:00");
        Add("no reminder", 2, [S("Morning")]);
        Add("an older version edited the times", 2, [S("Morning", "08:00"), S("Evening", "20:00")], "09:00", "20:00");
        Add("an older version moved an evening-only time", 2, [S("Morning"), S("Evening", "20:00")], "21:00");
        Add("an older version cleared the times", 2, [S("Morning", "08:00"), S("", "20:00")]);
        Add("an older version lowered the count", 2, [S("Morning", "08:00"), S("Lunch"), S("Bedtime", "21:00")], "08:00", "21:00");
        Add("an older version added a time", 3, [S("A"), S("B"), S("C", "22:00")], "20:00", "22:00");
        Add("an older version added a time above", 3, [S("A", "22:00"), S("B"), S("C")], "20:00", "22:00");
        Add("an older version edited an unnamed last slot", 3, [S("Morning"), S(""), S("", "20:00")], "21:00");
        var shelf = db.Habits.Add(new Habit
        {
            UserId = userId, Name = "shelf", Picture = HabitPicture.Shelf, PortionAmount = 15, PortionUnit = PortionUnit.Minutes,
            ReminderTimes = [T("08:00")],
        }).Entity;
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        await migrator.MigrateAsync("20261130090000_UseUuidIds");

        async Task<Dictionary<string, string>> JsonAsync()
            => (await db.Database.SqlQueryRaw<string>("SELECT \"Name\" || '|' || \"PillSlots\"::text AS \"Value\" FROM \"Habits\"").ToListAsync())
                .Select(row => row.Split('|', 2)).ToDictionary(row => row[0], row => row[1]);

        await migrator.MigrateAsync();

        var migrated = await db.Habits.AsNoTracking().ToDictionaryAsync(h => h.Name);
        foreach (var (name, before) in rows.Where(row => row.Key != "seconds"))
            migrated[name].PillSlots.Should().Equal(PictureRules.AssignTimes(before.PillSlots, before.ReminderTimes, before.TimesPerDay), name);
        migrated["seconds"].PillSlots.Should().Equal(S("Morning", "08:00"));
        migrated["an older version moved an evening-only time"].PillSlots.Should().Equal([S("Morning"), S("Evening", "21:00")],
            "a time an older version moved stays on its slot");
        foreach (var habit in migrated.Values.Where(h => h.Picture == HabitPicture.Pills && h.TimesPerDay > 0))
            PictureRules.DeriveReminderTimes(habit.PillSlots, habit.TimesPerDay).Select(t => t.ToString("HH:mm", CultureInfo.InvariantCulture))
                .Should().Equal(habit.ReminderTimes.Select(t => t.ToString("HH:mm", CultureInfo.InvariantCulture)).Distinct().Take(habit.TimesPerDay),
                    $"{habit.Name} reminds at its reminder times");
        migrated.Values.Select(h => h.ReminderTimes.Count).Sum().Should().Be(rows.Values.Sum(h => h.ReminderTimes.Count) + 1,
            "the reminder times stay as they were");
        migrated["shelf"].PillSlots.Should().BeEmpty();

        var json = await JsonAsync();
        json["no slots"].Should().Be("""[{"name": "", "note": "", "time": "09:00"}]""");
        json["more slots than times"].Should().Be(
            """[{"name": "Morning", "note": "", "time": "08:00"}, {"name": "Noon", "note": ""}, {"name": "Bedtime", "note": ""}]""");
        foreach (var (name, slots) in json)
            System.Text.Json.JsonSerializer.Deserialize<List<OldPillSlot>>(slots, new System.Text.Json.JsonSerializerOptions(
                System.Text.Json.JsonSerializerDefaults.Web)).Should().NotBeNull(name);

        (await db.Database.ExecuteSqlRawAsync(AssignPillSlotTimes.Sql)).Should().Be(0, "a second run changes nothing");
        await migrator.MigrateAsync("20261130090000_UseUuidIds");
        await migrator.MigrateAsync();
        (await JsonAsync()).Should().Equal(json);
        shelf.Id.Should().NotBeEmpty();
    }
}
