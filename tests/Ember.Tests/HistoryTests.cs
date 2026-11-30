using Discord;
using Ember.Bot.Modules;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Integration")]
public class HistoryTests
{
    private const ulong UserId = 4242;
    private static readonly Guid HabitId = Ids.LegacyId(IdKind.Habit, 7);

    private static List<ActionRowComponent> Rows(MessageComponent components) =>
        components.Components.OfType<ActionRowComponent>().ToList();

    private static List<ButtonComponent> Buttons(MessageComponent components) =>
        Rows(components).SelectMany(r => r.Components).OfType<ButtonComponent>().ToList();

    [Fact]
    public void BuildGrid_ShowsEachDayStateAsAGentleButton()
    {
        var days = new List<HabitDay>
        {
            new(new DateOnly(2027, 1, 4), DayState.BeforeStart, null, 0),
            new(new DateOnly(2027, 1, 5), DayState.Done, true, 1),
            new(new DateOnly(2027, 1, 6), DayState.NotDone, false, 0),
            new(new DateOnly(2027, 1, 7), DayState.NotDone, null, 0),
            new(new DateOnly(2027, 1, 8), DayState.LowDay, null, 0),
            new(new DateOnly(2027, 1, 9), DayState.LowDay, true, 1),
            new(new DateOnly(2027, 1, 10), DayState.Paused, null, 0),
            new(new DateOnly(2027, 1, 11), DayState.Pending, null, 0),
        };

        var buttons = Buttons(HistoryModule.BuildGrid(Ember.Bot.BotTexts.English, UserId, HabitId, days, new HashSet<DateOnly>()));

        buttons.Select(b => b.Label).Should().Equal(
            "Mon 4", "Tue 5 ✅", "Wed 6 ➖", "Thu 7 ▫️", "Fri 8 🌙", "Sat 9 🌙✅", "Sun 10 ⏸️", "Mon 11 ▫️");
        buttons.Select(b => b.IsDisabled).Should().Equal(true, false, false, false, false, false, false, false);
        buttons.Should().NotContain(b => b.Style == ButtonStyle.Danger);
        buttons[1].CustomId.Should().Be($"history:day:{UserId}:{HabitId}:20270105");
    }

    [Fact]
    public void BuildGrid_FourteenDays_FitsInFourRowsWithALowDayMenu()
    {
        var today = new DateOnly(2027, 1, 20);
        var days = Enumerable.Range(0, HistoryModule.Days)
            .Select(i => new HabitDay(today.AddDays(i - HistoryModule.Days + 1), DayState.NotDone, null, 0))
            .ToList();

        var grid = HistoryModule.BuildGrid(Ember.Bot.BotTexts.English, UserId, HabitId, days, new HashSet<DateOnly> { today.AddDays(-3) });

        Rows(grid).Should().HaveCount(4);
        Rows(grid).Should().OnlyContain(r => r.Components.Count <= 5);
        Buttons(grid).Should().HaveCount(14);
        var menu = Rows(grid).SelectMany(r => r.Components).OfType<SelectMenuComponent>().Single();
        menu.CustomId.Should().Be($"history:low:{UserId}:{HabitId}");
        menu.Options.Should().HaveCount(14);
        menu.Options.Single(o => o.Value == "20270117").Description.Should().Contain("low day");
        menu.Options.Where(o => o.Value != "20270117").Should().OnlyContain(o => o.Description == null);
    }

    [DockerFact]
    public async Task CycleDay_GoesFromNotLoggedToDoneToNotDoneAndBack()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2027, 1, 10, 12, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        var habitId = await AddHabitAsync(host);
        time.SetUtcNow(new DateTimeOffset(2027, 1, 15, 12, 0, 0, TimeSpan.Zero));
        var day = new DateOnly(2027, 1, 12);

        var seen = new List<bool?>();
        for (var tap = 0; tap < 3; tap++)
        {
            await host.WithScopeAsync(async sp => await HistoryModule.CycleDayAsync(sp.GetRequiredService<HabitService>(), sp.GetRequiredService<UserSettingsService>(),
                await TestUsers.UserIdAsync(sp, UserId), habitId, day, null));
            seen.Add(await host.WithScopeAsync(async sp =>
                (await sp.GetRequiredService<HabitService>().GetHabitDaysAsync(await TestUsers.UserIdAsync(sp, UserId), habitId, 4))![0].Completed));
        }

