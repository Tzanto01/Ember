using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>
/// A double tap (or two devices) can make two requests both see "no row yet" and both
/// insert. These tests let a competing request insert the row right before our save.
/// </summary>
[Collection("Integration")]
public class DoubleTapTests
{
    internal sealed class RaceInterceptor : SaveChangesInterceptor
    {
        public Func<string, Task>? Competitor { get; set; }

        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(
            DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            var competitor = Competitor;
            Competitor = null;
            if (competitor is not null)
                await competitor(eventData.Context!.Database.GetConnectionString()!);
            return result;
        }
    }

    private static async Task InsertFromOtherRequestAsync(string connectionString, Action<EmberDbContext> add)
    {
        var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
        await using var other = new EmberDbContext(options);
        add(other);
        await other.SaveChangesAsync();
    }

    [DockerFact]
    public async Task ResolveOrCreateDiscordUser_WhenAnotherRequestInsertedTheUserFirst_ReturnsThatUserAndKeepsOneRow()
    {
        var race = new RaceInterceptor();
        await using var host = await IntegrationTestHost.CreateAsync(configureDb: o => o.AddInterceptors(race));

        race.Competitor = c => InsertFromOtherRequestAsync(c, db => db.Users.Add(new User { Id = TestUsers.Id(700), Logins = TestUsers.Discord(700) }));

        var userId = await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().ResolveOrCreateDiscordUserAsync(700));
        userId.Should().Be(TestUsers.Id(700));

        var count = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.CountAsync(u => u.Id == TestUsers.Id(700)));
        count.Should().Be(1);
    }

    [DockerFact]
    public async Task CheckIn_WhenAnotherRequestLoggedTheSameDayFirst_UpdatesThatRowInsteadOfThrowing()
    {
        var race = new RaceInterceptor();
        var time = new FakeTimeProvider(new DateTimeOffset(2026, 1, 14, 12, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(time: time, configureDb: o => o.AddInterceptors(race));

        var habitId = await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var habit = new Habit
            {
                User = new User
                {
                    Id = TestUsers.Id(701), Logins = TestUsers.Discord(701),
                    HealthDataConsentAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), ConsentPolicyVersion = Ember.Core.Services.ConsentService.CurrentConsentPolicyVersion
                }, Name = "Stretch", CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
            };
            db.Habits.Add(habit);
            await db.SaveChangesAsync();
            return habit.Id;
        });

        race.Competitor = c => InsertFromOtherRequestAsync(c, db =>
            db.HabitLogs.Add(new HabitLog { HabitId = habitId, Date = new DateOnly(2026, 1, 14), Completed = false }));

        var result = await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().CheckInAsync(await TestUsers.UserIdAsync(sp, 701), habitId, new DateOnly(2026, 1, 14), completed: true));

        result.Should().Be(DayEditResult.Saved);
        var logs = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().HabitLogs.Where(l => l.HabitId == habitId).ToListAsync());
        logs.Should().ContainSingle().Which.Completed.Should().BeTrue();
    }

    [DockerFact]
    public async Task LowDay_WhenAnotherRequestMarkedTheSameDayFirst_StillSavesAndKeepsOneMark()
    {
        var race = new RaceInterceptor();
        var day = new DateOnly(2026, 1, 14);
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(new DateTimeOffset(2026, 1, 14, 12, 0, 0, TimeSpan.Zero)),
            configureDb: o => o.AddInterceptors(race));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Habits.Add(new Habit
            {
                User = new User
                {
                    Id = TestUsers.Id(702), Logins = TestUsers.Discord(702),
                    HealthDataConsentAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc), ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion
                }, Name = "Stretch", CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
            });
            await db.SaveChangesAsync();
        });

        race.Competitor = c => InsertFromOtherRequestAsync(c, db => db.DayMarks.Add(new DayMark { UserId = TestUsers.Id(702), Date = day, Kind = DayMarkKind.LowDay }));

        var result = await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().SetLowDayAsync(TestUsers.Id(702), day));

        result.Should().Be(DayEditResult.Saved);
        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().DayMarks.CountAsync(m => m.Date == day))).Should().Be(1);
    }
}
