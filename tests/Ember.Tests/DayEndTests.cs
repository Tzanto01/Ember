using System.Text.Json;
using Ember.Bot.Jobs;
using Ember.Bot.Modules;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>
/// "My day ends at" (<see cref="UserSettings.DayEndHour"/>): Core's rule against docs/contracts/fixtures/day-end-v1.json, the cases the web
/// app and the Android widget also have to match, and what check-ins, reminders and the bot's morning messages do before and after the hour.
/// </summary>
[Collection("Integration")]
public class DayEndTests
{
    private const long DiscordUser = 1840;
    private static readonly Guid UserId = TestUsers.Id(DiscordUser);
    private static readonly Guid HabitId = TestIds.Habit(1);

    // Monday 2027-01-11 and Tuesday 2027-01-12; Berlin is UTC+1.
    private static readonly DateOnly Monday = new(2027, 1, 11);
    private static readonly DateOnly Tuesday = Monday.AddDays(1);

    private sealed record DayCase(string Name, DateTime Utc, string Timezone, int DayEndHour, DateOnly Day);

    private sealed record StartCase(string Name, DateOnly Day, string Timezone, int DayEndHour, DateTime StartsAt);

    private static T[] Cases<T>(string section)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (!File.Exists(Path.Combine(dir!.FullName, "Ember.slnx"))) dir = dir.Parent;
        var json = File.ReadAllText(Path.Combine(dir.FullName, "docs", "contracts", "fixtures", "day-end-v1.json"));
        var cases = JsonElement.Parse(json).GetProperty(section).Deserialize<T[]>(new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        cases.Should().NotBeEmpty();
        return cases;
    }

    private static DateTimeOffset Berlin(DateOnly date, int hour, int minute = 0)
        => new DateTimeOffset(date.ToDateTime(new TimeOnly(hour, minute)), TimeSpan.FromHours(1)).ToUniversalTime();