        seen.Should().Equal(true, false, null);
    }

    [DockerFact]
    public async Task CycleDay_BeforeTheHabitStarted_IsRefused()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2027, 1, 10, 12, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        var habitId = await AddHabitAsync(host);

        var result = await host.WithScopeAsync(async sp =>
            await HistoryModule.CycleDayAsync(sp.GetRequiredService<HabitService>(), sp.GetRequiredService<UserSettingsService>(), await TestUsers.UserIdAsync(sp, UserId), habitId, new DateOnly(2027, 1, 9), null));

        result.Should().Be(DayEditResult.BeforeHabitStart);
    }

    [DockerFact]
    public async Task ToggleLowDay_SetsThenClears_AndNeedsConsent()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2027, 1, 10, 12, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        var day = new DateOnly(2027, 1, 8);

        var withoutConsent = await host.WithScopeAsync(async sp => await HistoryModule.ToggleLowDayAsync(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, UserId), day));
        await AddHabitAsync(host);
        await host.WithScopeAsync(async sp => await HistoryModule.ToggleLowDayAsync(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, UserId), day));
        var afterSet = await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().GetLowDaysAsync(await TestUsers.UserIdAsync(sp, UserId)));
        await host.WithScopeAsync(async sp => await HistoryModule.ToggleLowDayAsync(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, UserId), day));
        var afterClear = await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().GetLowDaysAsync(await TestUsers.UserIdAsync(sp, UserId)));

        withoutConsent.Should().Be(DayEditResult.ConsentRequired);
        afterSet.Should().Equal(day);
        afterClear.Should().BeEmpty();
    }

    [DockerFact]
    public async Task FixingLastWeekFromTheHistoryGrid_GivesTheHandCalculatedStreak()
    {
        var time = new FakeTimeProvider(new DateTimeOffset(2027, 1, 5, 12, 0, 0, TimeSpan.Zero));
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        var habitId = await AddHabitAsync(host);
        time.SetUtcNow(new DateTimeOffset(2027, 1, 20, 12, 0, 0, TimeSpan.Zero));

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var settings = sp.GetRequiredService<UserSettingsService>();
            var userId = await TestUsers.UserIdAsync(sp, UserId);
            foreach (var d in new[] { 13, 14, 15, 17, 18, 19 })
                await HistoryModule.CycleDayAsync(service, settings, userId, habitId, new DateOnly(2027, 1, d), null);
            for (var tap = 0; tap < 3; tap++)
                await HistoryModule.CycleDayAsync(service, settings, userId, habitId, new DateOnly(2027, 1, 12), null);
            await HistoryModule.ToggleLowDayAsync(service, userId, new DateOnly(2027, 1, 16));
        });

        var (streak, graceUsed, last7) = await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var habit = (await service.GetHabitAsync(await TestUsers.UserIdAsync(sp, UserId), habitId))!;
            var today = await sp.GetRequiredService<UserSettingsService>().GetLocalTodayAsync(await TestUsers.UserIdAsync(sp, UserId));
            var lowDays = await service.GetLowDaysAsync(await TestUsers.UserIdAsync(sp, UserId));
            var (s, g) = HabitRules.ConsecutiveStreak(habit, today, await sp.GetRequiredService<UserSettingsService>().GetGraceDaysAsync(await TestUsers.UserIdAsync(sp, UserId)), lowDays);
            return (s, g, HabitRules.FlexibleStreak(habit, today, 7, lowDays, TimeZoneInfo.Utc));
        });

        streak.Should().Be(6);
        graceUsed.Should().Be(0);
        last7.Should().Be(6);
    }

    private static Task<Guid> AddHabitAsync(IntegrationTestHost host) => host.WithScopeAsync(async sp =>
    {
        var service = sp.GetRequiredService<HabitService>();
        await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, UserId));
        return (await service.AddHabitAsync(await TestUsers.UserIdAsync(sp, UserId), "Stretch", null)).Habit!.Id;
    });
}
