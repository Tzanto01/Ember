using Ember.Bot.Modules;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Quartz;

namespace Ember.Tests;

[Collection("Integration")]
public class HabitServiceIntegrationTests
{
    [DockerFact]
    public async Task AddHabitAsync_CreatesUserHabitAndSchedule()
    {
        await using var host = await IntegrationTestHost.CreateAsync();

        var habitId = await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 123));
            var habit = (await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, 123), "Drink Water", new TimeOnly(9, 0))).Habit!;
            return habit.Id;
        });

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = await db.Users.FindAsync(await TestUsers.UserIdAsync(sp, 123));
            var habit = await db.Habits.FindAsync(habitId);

            user.Should().NotBeNull();
            habit.Should().NotBeNull();
            habit!.Name.Should().Be("Drink Water");
            habit.ReminderTime.Should().Be(new TimeOnly(9, 0));
            habit.NextReminderUtc.Should().NotBeNull();
        });
    }

    [DockerFact]
    public async Task EveryFewWeeks_CountsFromTheStartWeek_RestartsOnlyWhenTheWeeksChange_AndAnotherScheduleDropsThePeriod()
    {
        // Wednesday 2027-03-17, then Saturday 2027-03-27 (UTC, the test user's timezone).
        var time = new FakeTimeProvider(new DateTimeOffset(2027, 3, 17, 12, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time);
        async Task<Habit> Schedule(Func<HabitService, Guid, Guid, Task<Habit?>> change, Guid habitId)
            => (await host.WithScopeAsync(async sp => await change(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, 123), habitId)))!;

        var created = await host.WithScopeAsync(async sp =>
        {
            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 123));
            return (await sp.GetRequiredService<HabitService>().AddHabitAsync(await TestUsers.UserIdAsync(sp, 123),
                new HabitDefinition("Sheets", Frequency: FrequencyType.Weekly, PeriodWeeks: 2, ReminderDay: 3), null, false, true)).Habit!;
        });
        created.PeriodAnchor.Should().Be(new DateOnly(2027, 3, 15));

        time.Advance(TimeSpan.FromDays(10));
        var kept = await Schedule((s, u, h) => s.SetScheduleAsync(u, h, FrequencyType.Weekly, 3, null, 1, periodWeeks: 2, reminderDay: 5), created.Id);
        (kept.PeriodWeeks, kept.PeriodAnchor, kept.ReminderDay, kept.WeeklyTarget).Should().Be((2, new DateOnly(2027, 3, 15), 5, (int?)null));

        var longer = await Schedule((s, u, h) => s.SetScheduleAsync(u, h, FrequencyType.Weekly, null, null, 1, periodWeeks: 3, reminderDay: 5), created.Id);
        (longer.PeriodWeeks, longer.PeriodAnchor).Should().Be((3, new DateOnly(2027, 3, 22)));

        var everyWeek = await Schedule((s, u, h) => s.SetScheduleAsync(u, h, FrequencyType.Weekly, 4, null, 1), created.Id);
        (everyWeek.PeriodWeeks, everyWeek.PeriodAnchor, everyWeek.ReminderDay, everyWeek.WeeklyTarget).Should().Be(((int?)null, (DateOnly?)null, (int?)null, 4));
    }

    [DockerFact]
    public async Task EditHabitAsync_ClearingReminderClearsNextReminder()
    {
        await using var host = await IntegrationTestHost.CreateAsync();

        var habitId = await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 123));
            var habit = (await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, 123), "Journal", new TimeOnly(21, 30))).Habit!;
            await service.EditHabitAsync(await TestUsers.UserIdAsync(sp, 123), habit.Id, null, null, clearReminder: true);
            return habit.Id;
        });

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var habit = await db.Habits.FindAsync(habitId);
            habit.Should().NotBeNull();
            habit!.ReminderTime.Should().BeNull();
            habit.NextReminderUtc.Should().BeNull();
        });
    }

    [DockerFact]
    public async Task PresetReminder_SetsTheTimeOnlyForTheClickingUsersOwnHabit()
    {
        var now = new DateTimeOffset(2027, 1, 15, 6, 0, 0, TimeSpan.Zero);
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(now));

        var habitId = await host.WithScopeAsync(async sp =>
        {
            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 123));
            return (await sp.GetRequiredService<HabitService>().AddHabitAsync(await TestUsers.UserIdAsync(sp, 123), "Journal", null)).Habit!.Id;
        });

        var byStranger = await host.WithScopeAsync(async sp =>
            await ReminderSetupModule.SetPresetReminderAsync(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, 456), habitId.ToString(), "07:30"));
        var malformed = await host.WithScopeAsync(async sp =>
            await ReminderSetupModule.SetPresetReminderAsync(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, 123), habitId.ToString(), "7h30"));

        byStranger.Should().BeNull();
        malformed.Should().BeNull();
        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits.FindAsync(habitId).AsTask()))!
            .ReminderTime.Should().BeNull();

        var byOwner = await host.WithScopeAsync(async sp =>
            await ReminderSetupModule.SetPresetReminderAsync(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, 123), habitId.ToString(), "07:30"));

        byOwner!.ReminderTime.Should().Be(new TimeOnly(7, 30));
        byOwner.NextReminderUtc.Should().Be(new DateTime(2027, 1, 15, 7, 30, 0, DateTimeKind.Utc));
    }

    [DockerFact]
    public async Task CheckInAsync_UpsertsTodaysLogAndUpdatesGuild()
    {
        await using var host = await IntegrationTestHost.CreateAsync();

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var db = sp.GetRequiredService<EmberDbContext>();

            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 456));
            var habit = (await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, 456), "Read", reminderTime: null)).Habit!;
            var today = await sp.GetRequiredService<UserSettingsService>().GetLocalTodayAsync(await TestUsers.UserIdAsync(sp, 456));
            await service.CheckInAsync(await TestUsers.UserIdAsync(sp, 456), habit.Id, today, completed: true, guildId: 100);
            await service.CheckInAsync(await TestUsers.UserIdAsync(sp, 456), habit.Id, today, completed: false, guildId: 200);

            var logs = db.HabitLogs.Where(l => l.HabitId == habit.Id).ToList();
            logs.Should().HaveCount(1);
            logs[0].Completed.Should().BeFalse();
            logs[0].GuildId.Should().Be(200);
        });
    }

    [DockerFact]
    public async Task AddHabitAsync_BeyondThePerUserLimit_IsRefusedAndNothingIsAdded()
    {
        await using var host = await IntegrationTestHost.CreateAsync();

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var db = sp.GetRequiredService<EmberDbContext>();

            await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 789));
            for (var i = 1; i <= Limits.HabitsPerUser; i++)
                await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, 789), $"Habit {i}", reminderTime: null);

            var (result, _) = await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, 789), "One more", reminderTime: null, FrequencyType.Weekly, 2);

            result.Should().Be(HabitWriteResult.LimitReached);
            var userId = await TestUsers.UserIdAsync(sp, 789);
            db.Habits.Count(h => h.UserId == userId).Should().Be(Limits.HabitsPerUser);
        });
    }

    [DockerFact]
    public async Task RemoveSlipsAsync_AlsoRemovesAMarkLeftBesideTheSlip_SoTheDayReadsFreeWithoutIt()
    {
        var now = new DateTimeOffset(2027, 1, 15, 9, 0, 0, TimeSpan.Zero);
        var day = new DateOnly(2027, 1, 14);
        var userId = TestUsers.Id(321);
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(now));

        var habitId = await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var habit = new Habit { Name = "Smoking", Kind = HabitKind.LetGo, CreatedAt = now.UtcDateTime.AddDays(-30) };
            habit.Slips.Add(new HabitSlip { Date = day, Count = 1, UpdatedAt = now.UtcDateTime });
            habit.MadeItDays.Add(new MadeItDay { Date = day, CreatedAt = now.UtcDateTime });
            var user = new User { Id = userId, Logins = TestUsers.Discord(321), Settings = new() { Timezone = "UTC" } };
            user.Habits.Add(habit);
            db.Users.Add(user);
            await db.SaveChangesAsync();
            return habit.Id;
        });

        var result = await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().RemoveSlipsAsync(userId, habitId, day));

        result.Should().Be(SlipResult.Saved);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var habit = await db.Habits.Include(h => h.Slips).Include(h => h.MadeItDays).SingleAsync(h => h.Id == habitId);
            LetGoRules.DayOn(habit, day, TimeZoneInfo.Utc).Should().Be(new LetGoDay(day, LetGoDayState.Free, 0, false));
            habit.MadeItDays.Should().BeEmpty();
        });
    }
}
