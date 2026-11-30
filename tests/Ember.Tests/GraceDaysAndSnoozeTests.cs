using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Integration")]
public class GraceDaysAndSnoozeTests
{
    private static readonly DateTimeOffset Now = new(2027, 1, 15, 9, 0, 0, TimeSpan.Zero);
    private static readonly Guid UserId = TestUsers.Id(1);

    private static async Task SeedUserAsync(IntegrationTestHost host, params Habit[] habits)
        => await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = UserId, Logins = TestUsers.Discord(1), Settings = new() { Timezone = "UTC" } };
            foreach (var habit in habits) user.Habits.Add(habit);
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

    [DockerFact]
    public async Task GraceDays_OfAnUnknownUser_DefaultToOne_AndSettingThemCreatesNoUser()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now));

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<UserSettingsService>();
            await service.UpdateAsync(UserId, new SettingsChange(GraceDaysPerWeek: 2));
            (await service.GetGraceDaysAsync(UserId)).Should().Be(1);
        });

        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.CountAsync())).Should().Be(0);
    }

    [DockerTheory]
    [InlineData(0, 0)]
    [InlineData(3, 3)]
    [InlineData(-1, 1)]
    [InlineData(4, 1)]
    public async Task Grace_days_outside_0_to_3_are_refused_and_the_stored_value_stays(int graceDays, int stored)
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now));
        await SeedUserAsync(host);

        var errors = await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(GraceDaysPerWeek: graceDays)));

        string[] expected = graceDays == stored ? [] : ["graceDaysPerWeek"];
        errors.Keys.Should().Equal(expected);
        (await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().GetGraceDaysAsync(UserId))).Should().Be(stored);
    }

    [DockerFact]
    public async Task Snooze_OfALetGoHabitWithAReminder_IsRefusedAndLeavesTheScheduleAlone()
    {
        var due = Now.UtcDateTime.AddMinutes(-1);
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now));
        await SeedUserAsync(host, new Habit
        {
            Name = "Smoking",
            Kind = HabitKind.LetGo,
            CreatedAt = Now.UtcDateTime.AddDays(-30),
            ReminderTime = new TimeOnly(9, 0),
            NextReminderUtc = due,
        });
        var habitId = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits.Select(h => h.Id).SingleAsync());

        var snoozed = await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().SnoozeReminderAsync(UserId, habitId, Now));

        snoozed.Should().BeFalse();
        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits.AsNoTracking().SingleAsync())).NextReminderUtc.Should().Be(due);
    }
}