    private static async Task<IntegrationTestHost> CreateHostAsync(FakeTimeProvider time, int dayEndHour, TimeOnly? reminder = null,
        int secondReminderMinutes = 0, ScheduleDays? days = null, bool start = false)
    {
        var host = await IntegrationTestHost.CreateAsync(start: start, time: time);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User
            {
                Id = UserId, Logins = TestUsers.Discord(DiscordUser), DiscordReminders = true,
                Settings = new() { Timezone = "Europe/Berlin", DayEndHour = dayEndHour, SecondReminderMinutes = secondReminderMinutes },
                HealthDataConsentAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion,
            });
            db.Habits.Add(new Habit
            {
                Id = HabitId, UserId = UserId, Name = "Stretch", CreatedAt = new DateTime(2026, 12, 1, 12, 0, 0, DateTimeKind.Utc),
                FrequencyType = days is null ? FrequencyType.Daily : FrequencyType.Weekdays, Days = days,
                ReminderTime = reminder,
                NextReminderUtc = reminder is { } at ? TimeZones.NextOccurrenceUtc(at, TimeZones.Find("Europe/Berlin")!, time.GetUtcNow().UtcDateTime.AddTicks(-1)) : null,
            });
            await db.SaveChangesAsync();
        });
        return host;
    }

    private static Task LogAsync(IntegrationTestHost host, DateOnly date) => host.WithScopeAsync(async sp =>
    {
        var db = sp.GetRequiredService<EmberDbContext>();
        db.HabitLogs.Add(new HabitLog { HabitId = HabitId, Date = date, Count = 1, Completed = true });
        await db.SaveChangesAsync();
    });

    private static Task<DateOnly> TodayAsync(IntegrationTestHost host)
        => host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().GetLocalTodayAsync(UserId));

    private static Task<DateTime?> SecondReminderAsync(IntegrationTestHost host)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits.Where(h => h.Id == HabitId).Select(h => h.SecondReminderUtc).SingleAsync());

    private static Task DispatchAsync(IntegrationTestHost host)
        => ActivatorUtilities.CreateInstance<ReminderDispatchJob>(host.Host.Services).RunAsync();

    [Fact]
    public void The_users_day_matches_the_shared_cases()
    {
        foreach (var c in Cases<DayCase>("dayCases"))
            TimeZones.LocalDay(c.Utc, TimeZones.Find(c.Timezone)!, c.DayEndHour).Should().Be(c.Day, c.Name);
    }

    [Fact]
    public void A_day_starts_at_the_shared_instants_and_not_a_moment_earlier()
    {
        foreach (var c in Cases<StartCase>("startCases"))
        {
            var tz = TimeZones.Find(c.Timezone)!;
            var start = TimeZones.DayStartUtc(c.Day, tz, c.DayEndHour);

            start.Should().Be(c.StartsAt, c.Name);
            TimeZones.LocalDay(start, tz, c.DayEndHour).Should().Be(c.Day, c.Name);
            TimeZones.LocalDay(start.AddSeconds(-1), tz, c.DayEndHour).Should().Be(c.Day.AddDays(-1), c.Name);
        }
    }

    [DockerFact]
    public async Task A_check_in_before_the_day_ends_is_the_day_befores_and_changing_the_setting_moves_nothing()
    {
        var time = new FakeTimeProvider(Berlin(Tuesday, 8));
        await using var host = await CreateHostAsync(time, dayEndHour: 10);
        await LogAsync(host, Monday.AddDays(-1));
        Task<List<string>> RowsAsync() => host.WithScopeAsync(async sp => (await sp.GetRequiredService<EmberDbContext>().HabitLogs.AsNoTracking()
            .OrderBy(l => l.Date).ToListAsync()).Select(l => $"{l.Id} {l.Date:yyyy-MM-dd} {l.Count} {l.Completed}").ToList());
        Task SetDayEndAsync(int hour) => host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(DayEndHour: hour)));

        (await TodayAsync(host)).Should().Be(Monday);
        await host.WithScopeAsync(async sp =>
        {
            var habits = sp.GetRequiredService<HabitService>();
            (await habits.AddCheckInAsync(UserId, HabitId, Monday)).Should().Be(DayEditResult.Saved);
            (await habits.AddCheckInAsync(UserId, HabitId, Tuesday)).Should().Be(DayEditResult.InFuture);
        });
        var rows = await RowsAsync();
        var habit = await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().GetHabitAsync(UserId, HabitId));
        HabitRules.ConsecutiveStreak(habit!, Monday, graceDays: 0, null).streak.Should().Be(2);

        await SetDayEndAsync(0);
        (await TodayAsync(host)).Should().Be(Tuesday);
        await SetDayEndAsync(10);
        (await TodayAsync(host)).Should().Be(Monday);
        (await RowsAsync()).Should().Equal(rows);

        time.SetUtcNow(Berlin(Tuesday, 10));
        (await TodayAsync(host)).Should().Be(Tuesday);
        (await RowsAsync()).Should().Equal(rows);
    }

    [DockerFact]
    public async Task A_habit_made_before_the_day_ends_starts_on_the_day_that_is_still_running()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Berlin(Tuesday, 2)), dayEndHour: 10);

        var (startedOn, checkIn) = await host.WithScopeAsync(async sp =>
        {
            var habits = sp.GetRequiredService<HabitService>();
            var habit = (await habits.AddHabitAsync(UserId, "Read", null)).Habit!;
            return (habit.StartedOn, await habits.AddCheckInAsync(UserId, habit.Id, Monday));
        });

        startedOn.Should().Be(Monday);
        checkIn.Should().Be(DayEditResult.Saved);
    }

    [DockerTheory]
    [InlineData(10, false, true, "still Monday, and Monday is open")]
    [InlineData(10, true, false, "Monday is done")]
    [InlineData(0, true, true, "without a day end 02:00 is Tuesday's, still open")]
    public async Task A_reminder_after_midnight_asks_about_the_day_it_belongs_to(int dayEndHour, bool mondayDone, bool sent, string why)
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Berlin(Tuesday, 2)), dayEndHour, new TimeOnly(2, 0));
        if (mondayDone) await LogAsync(host, Monday);

        await DispatchAsync(host);

        host.Discord.Messages.Should().HaveCount(sent ? 1 : 0, why);
    }

    [DockerTheory]
    [InlineData(ScheduleDays.Mon, 1)]
    [InlineData(ScheduleDays.Tue, 0)]
    public async Task A_weekday_habits_reminder_after_midnight_follows_the_users_weekday(ScheduleDays days, int sent)
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Berlin(Tuesday, 2)), dayEndHour: 10, new TimeOnly(2, 0), days: days);

        await DispatchAsync(host);

        host.Discord.Messages.Should().HaveCount(sent);
    }

    [DockerTheory]
    [InlineData(23, 50, 10, true)]
    [InlineData(23, 50, 0, false)]
    [InlineData(9, 50, 10, false)]
    public async Task A_second_reminder_and_a_snooze_stay_inside_the_users_day(int hour, int minute, int dayEndHour, bool allowed)
    {
        var now = Berlin(Tuesday, hour, minute);
        await using var host = await CreateHostAsync(new FakeTimeProvider(now), dayEndHour, new TimeOnly(hour, minute), secondReminderMinutes: 30);

        await DispatchAsync(host);

        host.Discord.Messages.Should().ContainSingle();
        (await SecondReminderAsync(host)).Should().Be(allowed ? now.UtcDateTime.AddMinutes(30) : null);
        (await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().SnoozeReminderAsync(UserId, HabitId, now))).Should().Be(allowed);
    }

    [DockerFact]
    public async Task Skipping_before_the_day_ends_silences_the_rest_of_that_day_only()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Berlin(Tuesday, 1)), dayEndHour: 10, new TimeOnly(9, 0));

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().SkipDayAsync(UserId, HabitId, Monday));

        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits.Where(h => h.Id == HabitId).Select(h => h.NextReminderUtc).SingleAsync()))
            .Should().Be(Berlin(Tuesday.AddDays(1), 9).UtcDateTime, "Tuesday 09:00 is still Monday");
    }

    [DockerFact]
    public async Task A_reminder_button_logs_the_day_the_reminder_belonged_to_until_that_day_is_over()
    {
        var time = new FakeTimeProvider(Berlin(Tuesday, 11, 59));
        await using var host = await CreateHostAsync(time, dayEndHour: 12);
        var sent = Berlin(Tuesday, 2).ToUnixTimeSeconds().ToString();
        Task<string?> ExpiredAsync() => host.WithScopeAsync(sp => CheckInButtonModule.ExpiredLineAsync(Ember.Bot.BotTexts.English,
            sp.GetRequiredService<HabitService>(), sp.GetRequiredService<UserSettingsService>(), time, UserId, sent, []));

        (await ExpiredAsync()).Should().BeNull();
        var (result, day, _) = await host.WithScopeAsync(sp => CheckInButtonModule.LogReminderDayAsync(
            sp.GetRequiredService<HabitService>(), sp.GetRequiredService<UserSettingsService>(), UserId, HabitId, sent, completed: true, null));
        (result, day).Should().Be((DayEditResult.Saved, Monday));

        time.SetUtcNow(Berlin(Tuesday, 12));
        (await ExpiredAsync()).Should().NotBeNull();
    }

    [DockerTheory]
    [InlineData(4, 10)]
    [InlineData(12, 12)]
    public async Task The_morning_check_in_about_yesterday_waits_until_yesterday_is_over(int dayEndHour, int sentAt)
    {
        var time = new FakeTimeProvider(Berlin(Tuesday, 9));
        await using var host = await CreateHostAsync(time, dayEndHour, start: true);
        await LogAsync(host, Monday.AddDays(-1));

        for (var hour = 9; hour <= 13; hour++)
        {
            time.SetUtcNow(Berlin(Tuesday, hour));
            await host.RunJobAsync(MissedDayReflectionJob.Key);
            host.Discord.Messages.Should().HaveCount(hour < sentAt ? 0 : 1, $"at {hour}:00");
        }

        host.Discord.Messages.Single().Text.Should().Contain("Stretch");
    }

    [DockerTheory]
    [InlineData(0, 9)]
    [InlineData(11, 11)]
    public async Task The_weekly_recap_comes_on_the_users_own_sunday_and_ends_with_their_saturday(int dayEndHour, int sentAt)
    {
        var sunday = Monday.AddDays(6);
        var time = new FakeTimeProvider(Berlin(sunday, 8));
        await using var host = await CreateHostAsync(time, dayEndHour, start: true);
        await LogAsync(host, sunday.AddDays(-1));

        for (var hour = 8; hour <= 12; hour++)
        {
            time.SetUtcNow(Berlin(sunday, hour));
            await host.RunJobAsync(WeeklySummaryJob.Key);
            host.Discord.Messages.Should().HaveCount(hour < sentAt ? 0 : 1, $"at {hour}:00");
        }

        host.Discord.Messages.Single().Text.Should().Contain("⚪⚪⚪⚪⚪⚪🟠", "the window's last day is Saturday");
    }

    [DockerFact]
    public async Task Furthest_west_with_the_latest_day_end_the_morning_check_in_still_sees_yesterdays_check_in()
    {
        // 12:00 on Tuesday in UTC-12 is Wednesday 00:00 UTC: the user's yesterday is two UTC dates back, as far as it gets.
        var time = new FakeTimeProvider(new DateTimeOffset(Tuesday.AddDays(1).ToDateTime(TimeOnly.MinValue), TimeSpan.Zero));
        await using var host = await CreateHostAsync(time, dayEndHour: 12, start: true);
        await host.WithScopeAsync(sp => sp.GetRequiredService<UserSettingsService>().UpdateAsync(UserId, new SettingsChange(Timezone: "Etc/GMT+12")));
        await LogAsync(host, Monday);

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        host.Discord.Messages.Should().BeEmpty("Monday is done");
    }
}
