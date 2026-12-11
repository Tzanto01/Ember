using System.Data.Common;
using Discord;
using Ember.Bot.Jobs;
using Ember.Bot.Notifications;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Integration")]
public class ReminderDispatchTests
{
    private const string Berlin = "Europe/Berlin";

    // Friday 2027-01-15, 09:00 in Berlin (UTC+1).
    internal static readonly DateTimeOffset Now = new(2027, 1, 15, 8, 0, 0, TimeSpan.Zero);
    internal static readonly DateOnly Today = new(2027, 1, 15);
    internal static readonly DateTime TomorrowNineBerlin = new(2027, 1, 16, 8, 0, 0, DateTimeKind.Utc);
    internal static readonly TimeOnly Nine = new(9, 0);

    private static Task<IntegrationTestHost> CreateHostAsync(FakeTimeProvider time, params Habit[] habits)
        => CreateHostAsync(time, null, habits);

    private static Task<IntegrationTestHost> CreateHostAsync(FakeTimeProvider time, IInterceptor? interceptor, params Habit[] habits)
        => CreateHostAsync(time, interceptor, null, habits);

    internal static async Task<IntegrationTestHost> CreateHostAsync(FakeTimeProvider time, IInterceptor? interceptor, string? postgres, params Habit[] habits)
    {
        var host = await IntegrationTestHost.CreateAsync(start: false, time: time, postgresConnectionString: postgres,
            configureDb: interceptor is null ? null : options => options.AddInterceptors(interceptor));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            foreach (var userId in habits.Select(h => TestUsers.DiscordIdOf(h.UserId)).Distinct())
                db.Users.Add(new User { Id = TestUsers.Id(userId), DiscordReminders = true, Logins = TestUsers.Discord(userId), Settings = new() { Timezone = Berlin } });
            db.Habits.AddRange(habits);
            await db.SaveChangesAsync();
        });
        return host;
    }

    internal static Habit DueHabit(int id, long userId, DateTime? nextUtc = null) => new()
    {
        Id = TestIds.Habit(id),
        UserId = TestUsers.Id(userId),
        Name = $"Habit {id}",
        ReminderTime = Nine,
        NextReminderUtc = nextUtc ?? Now.UtcDateTime,
        CreatedAt = Now.UtcDateTime.AddDays(-30)
    };

    internal static Task RunJobAsync(IntegrationTestHost host)
        => ActivatorUtilities.CreateInstance<ReminderDispatchJob>(host.Host.Services).RunAsync();

    internal static Task<DateTime?> NextReminderAsync(IntegrationTestHost host, Guid habitId)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits
            .Where(h => h.Id == habitId).Select(h => h.NextReminderUtc).SingleAsync());

    [DockerFact]
    public async Task DueReminder_IsSentWithCheckInButtons_AndAdvancesToTheNextLocalOccurrence()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), DueHabit(1, 10));

        await RunJobAsync(host);

        var dm = host.Discord.Messages.Should().ContainSingle().Subject;
        dm.UserId.Should().Be(10);
        dm.Text.Should().Contain("Habit 1").And.Contain("Did you follow this habit today?");
        dm.Components!.Components.OfType<ActionRowComponent>().SelectMany(row => row.Components)
            .OfType<ButtonComponent>().Select(b => b.CustomId)
            .Should().Equal($"checkin:done:{TestIds.Habit(1)}:{Now.ToUnixTimeSeconds()}",
                            $"checkin:skip:{TestIds.Habit(1)}:{Now.ToUnixTimeSeconds()}",
                            $"checkin:snooze:{TestIds.Habit(1)}:{Now.ToUnixTimeSeconds()}",
                            "discordreminders:stop:10");
        dm.Components.Components.OfType<ActionRowComponent>().SelectMany(row => row.Components)
            .OfType<ButtonComponent>().Select(b => b.Label).Should().Equal("Done ✅", "Skip for today", "Snooze 1h ⏰", "Stop Discord reminders");
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);

        await RunJobAsync(host);
        host.Discord.Messages.Should().ContainSingle();
    }

    [DockerFact]
    public async Task ReminderOverdueByMoreThanTwoHours_IsAdvancedWithoutSending()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now),
            DueHabit(1, 10, Now.UtcDateTime.AddHours(-2).AddMinutes(-1)),
            DueHabit(2, 20, Now.UtcDateTime.AddHours(-2)));

        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(20);
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        (await NextReminderAsync(host, TestIds.Habit(2))).Should().Be(TomorrowNineBerlin);
    }

    [DockerFact]
    public async Task PausedOrAlreadyCompletedToday_IsAdvancedWithoutSending()
    {
        var paused = DueHabit(1, 10);
        paused.PausedUntil = Today;
        var done = DueHabit(2, 10);
        done.Logs.Add(new HabitLog { Date = Today, Completed = true });
        var skipped = DueHabit(3, 10);
        skipped.Logs.Add(new HabitLog { Date = Today, Completed = false });

        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), paused, done, skipped);

        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.Text.Should().Contain("Habit 3");
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        (await NextReminderAsync(host, TestIds.Habit(2))).Should().Be(TomorrowNineBerlin);
    }

    [DockerFact]
    public async Task ALetGoReminder_IsSentEvenWithoutAnyLogAndSkippedOnAPausedDay_AndBothAdvanceToTheNextDay()
    {
        var quiet = DueHabit(1, 10);
        quiet.Kind = HabitKind.LetGo;
        var paused = DueHabit(2, 20);
        paused.Kind = HabitKind.LetGo;
        paused.PausedUntil = Today;
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), quiet, paused);

        await RunJobAsync(host);
        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(10);
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        (await NextReminderAsync(host, TestIds.Habit(2))).Should().Be(TomorrowNineBerlin);
    }

    [DockerFact]
    public async Task LowDay_SilencesThatDaysReminder_AdvancesIt_AndTheNextDayStillReminds()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10), DueHabit(2, 20));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.DayMarks.Add(new DayMark { UserId = TestUsers.Id(10), Date = Today, Kind = DayMarkKind.LowDay });
            await db.SaveChangesAsync();
        });

        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(20);
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);

        time.SetUtcNow(TomorrowNineBerlin);
        await RunJobAsync(host);

        host.Discord.Messages.Where(m => m.UserId == 10).Should().ContainSingle().Which.Text.Should().Contain("Habit 1");
    }

    [DockerFact]
    public async Task WeekdaysAndMultiCountHabits_RemindOnlyOnScheduledDaysThatAreNotDone()
    {
        var offday = DueHabit(1, 10);
        offday.FrequencyType = FrequencyType.Weekdays;
        offday.Days = ScheduleDays.Mon | ScheduleDays.Thu;
        var partial = DueHabit(2, 10);
        partial.TimesPerDay = 3;
        partial.Logs.Add(new HabitLog { Date = Today, Count = 2, Completed = false });
        var done = DueHabit(3, 10);
        done.FrequencyType = FrequencyType.Weekdays;
        done.Days = ScheduleDays.Fri;
        done.TimesPerDay = 2;
        done.Logs.Add(new HabitLog { Date = Today, Count = 2, Completed = true });

        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), offday, partial, done);

        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.Text.Should().Contain("Habit 2");
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        (await NextReminderAsync(host, TestIds.Habit(3))).Should().Be(TomorrowNineBerlin);
    }

    [DockerFact]
    public async Task WeeklyHabit_RemindsOnOpenDaysUntilTheWeeksTargetIsMet_ThenAgainFromMonday()
    {
        Habit Weekly(int id, params int[] days)
        {
            var habit = DueHabit(id, 10);
            habit.FrequencyType = FrequencyType.Weekly;
            habit.WeeklyTarget = 3;
            foreach (var day in days)
                habit.Logs.Add(new HabitLog { Date = new DateOnly(2027, 1, day), Completed = true });
            return habit;
        }
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, Weekly(1, 11, 13), Weekly(2, 11, 12, 13), Weekly(3, 11, 15));
        int SentFor(int id) => host.Discord.Messages.Count(m => m.Text!.Contains($"Habit {id}"));

        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.Text.Should().Contain("Habit 1");
        (await NextReminderAsync(host, TestIds.Habit(2))).Should().Be(TomorrowNineBerlin);
        (await NextReminderAsync(host, TestIds.Habit(3))).Should().Be(TomorrowNineBerlin);

        time.Advance(TimeSpan.FromDays(1));
        await RunJobAsync(host);
        time.Advance(TimeSpan.FromDays(1));
        await RunJobAsync(host);
        SentFor(2).Should().Be(0);
        SentFor(3).Should().Be(2);

        time.Advance(TimeSpan.FromDays(1));
        await RunJobAsync(host);
        SentFor(2).Should().Be(1);
    }

    [DockerFact]
    public async Task PeriodHabits_RemindOnlyOnTheirReminderDay_InPeriodsNotDoneYet()
    {
        Habit Periodic(int id, FrequencyType frequency, int reminderDay, int? periodWeeks, params DateOnly[] done)
        {
            var habit = DueHabit(id, 10);
            habit.FrequencyType = frequency;
            habit.PeriodWeeks = periodWeeks;
            habit.PeriodAnchor = periodWeeks is null ? null : new DateOnly(2027, 1, 4);
            habit.ReminderDay = reminderDay;
            foreach (var day in done) habit.Logs.Add(new HabitLog { Date = day, Count = 1, Completed = true });
            return habit;
        }
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time,
            Periodic(1, FrequencyType.Monthly, 15, null, new DateOnly(2027, 1, 3)),
            Periodic(2, FrequencyType.Monthly, 31, null),
            Periodic(3, FrequencyType.Weekly, 5, 2));
        var sent = Enumerable.Range(1, 3).ToDictionary(id => id, _ => new List<DateOnly>());
        var checkIn = new DateOnly(2027, 1, 23);

        for (var day = Today; day <= new DateOnly(2027, 2, 28); day = day.AddDays(1))
        {
            if (day == checkIn)
                await host.WithScopeAsync(async sp =>
                {
                    var db = sp.GetRequiredService<EmberDbContext>();
                    db.HabitLogs.Add(new HabitLog { HabitId = TestIds.Habit(3), Date = checkIn, Count = 1, Completed = true });
                    await db.SaveChangesAsync();
                });
            var before = host.Discord.Messages.Count;
            await RunJobAsync(host);
            foreach (var message in host.Discord.Messages.Skip(before))
                sent[int.Parse(message.Text!.Split("Habit ")[1][..1])].Add(day);
            time.Advance(TimeSpan.FromDays(1));
        }

        sent[1].Should().Equal(new DateOnly(2027, 2, 15));
        sent[2].Should().Equal(new DateOnly(2027, 1, 31), new DateOnly(2027, 2, 28));
        sent[3].Should().Equal(Today, new DateOnly(2027, 1, 22), new DateOnly(2027, 2, 5), new DateOnly(2027, 2, 12), new DateOnly(2027, 2, 19),
            new DateOnly(2027, 2, 26));
    }

    [DockerFact]
    public async Task Snooze_SendsAgainAfterAnHour_ThenReturnsToTheDailyTime()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10, TomorrowNineBerlin));

        var snoozed = await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().SnoozeReminderAsync(TestUsers.Id(10), TestIds.Habit(1), Now));
        var othersSnooze = await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().SnoozeReminderAsync(TestUsers.Id(99), TestIds.Habit(1), Now));

        snoozed.Should().BeTrue();
        othersSnooze.Should().BeFalse();
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(Now.UtcDateTime.AddMinutes(60));

        time.Advance(TimeSpan.FromMinutes(59));
        await RunJobAsync(host);
        host.Discord.Messages.Should().BeEmpty();

        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.Text.Should().Contain("Snoozed reminder").And.Contain("Habit 1");
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
    }

    [DockerFact]
    public async Task TransientSendFailure_DoesNotBlockOthers_AndIsRetriedFiveMinutesLaterOnce()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10), DueHabit(2, 20));
        host.Discord.Deliver = userId => userId == 10 ? throw new HttpRequestException("boom") : DeliveryOutcome.Delivered;

        await RunJobAsync(host);

        host.Discord.Messages.Select(m => m.UserId).Should().BeEquivalentTo([10UL, 20UL]);
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(Now.UtcDateTime);
        (await NextReminderAsync(host, TestIds.Habit(2))).Should().Be(TomorrowNineBerlin);
        (await UserAsync(host, 10)).DmFailureCount.Should().Be(0);

        host.Discord.Deliver = _ => DeliveryOutcome.Delivered;
        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(2);
        time.Advance(TimeSpan.FromMinutes(4));
        await RunJobAsync(host);
        time.Advance(TimeSpan.FromMinutes(5));
        await RunJobAsync(host);

        host.Discord.Messages.Select(m => m.UserId).Should().BeEquivalentTo([10UL, 20UL, 10UL]);
        host.Discord.Messages[^1].Text.Should().NotContain("Snoozed");
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
    }

    internal static Task<User> UserAsync(IntegrationTestHost host, long userId)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.SingleAsync(u => u.Id == TestUsers.Id(userId)));

    [DockerFact]
    public async Task ThreeUndeliverableReminders_PauseDmReminders_UntilTheUserIsReachableAgain()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10));
        host.Discord.Deliver = _ => DeliveryOutcome.Undeliverable;

        for (var day = 0; day < 4; day++)
        {
            await RunJobAsync(host);
            time.Advance(TimeSpan.FromDays(1));
        }

        host.Discord.Messages.Should().HaveCount(3);
        (await UserAsync(host, 10)).DmRemindersPausedAt.Should().NotBeNull();
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin.AddDays(3));

        var notices = new List<bool>();
        for (var i = 0; i < 2; i++)
            notices.Add(await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().ClaimDmPauseNoticeAsync(TestUsers.Id(10))));
        notices.Should().Equal(true, false);

        host.Discord.Deliver = _ => DeliveryOutcome.Delivered;
        await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().ResumeDmRemindersAsync(TestUsers.Id(10)));
        await RunJobAsync(host);

        host.Discord.Messages.Should().HaveCount(4);
        (await UserAsync(host, 10)).DmRemindersPausedAt.Should().BeNull();
    }

    [DockerFact]
    public async Task UserWithoutDiscordLogin_IsAdvancedWithoutSending_AndNeverCountsAsADmFailure()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        var webOnly = Guid.NewGuid();
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User { Id = webOnly, UserName = "web@example.com", Settings = new() { Timezone = Berlin } });
            db.Habits.Add(new Habit { Id = TestIds.Habit(1), UserId = webOnly, Name = "Habit 1", ReminderTime = Nine, NextReminderUtc = Now.UtcDateTime, CreatedAt = Now.UtcDateTime.AddDays(-30) });
            await db.SaveChangesAsync();
        });

        await RunJobAsync(host);

        host.Discord.Messages.Should().BeEmpty();
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        var user = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.SingleAsync(u => u.Id == webOnly));
        user.DmFailureCount.Should().Be(0);
        user.DmRemindersPausedAt.Should().BeNull();
    }

    [DockerFact]
    public async Task DeliveredReminder_ResetsTheConsecutiveFailureCount()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10));
        var outcomes = new Queue<DeliveryOutcome>([
            DeliveryOutcome.Undeliverable, DeliveryOutcome.Undeliverable, DeliveryOutcome.Delivered,
            DeliveryOutcome.Undeliverable, DeliveryOutcome.Undeliverable]);
        host.Discord.Deliver = _ => outcomes.Dequeue();

        for (var day = 0; day < 5; day++)
        {
            await RunJobAsync(host);
            time.Advance(TimeSpan.FromDays(1));
        }

        host.Discord.Messages.Should().HaveCount(5);
        var user = await UserAsync(host, 10);
        user.DmFailureCount.Should().Be(2);
        user.DmRemindersPausedAt.Should().BeNull();
    }

    [DockerFact]
    public async Task ShutdownAfterASend_StillSavesTheAdvance_AndStopsBeforeTheNextHabit()
    {
        using var shutdown = new CancellationTokenSource();
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), DueHabit(1, 10), DueHabit(2, 20));
        host.Discord.Deliver = _ =>
        {
            shutdown.Cancel();
            return DeliveryOutcome.Delivered;
        };

        await ActivatorUtilities.CreateInstance<ReminderDispatchJob>(host.Host.Services).RunAsync(shutdown.Token);

        host.Discord.Messages.Should().ContainSingle();
        var next = new[] { await NextReminderAsync(host, TestIds.Habit(1)), await NextReminderAsync(host, TestIds.Habit(2)) };
        next.Should().BeEquivalentTo(new DateTime?[] { TomorrowNineBerlin, Now.UtcDateTime });
    }

    [DockerFact]
    public async Task GapShiftedDailyReminder_UsesTheRegularCopy_NotTheSnoozedOne()
    {
        // 02:30 doesn't exist in Berlin on 2027-03-28; the reminder fires at 03:00 CEST (01:00 UTC).
        var dueUtc = new DateTime(2027, 3, 28, 1, 0, 0, DateTimeKind.Utc);
        var habit = DueHabit(1, 10, dueUtc);
        habit.ReminderTime = new TimeOnly(2, 30);
        await using var host = await CreateHostAsync(new FakeTimeProvider(new DateTimeOffset(dueUtc)), habit);

        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle().Which.Text.Should().NotContain("Snoozed");
    }

    [DockerFact]
    public async Task HabitThatFailsBeforeSending_StaysDueForThreeAttempts_ThenMovesToItsNextReminderTime_AndOthersStillGo()
    {
        var time = new FakeTimeProvider(Now.AddMinutes(5));
        await using var host = await CreateHostAsync(time, new FailingLogQueryInterceptor(habitId: TestIds.Habit(1)), DueHabit(1, 10), DueHabit(2, 20));

        await RunJobAsync(host);
        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(20);
        (await NextReminderAsync(host, TestIds.Habit(2))).Should().Be(TomorrowNineBerlin);

        for (var attempt = 2; attempt <= ReminderRetries.MaxAttempts; attempt++)
        {
            (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(Now.UtcDateTime, "attempt {0} is still to come", attempt);
            time.Advance(ReminderRetries.Spacing);
            await RunJobAsync(host);
        }

        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        host.Discord.Messages.Should().ContainSingle();
    }

    [DockerFact]
    public async Task TransientFailures_AreTriedThreeTimesFiveMinutesApart_ThenMoveOn_AndCountOnceTowardsThePause()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10));
        host.Discord.Deliver = _ => throw new HttpRequestException("boom");

        var attemptsByMinute = new List<int>();
        for (var minute = 0; minute <= 12; minute++)
        {
            await RunJobAsync(host);
            attemptsByMinute.Add(host.Discord.Messages.Count);
            time.Advance(TimeSpan.FromMinutes(1));
        }

        attemptsByMinute.Should().Equal(1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3);
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
        (await UserAsync(host, 10)).DmFailureCount.Should().Be(1);
    }

    [DockerFact]
    public async Task NonTransientSendFailure_IsNotRetried()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, DueHabit(1, 10));
        host.Discord.Deliver = _ => throw new InvalidOperationException("bad payload");

        await RunJobAsync(host);
        time.Advance(ReminderRetries.Spacing);
        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle();
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
    }

    [DockerFact]
    public async Task UndeliverableDm_WhileAnotherChannelIsRetried_CountsOnceForTheReminder()
    {
        var time = new FakeTimeProvider(Now);
        var habit = DueHabit(1, 10);
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: time,
            configureServices: services => services.AddSingleton<IReminderChannel, FlakyPushChannel>());
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User
            {
                Id = TestUsers.Id(10), Logins = TestUsers.Discord(10), DiscordReminders = true, Settings = new() { Timezone = Berlin },
                PushSubscriptions = [new PushSubscription { Endpoint = "https://push.example/u10", P256dh = "k", Auth = "a" }],
            });
            db.Habits.Add(habit);
            await db.SaveChangesAsync();
        });
        host.Discord.Deliver = _ => DeliveryOutcome.Undeliverable;

        for (var attempt = 1; attempt <= ReminderRetries.MaxAttempts; attempt++)
        {
            await RunJobAsync(host);
            time.Advance(ReminderRetries.Spacing);
        }

        host.Discord.Messages.Should().HaveCount(ReminderRetries.MaxAttempts);
        (await UserAsync(host, 10)).DmFailureCount.Should().Be(1);
        (await NextReminderAsync(host, TestIds.Habit(1))).Should().Be(TomorrowNineBerlin);
    }

    private sealed class FlakyPushChannel : IReminderChannel
    {
        public ReminderChannels Channel => ReminderChannels.WebPush;

        public Task<DeliveryOutcome> SendAsync(Reminder reminder, CancellationToken cancellationToken = default)
            => throw new HttpRequestException("push service unavailable");
    }

    private sealed class FailingLogQueryInterceptor(Guid habitId) : DbCommandInterceptor
    {
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("\"HabitLogs\"")
                && command.Parameters.Cast<DbParameter>().Any(p => Equals(p.Value, habitId)))
                throw new InvalidOperationException("Simulated database failure.");

            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    [DockerFact]
    public async Task ReminderChanges_KeepNextReminderInSyncWithTimeAndTimezone()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now));

        var habit = await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User { Id = TestUsers.Id(10), DiscordReminders = true, Logins = TestUsers.Discord(10), Settings = new() { Timezone = Berlin } });
            await db.SaveChangesAsync();
            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 10));
            return (await sp.GetRequiredService<HabitService>().AddHabitAsync(await TestUsers.UserIdAsync(sp, 10), "Stretch", new TimeOnly(10, 0))).Habit!;
        });
        (await NextReminderAsync(host, habit.Id)).Should().Be(new DateTime(2027, 1, 15, 9, 0, 0));

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = await db.Users.SingleAsync();
            user.Settings = user.Settings with { Timezone = "Asia/Tokyo" };
            await db.SaveChangesAsync();
            await sp.GetRequiredService<ReminderService>().RescheduleRemindersAsync(TestUsers.Id(10));
        });
        (await NextReminderAsync(host, habit.Id)).Should().Be(new DateTime(2027, 1, 16, 1, 0, 0));

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>()
            .EditHabitAsync(TestUsers.Id(10), habit.Id, newName: null, newReminderTime: null, clearReminder: true));
        (await NextReminderAsync(host, habit.Id)).Should().BeNull();
    }
}
