using Discord;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Jobs;
using Ember.Bot.Modules;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>Contract v1.8: reminder buttons close, and the one second reminder.</summary>
[Collection("Integration")]
public class ReminderMessageTests
{
    private const long DiscordUser = 10;
    private static readonly ulong Channel = TestDiscordDmSender.ChannelOf(DiscordUser);

    // Friday 2027-01-15, 09:00 in Berlin (UTC+1).
    private static readonly DateTimeOffset Now = new(2027, 1, 15, 8, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2027, 1, 15);

    private static async Task<IntegrationTestHost> CreateHostAsync(FakeTimeProvider time, int secondReminderMinutes, params Habit[] habits)
    {
        var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User
            {
                Id = TestUsers.Id(DiscordUser),
                Logins = TestUsers.Discord(DiscordUser),
                DiscordReminders = true,
                Settings = new() { Timezone = "Europe/Berlin", SecondReminderMinutes = secondReminderMinutes },
                HealthDataConsentAt = Now.UtcDateTime,
                ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion,
            });
            db.Habits.AddRange(habits);
            await db.SaveChangesAsync();
        });
        return host;
    }

    private static Habit DueHabit(int id, TimeOnly? reminderTime = null, DateTime? nextUtc = null) => new()
    {
        Id = TestIds.Habit(id),
        UserId = TestUsers.Id(DiscordUser),
        Name = $"Habit {id}",
        ReminderTime = reminderTime ?? new TimeOnly(9, 0),
        NextReminderUtc = nextUtc ?? Now.UtcDateTime,
        CreatedAt = Now.UtcDateTime.AddDays(-30),
    };

    private static Task RunJobAsync(IntegrationTestHost host)
        => ActivatorUtilities.CreateInstance<ReminderDispatchJob>(host.Host.Services).RunAsync();

    private static Task<List<ReminderMessage>> OpenMessagesAsync(IntegrationTestHost host)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().ReminderMessages.AsNoTracking().ToListAsync());

    private static Task<DateTime?> SecondReminderAsync(IntegrationTestHost host, Guid habitId)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits
            .Where(h => h.Id == habitId).Select(h => h.SecondReminderUtc).SingleAsync());

    private static Task CheckInAsync(IntegrationTestHost host, Guid habitId)
        => host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>()
            .CheckInAsync(TestUsers.Id(DiscordUser), habitId, Today, completed: true));

    private static IEnumerable<string?> ButtonIds(MessageComponent? components)
        => components!.Components.OfType<ActionRowComponent>().SelectMany(r => r.Components).OfType<ButtonComponent>().Select(b => b.CustomId);

    [DockerFact]
    public async Task A_sent_reminder_is_remembered_and_closes_at_10_the_next_morning()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 0, DueHabit(1));

        await RunJobAsync(host);

        var first = host.Discord.Messages.Should().ContainSingle().Subject;
        (await OpenMessagesAsync(host)).Should().ContainSingle().Which.Should().BeEquivalentTo(
            new { HabitId = (Guid?)TestIds.Habit(1), RoutineId = (Guid?)null, Date = Today, ChannelId = Channel, first.MessageId });

        time.SetUtcNow(new DateTimeOffset(2027, 1, 16, 8, 59, 0, TimeSpan.Zero));
        await RunJobAsync(host);
        host.Discord.Changes.Should().BeEmpty();

        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, ReminderDm.ClosedLine(Ember.Bot.BotTexts.English)));
        (await OpenMessagesAsync(host)).Should().ContainSingle().Which.Date.Should().Be(Today.AddDays(1));
    }

    [DockerFact]
    public async Task A_reminder_closes_as_logged_once_its_habit_is_done_on_the_web()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 0, DueHabit(1));
        await RunJobAsync(host);
        var first = host.Discord.Messages.Single();

        await CheckInAsync(host, TestIds.Habit(1));
        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);
        await RunJobAsync(host);

        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, ReminderDm.LoggedLine(Ember.Bot.BotTexts.English)));
        (await OpenMessagesAsync(host)).Should().BeEmpty();
    }

    [DockerFact]
    public async Task A_let_go_habits_check_in_is_one_quiet_message_with_no_action_buttons_never_remembered_and_never_followed_by_a_second_reminder()
    {
        var time = new FakeTimeProvider(Now);
        var letGo = DueHabit(1);
        letGo.Kind = HabitKind.LetGo;
        await using var host = await CreateHostAsync(time, 30, letGo);

        await RunJobAsync(host);

        var dm = host.Discord.Messages.Should().ContainSingle().Subject;
        dm.Text.Should().Be("A quiet check-in for Habit 1. If anything happened today, you can note it in Ember.");
        ButtonIds(dm.Components).Should().Equal($"discordreminders:stop:{DiscordUser}");
        (await OpenMessagesAsync(host)).Should().BeEmpty();
        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().BeNull();

        time.Advance(TimeSpan.FromMinutes(31));
        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle();
    }

    [DockerFact]
    public async Task A_remembered_reminder_is_deleted_with_its_habit()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), 0, DueHabit(1));
        await RunJobAsync(host);

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().DeleteHabitAsync(TestUsers.Id(DiscordUser), TestIds.Habit(1)));

        (await OpenMessagesAsync(host)).Should().BeEmpty();
    }

    [DockerFact]
    public async Task Done_or_skip_after_10_the_next_morning_closes_the_message_instead_of_logging()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 0, DueHabit(1));
        var sent = Now.ToUnixTimeSeconds().ToString();
        var buttons = new ComponentBuilder()
            .WithButton("Done ✅", $"checkin:done:{TestIds.Habit(1)}:{sent}", ButtonStyle.Success)
            .WithButton("Skip for today", $"checkin:skip:{TestIds.Habit(1)}:{sent}", ButtonStyle.Secondary)
            .Build().Components;
        Task<string?> ExpiredLine(string timestamp) => host.WithScopeAsync(sp =>
            CheckInButtonModule.ExpiredLineAsync(Ember.Bot.BotTexts.English, sp.GetRequiredService<HabitService>(), sp.GetRequiredService<UserSettingsService>(), time,
                TestUsers.Id(DiscordUser), timestamp, buttons));

        time.SetUtcNow(new DateTimeOffset(2027, 1, 16, 8, 59, 0, TimeSpan.Zero));
        (await ExpiredLine(sent)).Should().BeNull();

        time.Advance(TimeSpan.FromMinutes(1));
        (await ExpiredLine(sent)).Should().Be(ReminderDm.ClosedLine(Ember.Bot.BotTexts.English));
        (await ExpiredLine("not-a-timestamp")).Should().BeNull();

        await CheckInAsync(host, TestIds.Habit(1));
        (await ExpiredLine(sent)).Should().Be(ReminderDm.LoggedLine(Ember.Bot.BotTexts.English));
    }

    [DockerFact]
    public async Task The_second_reminder_follows_once_after_the_delay_and_replaces_the_first_message()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 30, DueHabit(1));
        await RunJobAsync(host);
        var first = host.Discord.Messages.Single();

        time.Advance(TimeSpan.FromMinutes(29));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(1);

        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        var second = host.Discord.Messages.Should().HaveCount(2).And.Subject.Last();
        second.Text.Should().Be("🔔 One more nudge for **Habit 1**, in case the first one got buried. Did you get to it today?");
        var at = time.GetUtcNow().ToUnixTimeSeconds();
        ButtonIds(second.Components).Should().Equal($"checkin:done:{TestIds.Habit(1)}:{at}", $"checkin:skip:{TestIds.Habit(1)}:{at}", $"checkin:snooze:{TestIds.Habit(1)}:{at}", "discordreminders:stop:10");
        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, null));
        (await OpenMessagesAsync(host)).Should().ContainSingle().Which.MessageId.Should().Be(second.MessageId);

        time.Advance(TimeSpan.FromHours(3));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(2);
    }

    [DockerFact]
    public async Task A_first_message_that_cannot_be_deleted_is_closed_instead()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 15, DueHabit(1));
        host.Discord.DeleteSucceeds = false;
        await RunJobAsync(host);
        var first = host.Discord.Messages.Single();

        time.Advance(TimeSpan.FromMinutes(15));
        await RunJobAsync(host);

        host.Discord.Changes.Should().Equal(
            new ChangedDiscordDm(Channel, first.MessageId, null),
            new ChangedDiscordDm(Channel, first.MessageId, ReminderDm.ClosedLine(Ember.Bot.BotTexts.English)));
        (await OpenMessagesAsync(host)).Should().ContainSingle().Which.MessageId.Should().NotBe(first.MessageId);
    }

    [DockerFact]
    public async Task No_second_reminder_when_the_habit_was_done_or_paused_meanwhile_or_the_setting_is_off()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 15, DueHabit(1), DueHabit(2));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(2);

        await CheckInAsync(host, TestIds.Habit(1));
        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().PauseHabitAsync(TestUsers.Id(DiscordUser), TestIds.Habit(2), Today));
        time.Advance(TimeSpan.FromMinutes(15));
        await RunJobAsync(host);

        host.Discord.Messages.Should().HaveCount(2);
        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().BeNull();
        (await SecondReminderAsync(host, TestIds.Habit(2))).Should().BeNull();
    }

    [DockerFact]
    public async Task A_skip_for_today_from_any_channel_drops_the_pending_second_reminder_and_a_skip_for_yesterday_does_not()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 15, DueHabit(1), DueHabit(2), DueHabit(3));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(3);

        await host.WithScopeAsync(async sp =>
        {
            var habits = sp.GetRequiredService<HabitService>();
            await habits.CheckInAsync(TestUsers.Id(DiscordUser), TestIds.Habit(1), Today, completed: false);
            await habits.CheckInAsync(TestUsers.Id(DiscordUser), TestIds.Habit(2), Today.AddDays(-1), completed: false);
        });
        time.Advance(TimeSpan.FromMinutes(15));
        await RunJobAsync(host);

        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().BeNull();
        host.Discord.Messages.Skip(3).Select(m => m.Text).Should().BeEquivalentTo(
            "🔔 One more nudge for **Habit 2**, in case the first one got buried. Did you get to it today?",
            "🔔 One more nudge for **Habit 3**, in case the first one got buried. Did you get to it today?");
    }

    [DockerFact]
    public async Task No_second_reminder_once_a_weekly_habits_target_is_met_meanwhile()
    {
        var weekly = DueHabit(1);
        weekly.FrequencyType = FrequencyType.Weekly;
        weekly.WeeklyTarget = 2;
        weekly.Logs.Add(new HabitLog { Date = Today.AddDays(-3), Completed = true });
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 15, weekly);
        await RunJobAsync(host);
        host.Discord.Messages.Should().ContainSingle();
        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().NotBeNull();

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>()
            .CheckInAsync(TestUsers.Id(DiscordUser), TestIds.Habit(1), Today.AddDays(-1), completed: true));
        time.Advance(TimeSpan.FromMinutes(15));
        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle();
        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().BeNull();
    }

    [DockerFact]
    public async Task No_second_reminder_is_planned_while_the_setting_is_off()
    {
        await using var host = await CreateHostAsync(new FakeTimeProvider(Now), 0, DueHabit(1));

        await RunJobAsync(host);

        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().BeNull();
    }

    [DockerFact]
    public async Task A_snooze_replaces_the_pending_second_reminder()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await CreateHostAsync(time, 30, DueHabit(1));
        await RunJobAsync(host);
        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().Be(Now.UtcDateTime.AddMinutes(30));

        (await host.WithScopeAsync(sp => sp.GetRequiredService<ReminderService>().SnoozeReminderAsync(TestUsers.Id(DiscordUser), TestIds.Habit(1), Now))).Should().BeTrue();
        time.Advance(TimeSpan.FromMinutes(30));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(1);

        time.Advance(TimeSpan.FromMinutes(30));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(2).And.Subject.Last().Text.Should().Contain("Snoozed reminder");

        time.Advance(TimeSpan.FromMinutes(30));
        await RunJobAsync(host);
        host.Discord.Messages.Should().HaveCount(2);
    }

    [DockerFact]
    public async Task No_second_reminder_on_another_local_day()
    {
        var lateUtc = new DateTime(2027, 1, 15, 22, 45, 0, DateTimeKind.Utc);
        var late = DueHabit(1, new TimeOnly(23, 45), lateUtc);
        var crossed = DueHabit(2, nextUtc: new DateTime(2027, 1, 16, 8, 0, 0, DateTimeKind.Utc));
        crossed.SecondReminderUtc = new DateTime(2027, 1, 15, 22, 50, 0, DateTimeKind.Utc);
        var time = new FakeTimeProvider(new DateTimeOffset(lateUtc));
        await using var host = await CreateHostAsync(time, 30, late, crossed);

        await RunJobAsync(host);
        host.Discord.Messages.Should().ContainSingle().Which.Text.Should().Contain("Habit 1");
        (await SecondReminderAsync(host, TestIds.Habit(1))).Should().BeNull();

        time.Advance(TimeSpan.FromMinutes(30));
        await RunJobAsync(host);

        host.Discord.Messages.Should().ContainSingle();
        (await SecondReminderAsync(host, TestIds.Habit(2))).Should().BeNull();
    }

    [DockerFact]
    public async Task A_routine_gets_one_second_reminder_listing_what_is_still_open_and_it_closes_once_all_are_done()
    {
        var time = new FakeTimeProvider(Now);
        Habit Member(int id, int position) => new()
        {
            Id = TestIds.Habit(id),
            UserId = TestUsers.Id(DiscordUser),
            Name = $"Habit {id}",
            RoutinePosition = position,
            CreatedAt = Now.UtcDateTime.AddDays(-30),
        };
        var done = Member(2, 1);
        done.Logs.Add(new HabitLog { Date = Today, Count = 1, Completed = true });
        await using var host = await CreateHostAsync(time, 15, Member(1, 0), done);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Routines.Add(new Routine
            {
                Id = TestIds.Routine(1),
                UserId = TestUsers.Id(DiscordUser),
                Name = "Morning",
                ReminderTime = new TimeOnly(9, 0),
                NextReminderUtc = Now.UtcDateTime,
            });
            await db.SaveChangesAsync();
            await db.Habits.ExecuteUpdateAsync(s => s.SetProperty(h => h.RoutineId, TestIds.Routine(1)));
        });
        await RunJobAsync(host);
        var first = host.Discord.Messages.Single();

        time.Advance(TimeSpan.FromMinutes(15));
        await RunJobAsync(host);

        var second = host.Discord.Messages.Should().HaveCount(2).And.Subject.Last();
        second.Text.Should().Be("🔔 One more nudge for your **Morning** routine. Still open today:\n• Habit 1");
        ButtonIds(second.Components).Should().Equal($"checkin:done:{TestIds.Habit(1)}:{time.GetUtcNow().ToUnixTimeSeconds()}", "discordreminders:stop:10");
        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, null));
        (await OpenMessagesAsync(host)).Should().ContainSingle().Which.Should().BeEquivalentTo(
            new { HabitId = (Guid?)null, RoutineId = (Guid?)TestIds.Routine(1), second.MessageId });

        await CheckInAsync(host, TestIds.Habit(1));
        time.Advance(TimeSpan.FromHours(1));
        await RunJobAsync(host);

        host.Discord.Messages.Should().HaveCount(2);
        host.Discord.Changes.Last().Should().Be(new ChangedDiscordDm(Channel, second.MessageId, ReminderDm.LoggedLine(Ember.Bot.BotTexts.English)));
        (await OpenMessagesAsync(host)).Should().BeEmpty();
    }

    [DockerFact]
    public async Task A_routine_reminder_with_a_rest_day_member_closes_as_logged_once_the_members_due_today_are_done_on_the_web()
    {
        var time = new FakeTimeProvider(Now);
        var daily = new Habit
        {
            Id = TestIds.Habit(1), UserId = TestUsers.Id(DiscordUser), Name = "Habit 1", RoutinePosition = 0, CreatedAt = Now.UtcDateTime.AddDays(-30),
        };
        var mondays = new Habit
        {
            Id = TestIds.Habit(2), UserId = TestUsers.Id(DiscordUser), Name = "Habit 2", RoutinePosition = 1, CreatedAt = Now.UtcDateTime.AddDays(-30),
            FrequencyType = FrequencyType.Weekdays, Days = ScheduleDays.Mon,
        };
        await using var host = await CreateHostAsync(time, 0, daily, mondays);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Routines.Add(new Routine
            {
                Id = TestIds.Routine(1),
                UserId = TestUsers.Id(DiscordUser),
                Name = "Morning",
                ReminderTime = new TimeOnly(9, 0),
                NextReminderUtc = Now.UtcDateTime,
            });
            await db.SaveChangesAsync();
            await db.Habits.ExecuteUpdateAsync(s => s.SetProperty(h => h.RoutineId, TestIds.Routine(1)));
        });
        await RunJobAsync(host);
        var first = host.Discord.Messages.Should().ContainSingle().Subject;
        first.Text.Should().Contain("Habit 1").And.NotContain("Habit 2");

        await CheckInAsync(host, TestIds.Habit(1));
        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, ReminderDm.LoggedLine(Ember.Bot.BotTexts.English)));
        (await OpenMessagesAsync(host)).Should().BeEmpty();
    }

    [DockerFact]
    public async Task A_routine_reminder_whose_open_habit_is_paused_meanwhile_has_nothing_left_due_and_closes_as_logged()
    {
        var time = new FakeTimeProvider(Now);
        Habit Member(int id, int position) => new()
        {
            Id = TestIds.Habit(id),
            UserId = TestUsers.Id(DiscordUser),
            Name = $"Habit {id}",
            RoutinePosition = position,
            CreatedAt = Now.UtcDateTime.AddDays(-30),
        };
        var done = Member(2, 1);
        done.Logs.Add(new HabitLog { Date = Today, Count = 1, Completed = true });
        await using var host = await CreateHostAsync(time, 0, Member(1, 0), done);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Routines.Add(new Routine
            {
                Id = TestIds.Routine(1),
                UserId = TestUsers.Id(DiscordUser),
                Name = "Morning",
                ReminderTime = new TimeOnly(9, 0),
                NextReminderUtc = Now.UtcDateTime,
            });
            await db.SaveChangesAsync();
            await db.Habits.ExecuteUpdateAsync(s => s.SetProperty(h => h.RoutineId, TestIds.Routine(1)));
        });
        await RunJobAsync(host);
        var first = host.Discord.Messages.Single();

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().PauseHabitAsync(TestUsers.Id(DiscordUser), TestIds.Habit(1), Today));
        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, ReminderDm.LoggedLine(Ember.Bot.BotTexts.English)));
        (await OpenMessagesAsync(host)).Should().BeEmpty();
    }

    [DockerTheory]
    [InlineData("skip", false)]
    [InlineData("low", false)]
    [InlineData("done", true)]
    public async Task A_routine_reminder_with_nothing_left_says_logged_only_when_a_member_is_done(string settle, bool logged)
    {
        var time = new FakeTimeProvider(Now);
        Habit Member(int id, int position) => new()
        {
            Id = TestIds.Habit(id), UserId = TestUsers.Id(DiscordUser), Name = $"Habit {id}", RoutinePosition = position, CreatedAt = Now.UtcDateTime.AddDays(-30),
        };
        await using var host = await CreateHostAsync(time, 0, Member(1, 0), Member(2, 1));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Routines.Add(new Routine
            {
                Id = TestIds.Routine(1), UserId = TestUsers.Id(DiscordUser), Name = "Morning", ReminderTime = new TimeOnly(9, 0), NextReminderUtc = Now.UtcDateTime,
            });
            await db.SaveChangesAsync();
            await db.Habits.ExecuteUpdateAsync(s => s.SetProperty(h => h.RoutineId, TestIds.Routine(1)));
        });
        await RunJobAsync(host);
        var first = host.Discord.Messages.Should().ContainSingle().Subject;

        await host.WithScopeAsync(async sp =>
        {
            var habits = sp.GetRequiredService<HabitService>();
            var user = TestUsers.Id(DiscordUser);
            if (settle == "low")
            {
                await habits.SetLowDayAsync(user, Today);
                return;
            }
            await habits.SkipDayAsync(user, TestIds.Habit(1), Today);
            if (settle == "done") await habits.CheckInAsync(user, TestIds.Habit(2), Today, completed: true);
            else await habits.SkipDayAsync(user, TestIds.Habit(2), Today);
        });
        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        var t = Ember.Bot.BotTexts.English;
        host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, logged ? ReminderDm.LoggedLine(t) : ReminderDm.NothingLeftLine(t)));
        ReminderDm.NothingLeftLine(t).Should().Be("-# Nothing left for today.");
        ReminderDm.NothingLeftLine(Ember.Bot.BotTexts.For("de")).Should().Be("-# Für heute ist nichts mehr offen.");
        (await OpenMessagesAsync(host)).Should().BeEmpty();
    }

    [DockerTheory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_routine_reminder_whose_other_member_is_skipped_today_closes_as_logged_once_the_listed_one_is_done(bool doneListed)
    {
        var time = new FakeTimeProvider(Now);
        var listed = new Habit
        {
            Id = TestIds.Habit(1), UserId = TestUsers.Id(DiscordUser), Name = "Habit 1", RoutinePosition = 0, CreatedAt = Now.UtcDateTime.AddDays(-30),
        };
        var skipped = new Habit
        {
            Id = TestIds.Habit(2), UserId = TestUsers.Id(DiscordUser), Name = "Habit 2", RoutinePosition = 1, CreatedAt = Now.UtcDateTime.AddDays(-30),
            TimesPerDay = 2,
        };
        skipped.Logs.Add(new HabitLog { Date = Today, Count = 1, Completed = false, Skipped = true });
        await using var host = await CreateHostAsync(time, 0, listed, skipped);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Routines.Add(new Routine
            {
                Id = TestIds.Routine(1),
                UserId = TestUsers.Id(DiscordUser),
                Name = "Morning",
                ReminderTime = new TimeOnly(9, 0),
                NextReminderUtc = Now.UtcDateTime,
            });
            await db.SaveChangesAsync();
            await db.Habits.ExecuteUpdateAsync(s => s.SetProperty(h => h.RoutineId, TestIds.Routine(1)));
        });
        await RunJobAsync(host);
        var first = host.Discord.Messages.Should().ContainSingle().Subject;
        first.Text.Should().Contain("Habit 1").And.NotContain("Habit 2");

        if (doneListed) await CheckInAsync(host, TestIds.Habit(1));
        time.Advance(TimeSpan.FromMinutes(1));
        await RunJobAsync(host);

        if (doneListed)
        {
            host.Discord.Changes.Should().Equal(new ChangedDiscordDm(Channel, first.MessageId, ReminderDm.LoggedLine(Ember.Bot.BotTexts.English)));
            (await OpenMessagesAsync(host)).Should().BeEmpty();
        }
        else
        {
            host.Discord.Changes.Should().BeEmpty();
            (await OpenMessagesAsync(host)).Should().ContainSingle();
        }
    }
}
