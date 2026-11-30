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
public class UserSettingsBaselineTests
{
    private static readonly Guid UserId = TestUsers.Id(31);

    private static DateTimeOffset Utc(int year, int month, int day, int hour, int minute, int second = 0)
        => new(year, month, day, hour, minute, second, TimeSpan.Zero);

    private static async Task SeedUserAsync(IntegrationTestHost host, string timezone, bool withHabit = false)
        => await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = UserId, Logins = TestUsers.Discord(31), Settings = new() { Timezone = timezone } };
            if (withHabit) user.Habits.Add(new Habit { Name = "Walk", CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc) });
            db.Users.Add(user);
            await db.SaveChangesAsync();
        });

    private static Task<T> InServiceAsync<T>(IntegrationTestHost host, Func<UserSettingsService, Task<T>> action)
        => host.WithScopeAsync(sp => action(sp.GetRequiredService<UserSettingsService>()));

    public static TheoryData<string, int, int, int, int, int, int, int, int> LocalDays => new()
    {
        { "Asia/Kolkata", 2027, 1, 14, 18, 29, 59, 1, 14 },
        { "Asia/Kolkata", 2027, 1, 14, 18, 30, 0, 1, 15 },
    };

    [DockerTheory]
    [MemberData(nameof(LocalDays))]
    public async Task LocalToday_FollowsTheStoredZone(
        string zone, int year, int month, int day, int hour, int minute, int second, int expectedMonth, int expectedDay)
    {
        var instant = Utc(year, month, day, hour, minute, second);
        var expectedYear = month == 12 && expectedMonth == 1 ? year + 1 : year;
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(instant));
        await SeedUserAsync(host, zone);

        (await InServiceAsync(host, s => s.GetLocalTodayAsync(UserId))).Should().Be(new DateOnly(expectedYear, expectedMonth, expectedDay));
    }

    [DockerTheory]
    [InlineData("Mars/Olympus")]
    [InlineData("")]
    public async Task LocalToday_FallsBackToTheUtcDayForAnUnknownStoredZone(string zone)
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Utc(2027, 1, 14, 23, 30, 0)));
        await SeedUserAsync(host, zone);

        (await InServiceAsync(host, s => s.GetLocalTodayAsync(UserId))).Should().Be(new DateOnly(2027, 1, 14));
    }

    [DockerFact]
    public async Task LocalToday_FallsBackToTheUtcDayForAMissingUser()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Utc(2027, 1, 14, 23, 30, 0)));

        (await InServiceAsync(host, s => s.GetLocalTodayAsync(Guid.NewGuid()))).Should().Be(new DateOnly(2027, 1, 14));
    }

    [DockerTheory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task DecliningTheConsentPrompt_HoldsItBackForThirtyLocalDaysCountedFromTheUsersLocalDay(bool holdsHabits)
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Utc(2027, 1, 14, 18, 40, 0)));
        await SeedUserAsync(host, "Asia/Kolkata", withHabit: holdsHabits);

        await host.WithScopeAsync(sp => sp.GetRequiredService<ConsentService>().DeclineConsentPromptAsync(UserId));

        var promptedOn = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.Where(u => u.Id == UserId).Select(u => u.ConsentPromptedOn).SingleAsync());
        promptedOn.Should().Be(new DateOnly(2027, 1, 15).AddDays(ConsentService.ConsentDeclineBackoffDays - 1));
    }

    [DockerFact]
    public async Task WithdrawingConsent_HoldsTheConsentPromptBackFromTheUsersLocalDay()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Utc(2027, 1, 15, 3, 40, 0)));
        await SeedUserAsync(host, "America/St_Johns", withHabit: true);
        await host.WithScopeAsync(sp => sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(UserId));

        (await host.WithScopeAsync(sp => sp.GetRequiredService<ConsentService>().WithdrawHealthDataConsentAsync(UserId))).Should().BeTrue();

        var promptedOn = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.Where(u => u.Id == UserId).Select(u => u.ConsentPromptedOn).SingleAsync());
        promptedOn.Should().Be(new DateOnly(2027, 1, 15).AddDays(ConsentService.ConsentDeclineBackoffDays - 1));
    }

    [DockerFact]
    public async Task MarkingTheConsentPromptShown_RecordsTheUsersLocalDayNotTheUtcDay()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Utc(2027, 1, 14, 18, 40, 0)));
        await SeedUserAsync(host, "Asia/Kolkata", withHabit: true);

        await host.WithScopeAsync(sp => sp.GetRequiredService<ConsentService>().MarkConsentPromptedAsync(UserId));

        var promptedOn = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.Where(u => u.Id == UserId).Select(u => u.ConsentPromptedOn).SingleAsync());
        promptedOn.Should().Be(new DateOnly(2027, 1, 15));
    }

    [DockerFact]
    public async Task Language_IsEnglishForAnUnknownUser_AndSettingItCreatesNoUser()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<UserSettingsService>();
            await service.UpdateAsync(UserId, new SettingsChange(Language: "de"));
            (await service.GetLanguageAsync(UserId)).Should().Be("en");
        });

        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.CountAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task Language_ReturnsWhatWasSetForTheUser()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);
        await SeedUserAsync(host, "UTC");

        (await InServiceAsync(host, s => s.GetLanguageAsync(UserId))).Should().Be("en");
        await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(Language: "de")));

        (await InServiceAsync(host, s => s.GetLanguageAsync(UserId))).Should().Be("de");
    }

    [DockerFact]
    public async Task ShowStreaks_IsOffWithoutAnAccount_AndNeverAsksTheStreaksQuestion()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var settings = sp.GetRequiredService<UserSettingsService>();
            (await settings.GetShowStreaksAsync(UserId)).Should().BeFalse();
            (await sp.GetRequiredService<UserSettingsService>().GetShowStreaksAsync(await TestUsers.UserIdAsync(sp, 77UL))).Should().BeFalse();
            (await settings.NeedsStreaksQuestionAsync(UserId)).Should().BeFalse();
            (await sp.GetRequiredService<UserSettingsService>().NeedsStreaksQuestionAsync(await TestUsers.UserIdAsync(sp, 77UL))).Should().BeFalse();
        });
    }

    [DockerTheory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task SettingShowStreaksForANewDiscordUser_CreatesTheUserStoresTheChoiceAndMarksTheStreaksTipSeen(bool show)
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        await host.WithScopeAsync(async sp => await sp.GetRequiredService<UserSettingsService>().UpdateAsync(await TestUsers.ResolveOrCreateAsync(sp, 78UL), new SettingsChange(ShowStreaks: show)));

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var id = await service.FindDiscordUserAsync(78);
            id.Should().NotBe(Guid.Empty);
            (await sp.GetRequiredService<UserSettingsService>().GetShowStreaksAsync(await TestUsers.UserIdAsync(sp, 78UL))).Should().Be(show);
            (await sp.GetRequiredService<UserSettingsService>().NeedsStreaksQuestionAsync(await TestUsers.UserIdAsync(sp, 78UL))).Should().BeFalse();
            (await sp.GetRequiredService<EmberDbContext>().Users.Where(u => u.Id == id).Select(u => u.Settings.TipsSeen).SingleAsync())
                .Should().Contain(UserSettings.StreaksTip);
        });
    }

    [DockerFact]
    public async Task A_change_whose_save_meets_another_account_write_is_applied_on_top_of_it()
    {
        var race = new DoubleTapTests.RaceInterceptor();
        await using var host = await IntegrationTestHost.CreateAsync(start: false, configureDb: o => o.AddInterceptors(race));
        await SeedUserAsync(host, "UTC");
        race.Competitor = async connectionString =>
        {
            var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
            await using var other = new EmberDbContext(options);
            var user = await other.Users.SingleAsync(u => u.Id == UserId);
            user.Settings = user.Settings with { Language = "de" };
            user.ConcurrencyStamp = Guid.NewGuid().ToString();
            await other.SaveChangesAsync();
        };

        var errors = await InServiceAsync(host, s => s.UpdateAsync(UserId, new SettingsChange(Timezone: "Europe/Berlin")));

        errors.Should().BeEmpty();
        var stored = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users
            .Where(u => u.Id == UserId).Select(u => new { u.Settings.Timezone, u.Settings.Language }).SingleAsync());
        stored.Timezone.Should().Be("Europe/Berlin");
        stored.Language.Should().Be("de");
    }

    [DockerFact]
    public async Task A_settings_save_writes_only_the_settings_it_changes_so_a_tip_marked_meanwhile_stays()
    {
        var race = new DoubleTapTests.RaceInterceptor();
        await using var host = await IntegrationTestHost.CreateAsync(start: false, configureDb: o => o.AddInterceptors(race));
        await SeedUserAsync(host, "UTC");
        race.Competitor = async connectionString =>
        {
            var options = new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options;
            await using var other = new EmberDbContext(options);
            await new UserSettingsService(other, TimeProvider.System).MarkTipSeenAsync(UserId, UserSettings.StreaksTip);
        };

        await InServiceAsync(host, s => s.UpdateAsync(UserId, new SettingsChange(CalmMode: true)));

        var stored = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users
            .Where(u => u.Id == UserId).Select(u => new { u.Settings.CalmMode, u.Settings.TipsSeen }).SingleAsync());
        stored.CalmMode.Should().BeTrue();
        stored.TipsSeen.Should().Contain(UserSettings.StreaksTip);
    }

    [DockerFact]
    public async Task NeedsStreaksQuestion_IsTrueForAFreshAccountAndFalseOnceStreaksAreOnOrTheTipIsSeen()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);
        await SeedUserAsync(host, "UTC");

        (await InServiceAsync(host, s => s.NeedsStreaksQuestionAsync(UserId))).Should().BeTrue();
        await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().MarkTipSeenAsync(UserId, UserSettings.StreaksTip));

        (await InServiceAsync(host, s => s.NeedsStreaksQuestionAsync(UserId))).Should().BeFalse();
    }

    [DockerFact]
    public async Task HasTimezoneSet_IsFalseForNoUserAndForUtc_AndTrueOnceARealZoneIsStored()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        (await InServiceAsync(host, s => s.HasTimezoneSetAsync(UserId))).Should().BeFalse();
        await SeedUserAsync(host, "UTC");
        (await InServiceAsync(host, s => s.HasTimezoneSetAsync(UserId))).Should().BeFalse();

        await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(Timezone: "Europe/Berlin")));
        (await InServiceAsync(host, s => s.HasTimezoneSetAsync(UserId))).Should().BeTrue();

        await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(Timezone: "UTC")));
        (await InServiceAsync(host, s => s.HasTimezoneSetAsync(UserId))).Should().BeFalse();
    }

    [DockerFact]
    public async Task SettingTimezoneOrGraceDaysForANewDiscordUser_CreatesTheUserWithTheValue()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            await sp.GetRequiredService<UserSettingsService>().UpdateAsync(await TestUsers.ResolveOrCreateAsync(sp, 79UL), new SettingsChange(Timezone: "Asia/Tokyo"));
            await sp.GetRequiredService<UserSettingsService>().UpdateAsync(await TestUsers.ResolveOrCreateAsync(sp, 80UL), new SettingsChange(GraceDaysPerWeek: 3));
        });

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            (await sp.GetRequiredService<UserSettingsService>().HasTimezoneSetAsync(await TestUsers.UserIdAsync(sp, 79UL))).Should().BeTrue();
            (await sp.GetRequiredService<UserSettingsService>().GetGraceDaysAsync(await TestUsers.UserIdAsync(sp, 80UL))).Should().Be(3);
        });
    }

    [DockerFact]
    public async Task A_change_from_a_scope_that_loaded_the_account_earlier_keeps_what_another_scope_stored_since()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);
        await SeedUserAsync(host, "UTC");

        await host.WithScopeAsync(async sp =>
        {
            var earlier = await sp.GetRequiredService<EmberDbContext>().Users.SingleAsync(u => u.Id == UserId);
            await host.WithScopeAsync(other => other.GetRequiredService<UserSettingsService>()
                .UpdateAsync(UserId, new SettingsChange(Theme: "tidepool", GraceDaysPerWeek: 3)));

            await sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(CalmMode: true, GraceDaysPerWeek: 1));

            (earlier.Settings.Theme, earlier.Settings.CalmMode, earlier.Settings.GraceDaysPerWeek).Should().Be(("tidepool", true, 1));
        });

        var stored = await InServiceAsync(host, s => s.GetAsync(UserId));
        (stored.Theme, stored.CalmMode, stored.GraceDaysPerWeek).Should().Be(("tidepool", true, 1));
    }
}
