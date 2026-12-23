using Ember.Bot.Jobs;
using Ember.Bot.Services;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Integration")]
public class JobIntegrationTests
{
    private static readonly DateTimeOffset SundayMorningUtc = new(2026, 1, 18, 9, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset ReflectionHourUtc = new(2026, 1, 14, 10, 0, 0, TimeSpan.Zero);

    [DockerTheory]
    [InlineData(true, "⬜⬜⬜⬜✅⬜✅ **2/7** · Streak: **2** days _(+1 flex)_")]
    [InlineData(false, "⬜⬜⬜⬜✅⬜✅ **2/7**")]
    public async Task WeeklySummaryJob_Triggered_SendsSummaryWithCountStreakAndToneLine(bool showStreaks, string expectedLine)
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc));

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var today = DateOnly.FromDateTime(SundayMorningUtc.UtcDateTime);

            var user = new User { Id = TestUsers.Id(55), Logins = TestUsers.Discord(55), Settings = new() { Timezone = "UTC", ShowStreaks = showStreaks } };
            var habit = new Habit { UserId = TestUsers.Id(55), Name = "Meditate", CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-8) };
            habit.Logs.Add(new HabitLog { Date = today.AddDays(-1), Completed = true });
            habit.Logs.Add(new HabitLog { Date = today.AddDays(-3), Completed = true });
            user.Habits.Add(habit);

            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var message = host.Discord.Messages.Single();
        message.UserId.Should().Be(55);
        message.Embed.Should().NotBeNull();
        message.Embed!.Title.Should().Be("🗓️ Your weekly habit summary");

        // 2 of 7 possible check-ins → tone line for an under-half week, without a percentage.
        message.Embed.Description.Should().Contain("**2 check-ins**").And.NotContain("%");
        message.Embed.Footer!.Value.Text.Should().Be("Small steps are still steps. No rush.");

        // Per-habit line: dot history (oldest→newest), count, and with streaks on the *current* streak —
        // logs at -1 and -3 with the default 1 grace day bridge to a streak of 2.
        var field = message.Embed.Fields.Should().ContainSingle(f => f.Name == "Meditate").Subject;
        field.Value.Should().Be(expectedLine);
    }

    [DockerFact]
    public async Task WeeklySummaryJob_MonthlyHabit_ShowsTheMonthsProgress_NeverAStreakOrShortfall()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc));

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id(56), Logins = TestUsers.Discord(56), Settings = new() { Timezone = "UTC", ShowStreaks = true } };
            var habit = new Habit { Name = "Haircut", FrequencyType = FrequencyType.Monthly, CreatedAt = new DateTime(2025, 12, 1, 0, 0, 0, DateTimeKind.Utc) };
            habit.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 15), Count = 1, Completed = true });
            user.Habits.Add(habit);
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var field = host.Discord.Messages.Single().Embed!.Fields.Should().ContainSingle(f => f.Name == "Haircut").Subject;
        field.Value.Should().EndWith(" · This month: **1/1**").And.NotContain("Streak").And.NotContain("goal");
    }

    [DockerFact]
    public async Task WeeklySummaryJob_LetGoHabit_AppearsAsADaysFreeLineWithoutSlipCounts_AndALetGoOnlyUserGetsNoRecap()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var today = DateOnly.FromDateTime(SundayMorningUtc.UtcDateTime);
            var mixed = new User { Id = TestUsers.Id(56), Logins = TestUsers.Discord(56), Settings = new() { Timezone = "UTC" } };
            var meditate = new Habit { UserId = mixed.Id, Name = "Meditate", CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-8) };
            meditate.Logs.Add(new HabitLog { Date = today.AddDays(-1), Completed = true });
            var coffee = new Habit { UserId = mixed.Id, Name = "Coffee", Kind = HabitKind.LetGo, CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-20) };
            coffee.Slips.Add(new HabitSlip { Date = today.AddDays(-3), Count = 7 });
            mixed.Habits.Add(meditate);
            mixed.Habits.Add(coffee);
            var onlyLetGo = new User { Id = TestUsers.Id(57), Logins = TestUsers.Discord(57), Settings = new() { Timezone = "UTC" } };
            onlyLetGo.Habits.Add(new Habit { UserId = onlyLetGo.Id, Name = "Smoking", Kind = HabitKind.LetGo, CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-20) });
            db.Users.AddRange(mixed, onlyLetGo);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var message = host.Discord.Messages.Should().ContainSingle().Subject;
        message.UserId.Should().Be(56);
        message.Embed!.Description.Should().Contain("**1 check-in**").And.Contain("🌿 Coffee: 3 days without")
            .And.NotContain("7").And.NotContainEquivalentOf("slip");
        message.Embed.Fields.Should().ContainSingle().Which.Name.Should().Be("Meditate");
    }

    [DockerFact]
    public async Task WeeklySummaryJob_ZeroActivityUser_GetsGentleNudge_UsersWithNothingToSummarise_AreSkipped()
    {
        // Deliberate zero-activity handling (documented here per acceptance criteria):
        //
        // A user with an established habit but ZERO check-ins in the window still gets
        // a DM — the gentle "quiet week" nudge, not silence. Ember's core philosophy
        // (idea.md: "no punishment, no guilt", "gentle re-engagement") means the bot
        // must not go quiet at exactly the moment a user disengages; the summary IS the
        // re-engagement hook, and its copy carries zero guilt.
        //
        // Skipping is reserved for users with nothing to summarise at all: no habits,
        // or every habit created today / paused through the window — for them a 0/0
        // recap would be pure noise (and paused users asked for quiet).
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc));

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();

            // Seeded first so it is processed before the nudge user's DM arrives:
            // habit created today → zero countable days in the window → skipped.
            var brandNew = new User { Id = TestUsers.Id(74), Logins = TestUsers.Discord(74), Settings = new() { Timezone = "UTC" } };
            brandNew.Habits.Add(new Habit { UserId = TestUsers.Id(74), Name = "Stretch", CreatedAt = SundayMorningUtc.UtcDateTime });

            // Established habit, no check-ins at all → gentle nudge.
            var quietWeek = new User { Id = TestUsers.Id(77), Logins = TestUsers.Discord(77), Settings = new() { Timezone = "UTC" } };
            quietWeek.Habits.Add(new Habit { UserId = TestUsers.Id(77), Name = "Journal", CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-10) });

            // No habits at all → nothing to summarise, never queried.
            var noHabits = new User { Id = TestUsers.Id(78), Logins = TestUsers.Discord(78), Settings = new() { Timezone = "UTC" } };

            db.Users.AddRange(brandNew, quietWeek, noHabits);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var message = host.Discord.Messages.Single(); // only the quiet-week user — 74 and 78 skipped
        message.UserId.Should().Be(77);
        message.Embed.Should().NotBeNull();
        message.Embed!.Description.Should().Contain("quiet week").And.Contain("that's okay");
        message.Embed.Fields.Should().BeEmpty();
        message.Embed.Footer!.Value.Text.Should().Be("No pressure. Progress happens at its own pace.");
    }

    [DockerFact]
    public async Task WeeklySummaryJob_UserWithMoreHabitsThanEmbedFieldLimit_StillGetsDmWithOverflowLine()
    {
        // Discord embeds cap at 25 fields; without the overflow guard, AddField throws
        // on the 26th habit and the per-user catch swallows it — the most-engaged users
        // would silently get no summary at all.
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc));

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();

            var user = new User { Id = TestUsers.Id(90), Logins = TestUsers.Discord(90), Settings = new() { Timezone = "UTC" } };
            for (var i = 1; i <= 30; i++)
            {
                user.Habits.Add(new Habit
                {
                    UserId = TestUsers.Id(90),
                    Name = $"Habit {i:00}",
                    CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-10).AddMinutes(i)
                });
            }
            user.Habits.First().Logs.Add(new HabitLog { Date = DateOnly.FromDateTime(SundayMorningUtc.UtcDateTime).AddDays(-1), Completed = true });

            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var message = host.Discord.Messages.Single();
        message.UserId.Should().Be(90);
        message.Embed.Should().NotBeNull();
        message.Embed!.Fields.Length.Should().Be(25); // 24 habits + 1 overflow line

        var overflowField = message.Embed.Fields[^1];
        overflowField.Value.Should().Contain("**6** more habits"); // 30 - 24 shown
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_Triggered_SendsOnlyForEligibleMissedHabit()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(ReflectionHourUtc));

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var yesterday = DateOnly.FromDateTime(ReflectionHourUtc.UtcDateTime).AddDays(-1);

            var eligibleUser = new User { Id = TestUsers.Id(1001), Logins = TestUsers.Discord(1001), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            eligibleUser.Habits.Add(new Habit
            {
                Name = "Stretch",
                CreatedAt = ReflectionHourUtc.UtcDateTime.AddDays(-5),
                Logs = []
            });

            var pausedUser = new User { Id = TestUsers.Id(1002), Logins = TestUsers.Discord(1002), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            pausedUser.Habits.Add(new Habit
            {
                Name = "Walk",
                CreatedAt = ReflectionHourUtc.UtcDateTime.AddDays(-5),
                PausedUntil = yesterday
            });

            var newUser = new User { Id = TestUsers.Id(1003), Logins = TestUsers.Discord(1003), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            newUser.Habits.Add(new Habit
            {
                Name = "Journal",
                CreatedAt = ReflectionHourUtc.UtcDateTime,
            });

            var lowDayUser = new User { Id = TestUsers.Id(1004), Logins = TestUsers.Discord(1004), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            lowDayUser.Habits.Add(new Habit { Name = "Read", CreatedAt = ReflectionHourUtc.UtcDateTime.AddDays(-5) });
            lowDayUser.DayMarks.Add(new DayMark { Date = yesterday, Kind = DayMarkKind.LowDay });

            db.Users.AddRange(eligibleUser, pausedUser, newUser, lowDayUser);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle();
        host.Discord.Messages[0].UserId.Should().Be(1001);
        host.Discord.Messages[0].Embed.Should().NotBeNull();
        host.Discord.Messages[0].Embed!.Title.Should().Be("💙 A gentle check-in");
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_MessagesOnlyUsersWhoseLocalHourIsTen()
    {
        // 01:00 UTC on Jan 14 is 10:00 in Tokyo and 01:00 in UTC.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 14, 1, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

            var utcUser = new User { Id = TestUsers.Id(1101), Logins = TestUsers.Discord(1101), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            utcUser.Habits.Add(new Habit { Name = "Walk", CreatedAt = created });

            var tokyoUser = new User { Id = TestUsers.Id(1102), Logins = TestUsers.Discord(1102), DiscordReminders = true, Settings = new() { Timezone = "Asia/Tokyo" } };
            tokyoUser.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });

            db.Users.AddRange(utcUser, tokyoUser);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1102);
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_WeeklyHabitBehindTargetAtWeekEnd_GetsNudge()
    {
        // Sunday Jan 18, 10:00 UTC: yesterday was Saturday, one day left in the Mon–Sun week.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 18, 10, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id(1201), Logins = TestUsers.Discord(1201), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            var habit = new Habit
            {
                Name = "Swim",
                FrequencyType = FrequencyType.Weekly,
                WeeklyTarget = 3,
                CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
            };
            habit.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 15), Completed = true });
            user.Habits.Add(habit);
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        var message = host.Discord.Messages.Should().ContainSingle().Subject;
        message.Embed!.Description.Should().StartWith("You're at 1/3 for **Swim** this week.\n\n");
        message.Embed.Footer!.Value.Text.Should().Be("Mark a low day, or just move on.");
        CustomIds(message).Should().NotContain(id => id.StartsWith("reflect:log:"));
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_MonthlyHabit_IsNudgedNearMonthEndOnlyWhileTheMonthIsNotDone()
    {
        // Friday Jan 30, 10:00 UTC: yesterday left two days in January.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 30, 10, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = new DateTime(2025, 12, 1, 0, 0, 0, DateTimeKind.Utc);
            var doneEarly = new User { Id = TestUsers.Id(1251), Logins = TestUsers.Discord(1251), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            var haircut = new Habit { Name = "Haircut", FrequencyType = FrequencyType.Monthly, CreatedAt = created };
            haircut.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 8), Count = 1, Completed = true });
            doneEarly.Habits.Add(haircut);
            var notDone = new User { Id = TestUsers.Id(1252), Logins = TestUsers.Discord(1252), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            notDone.Habits.Add(new Habit { Name = "Plants", FrequencyType = FrequencyType.Monthly, CreatedAt = created });
            db.Users.AddRange(doneEarly, notDone);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        var message = host.Discord.Messages.Should().ContainSingle().Subject;
        message.UserId.Should().Be(1252);
        message.Embed!.Description.Should().StartWith("You're at 0/1 for **Plants** this month.\n\n");
        CustomIds(message).Should().NotContain(id => id.StartsWith("reflect:log:"));
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_NamesThePeriodOfEveryFewWeeksAndMonthlyHabits()
    {
        // Saturday Jan 31, 10:00 UTC: yesterday left one day in January and two in the 2-week block Jan 19 to Feb 1.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 31, 10, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
            Habit EveryTwoWeeks(string name) => new()
            {
                Name = name, FrequencyType = FrequencyType.Weekly, PeriodWeeks = 2, PeriodAnchor = new DateOnly(2026, 1, 19), CreatedAt = created,
            };
            var single = new User { Id = TestUsers.Id(1261), Logins = TestUsers.Discord(1261), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            single.Habits.Add(EveryTwoWeeks("Sheets"));
            var mixed = new User { Id = TestUsers.Id(1262), Logins = TestUsers.Discord(1262), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            mixed.Habits.Add(EveryTwoWeeks("Sheets"));
            mixed.Habits.Add(new Habit { Name = "Plants", FrequencyType = FrequencyType.Monthly, CreatedAt = created });
            db.Users.AddRange(single, mixed);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Single(m => m.UserId == 1261).Embed!.Description
            .Should().StartWith("You're at 0/1 for **Sheets** in these 2 weeks.\n\n");
        host.Discord.Messages.Single(m => m.UserId == 1262).Embed!.Description
            .Should().ContainAll("Where these habits stand:", "• **Sheets**: 0/1 in these 2 weeks", "• **Plants**: 0/1 this month")
            .And.NotContain("weekly habits");
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_OnLocalMonday_DoesNotNudgeAboutTheFinishedWeek()
    {
        // 00:00 UTC Mon Jan 19 = 10:00 Monday in Brisbane (UTC+10); yesterday closed last week.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 19, 0, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

            var weeklyUser = new User { Id = TestUsers.Id(1301), Logins = TestUsers.Discord(1301), DiscordReminders = true, Settings = new() { Timezone = "Australia/Brisbane" } };
            var weekly = new Habit { Name = "Swim", FrequencyType = FrequencyType.Weekly, WeeklyTarget = 3, CreatedAt = created };
            weekly.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 15), Completed = true });
            weeklyUser.Habits.Add(weekly);

            // Processed after the weekly user, so its DM proves the run reached the end.
            var dailyUser = new User { Id = TestUsers.Id(1302), Logins = TestUsers.Discord(1302), DiscordReminders = true, Settings = new() { Timezone = "Australia/Brisbane" } };
            dailyUser.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });

            db.Users.AddRange(weeklyUser, dailyUser);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1302);
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_UsesTheUsersLocalYesterday_NotTheUtcOne()
    {
        // 21:00 UTC Jan 13 = 10:00 Jan 14 in Auckland (UTC+13): local yesterday is Jan 13,
        // UTC yesterday would be Jan 12. Only Jan 12 was checked in, so Jan 13 was missed.
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 13, 21, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id(1401), Logins = TestUsers.Discord(1401), DiscordReminders = true, Settings = new() { Timezone = "Pacific/Auckland" } };
            var habit = new Habit { Name = "Stretch", CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
            habit.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 12), Completed = true });
            user.Habits.Add(habit);
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1401);
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_InvitesToLogYesterday_WithoutMissedWording()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(ReflectionHourUtc));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id(1501), Logins = TestUsers.Discord(1501), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            user.Habits.Add(new Habit { Name = "Stretch", CreatedAt = ReflectionHourUtc.UtcDateTime.AddDays(-5) });
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        var message = host.Discord.Messages.Should().ContainSingle().Subject;
        message.Embed!.Description.Should().Contain("Yesterday is still open");
        (message.Embed.Description + message.Embed.Footer?.Text).Should().NotContainEquivalentOf("miss");
        CustomIds(message).Should().Equal("reflect:log:1501:20260113", "reflect:low:1501:20260113", "reflect:dismiss:1501");
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_SkipsUsersWhoseDmsArePaused()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(ReflectionHourUtc));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = ReflectionHourUtc.UtcDateTime.AddDays(-5);

            var paused = new User { Id = TestUsers.Id(1601), Logins = TestUsers.Discord(1601), DiscordReminders = true, Settings = new() { Timezone = "UTC" }, DmRemindersPausedAt = created };
            paused.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });

            // Processed after the paused user, so its DM proves the run reached the end.
            var reachable = new User { Id = TestUsers.Id(1602), Logins = TestUsers.Discord(1602), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            reachable.Habits.Add(new Habit { Name = "Walk", CreatedAt = created });

            db.Users.AddRange(paused, reachable);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1602);
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_SkipsUsersWhoDidNotAnswerYesToDiscordReminders()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(ReflectionHourUtc));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = ReflectionHourUtc.UtcDateTime.AddDays(-5);

            var unanswered = new User { Id = TestUsers.Id(1611), Logins = TestUsers.Discord(1611), DiscordReminders = null, Settings = new() { Timezone = "UTC" } };
            unanswered.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });

            var declined = new User { Id = TestUsers.Id(1612), Logins = TestUsers.Discord(1612), DiscordReminders = false, Settings = new() { Timezone = "UTC" } };
            declined.Habits.Add(new Habit { Name = "Read", CreatedAt = created });

            // Processed after the others, so its DM proves the run reached the end.
            var opted = new User { Id = TestUsers.Id(1613), Logins = TestUsers.Discord(1613), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            opted.Habits.Add(new Habit { Name = "Walk", CreatedAt = created });

            db.Users.AddRange(unanswered, declined, opted);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1613);
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_CountsOnlyHabitsThatRemindOnDiscord()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(ReflectionHourUtc));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = ReflectionHourUtc.UtcDateTime.AddDays(-5);

            var mixed = new User { Id = TestUsers.Id(1621), Logins = TestUsers.Discord(1621), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            mixed.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });
            mixed.Habits.Add(new Habit { Name = "Meditate", CreatedAt = created, ReminderExclusions = [ReminderDestinations.Discord] });

            var phoneOnly = new User { Id = TestUsers.Id(1622), Logins = TestUsers.Discord(1622), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            phoneOnly.Habits.Add(new Habit { Name = "Journal", CreatedAt = created, ReminderExclusions = [ReminderDestinations.Discord] });

            db.Users.AddRange(mixed, phoneOnly);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        var message = host.Discord.Messages.Should().ContainSingle().Subject;
        message.UserId.Should().Be(1621);
        message.Embed!.Description.Should().Contain("Stretch").And.NotContain("Meditate");
    }

    [DockerFact]
    public async Task WeeklySummaryJob_SkipsUsersWhoseDmsArePaused_AndLinksTheWebApp()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc),
            args: ["--Ember:WebOrigin=https://ember.example/"]);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = SundayMorningUtc.UtcDateTime.AddDays(-10);

            var paused = new User { Id = TestUsers.Id(81), Logins = TestUsers.Discord(81), Settings = new() { Timezone = "UTC" }, DmRemindersPausedAt = created };
            paused.Habits.Add(new Habit { Name = "Journal", CreatedAt = created });

            var reachable = new User { Id = TestUsers.Id(82), Logins = TestUsers.Discord(82), Settings = new() { Timezone = "UTC" } };
            reachable.Habits.Add(new Habit { Name = "Journal", CreatedAt = created });

            db.Users.AddRange(paused, reachable);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var message = host.Discord.Messages.Should().ContainSingle().Subject;
        message.UserId.Should().Be(82);
        message.Embed!.Description.Should().EndWith("\n\n[See your week in the Ember web app](https://ember.example/today)");
    }

    [DockerFact]
    public async Task WeeklySummaryJob_SkipsUsersWhoTurnedTheDiscordSummaryOff_AndStillSendsToOthers()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = SundayMorningUtc.UtcDateTime.AddDays(-10);

            var off = new User { Id = TestUsers.Id(83), Logins = TestUsers.Discord(83), Settings = new() { Timezone = "UTC", DiscordWeeklySummary = false } };
            off.Habits.Add(new Habit { Name = "Journal", CreatedAt = created });

            var on = new User { Id = TestUsers.Id(84), Logins = TestUsers.Discord(84), Settings = new() { Timezone = "UTC" } };
            on.Habits.Add(new Habit { Name = "Journal", CreatedAt = created });

            db.Users.AddRange(off, on);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(84);
    }

    [DockerFact]
    public async Task WeeklySummaryJob_RendersTheWholeRecap_TitleHeadlineLinkLetGoLinesHabitLinesAndFooter()
    {
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(SundayMorningUtc),
            args: ["--Ember:WebOrigin=https://ember.example/"]);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var today = DateOnly.FromDateTime(SundayMorningUtc.UtcDateTime);
            var created = SundayMorningUtc.UtcDateTime.AddDays(-20);
            var user = new User { Id = TestUsers.Id(91), Logins = TestUsers.Discord(91), Settings = new() { Timezone = "UTC", ShowStreaks = true } };
            var daily = new Habit { UserId = user.Id, Name = "Stretch", CreatedAt = created };
            foreach (var daysAgo in new[] { 1, 2, 3, 4 }) daily.Logs.Add(new HabitLog { Date = today.AddDays(-daysAgo), Completed = true });
            var weekly = new Habit { UserId = user.Id, Name = "Run", CreatedAt = created, FrequencyType = FrequencyType.Weekly, WeeklyTarget = 3 };
            weekly.Logs.Add(new HabitLog { Date = today.AddDays(-2), Completed = true });
            var letGo = new Habit { UserId = user.Id, Name = "Coffee", Kind = HabitKind.LetGo, CreatedAt = created };
            letGo.Slips.Add(new HabitSlip { Date = today.AddDays(-3), Count = 1 });
            user.Habits.Add(daily);
            user.Habits.Add(weekly);
            user.Habits.Add(letGo);
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);

        var embed = host.Discord.Messages.Should().ContainSingle().Subject.Embed!;
        embed.Title.Should().Be("🗓️ Your weekly habit summary");
        embed.Description.Should().Be("This week you showed up for **5 check-ins**. Every one of those counts. 💪"
            + "\n\n[See your week in the Ember web app](https://ember.example/today)"
            + "\n\n🌿 Coffee: 3 days without");
        embed.Fields.Select(f => (f.Name, f.Value)).Should().Equal(
            ("Stretch", "⬜⬜⬜✅✅✅✅ **4/7** · Streak: **4** days"),
            ("Run", "⬜⬜⬜⬜⬜✅⬜ **1/3** · Weekly goal: **3**/wk"));
        embed.Footer!.Value.Text.Should().Be("That's more than half of what you set out to do.");
    }

    [DockerFact]
    public async Task WeeklySummaryJob_RunningAgainLaterOnTheSameSunday_SendsNoSecondRecap()
    {
        var time = new FakeTimeProvider(SundayMorningUtc);
        await using var host = await IntegrationTestHost.CreateAsync(time: time);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id(95), Logins = TestUsers.Discord(95), Settings = new() { Timezone = "UTC" } };
            user.Habits.Add(new Habit { Name = "Meditate", CreatedAt = SundayMorningUtc.UtcDateTime.AddDays(-10) });
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(WeeklySummaryJob.Key);
        host.Discord.Messages.Should().ContainSingle();
        foreach (var later in new[] { TimeSpan.FromMinutes(15), TimeSpan.FromMinutes(45), TimeSpan.FromHours(3) })
        {
            time.Advance(later);
            await host.RunJobAsync(WeeklySummaryJob.Key);
        }

        host.Discord.Messages.Should().ContainSingle();
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_DoesNotNudgeAWeeklyHabitDoneYesterday()
    {
        // Sunday Jan 18, 10:00 UTC: yesterday (Saturday) the weekly habit was done, still 1/3 for the week.
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(new DateTimeOffset(2026, 1, 18, 10, 0, 0, TimeSpan.Zero)));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

            var weeklyUser = new User { Id = TestUsers.Id(1701), Logins = TestUsers.Discord(1701), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            var weekly = new Habit { Name = "Swim", FrequencyType = FrequencyType.Weekly, WeeklyTarget = 3, CreatedAt = created };
            weekly.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 17), Completed = true });
            weeklyUser.Habits.Add(weekly);

            var dailyUser = new User { Id = TestUsers.Id(1702), Logins = TestUsers.Discord(1702), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            dailyUser.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });

            db.Users.AddRange(weeklyUser, dailyUser);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1702);
    }

    [DockerFact]
    public async Task MissedDayReflectionJob_ReachesHalfHourTimezonesAtTenSharp_NotHalfAnHourLater()
    {
        // 05:00 UTC is 10:30 in Kolkata (UTC+5:30, already sent at 04:30) and 10:00 in Karachi (UTC+5).
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(new DateTimeOffset(2026, 1, 14, 5, 0, 0, TimeSpan.Zero)));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var created = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);

            var kolkata = new User { Id = TestUsers.Id(1801), Logins = TestUsers.Discord(1801), DiscordReminders = true, Settings = new() { Timezone = "Asia/Kolkata" } };
            kolkata.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created });

            var karachi = new User { Id = TestUsers.Id(1802), Logins = TestUsers.Discord(1802), DiscordReminders = true, Settings = new() { Timezone = "Asia/Karachi" } };
            karachi.Habits.Add(new Habit { Name = "Walk", CreatedAt = created });

            db.Users.AddRange(kolkata, karachi);
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(1802);
    }

    [DockerFact]
    public async Task UsersWithHabits_WithALogCutoff_LoadOnlyTheRecentLogs()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(ReflectionHourUtc));
        await host.WithScopeAsync(async sp =>
        {
            var user = new User { Id = TestUsers.Id(1901), Logins = TestUsers.Discord(1901), DiscordReminders = true, Settings = new() { Timezone = "UTC" } };
            var habit = new Habit { Name = "Stretch", CreatedAt = new DateTime(2025, 12, 1, 0, 0, 0, DateTimeKind.Utc) };
            habit.Logs.Add(new HabitLog { Date = new DateOnly(2025, 12, 20), Completed = true });
            habit.Logs.Add(new HabitLog { Date = new DateOnly(2026, 1, 12), Completed = true });
            user.Habits.Add(habit);
            sp.GetRequiredService<EmberDbContext>().Users.Add(user);
            await sp.GetRequiredService<EmberDbContext>().SaveChangesAsync();
        });

        var users = await host.WithScopeAsync(sp => sp.GetRequiredService<Ember.Core.Services.HabitService>()
            .GetUsersWithHabitsAsync([TestUsers.Id(1901)], logsSince: new DateOnly(2026, 1, 6)));

        users.Single().Habits.Single().Logs.Select(l => l.Date).Should().Equal(new DateOnly(2026, 1, 12));
    }

    private static IEnumerable<string> CustomIds(SentDiscordDm message) =>
        message.Components!.Components.OfType<Discord.ActionRowComponent>()
            .SelectMany(r => r.Components).OfType<Discord.ButtonComponent>().Select(b => b.CustomId);
}
