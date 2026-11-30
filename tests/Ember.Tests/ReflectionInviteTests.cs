using Ember.Bot.Modules;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Integration")]
public class ReflectionInviteTests
{
    private const ulong UserId = 1601;

    [DockerFact]
    public async Task OpenHabits_ListsOnlyDailyHabitsStillToLogForThatDay()
    {
        var now = new DateTimeOffset(2026, 1, 14, 10, 0, 0, TimeSpan.Zero);
        var yesterday = new DateOnly(2026, 1, 13);
        var created = now.UtcDateTime.AddDays(-5);
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(now));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id((long)UserId), Logins = TestUsers.Discord((long)UserId), Settings = new() { Timezone = "UTC" } };
            var done = new Habit { Name = "Read", CreatedAt = created };
            done.Logs.Add(new HabitLog { Date = yesterday, Completed = true });
            var countedDown = new Habit { Name = "Walk", CreatedAt = created.AddMinutes(1) };
            countedDown.Logs.Add(new HabitLog { Date = yesterday, Completed = false });
            var skipped = new Habit { Name = "Floss", CreatedAt = created.AddMinutes(3) };
            skipped.Logs.Add(new HabitLog { Date = yesterday, Completed = false, Skipped = true });
            user.Habits.Add(new Habit { Name = "Stretch", CreatedAt = created.AddMinutes(2) });
            user.Habits.Add(done);
            user.Habits.Add(countedDown);
            user.Habits.Add(skipped);
            user.Habits.Add(new Habit { Name = "Nap", CreatedAt = created, PausedUntil = yesterday });
            user.Habits.Add(new Habit { Name = "Swim", CreatedAt = created, FrequencyType = FrequencyType.Weekly, WeeklyTarget = 2 });
            user.Habits.Add(new Habit { Name = "Journal", CreatedAt = now.UtcDateTime.AddDays(-1) });
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

        var open = await host.WithScopeAsync(async sp =>
            await ReflectDismissModule.OpenHabitsAsync(sp.GetRequiredService<HabitService>(), sp.GetRequiredService<UserSettingsService>(), await TestUsers.UserIdAsync(sp, UserId), yesterday));

        open.Select(h => h.Name).Should().Equal("Walk", "Stretch");
    }
}
