using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Notifications;
using Ember.Core.Data;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>Taps on the buttons of reminder and check-in DMs: what is logged and what the message turns into.</summary>
[Collection("Integration")]
public class ReminderButtonTests
{
    private const ulong Owner = 10;
    private static readonly DateTimeOffset Now = DateTimeOffset.UtcNow;
    private static readonly DateOnly Today = DateOnly.FromDateTime(Now.UtcDateTime);
    private static readonly string Sent = Now.ToUnixTimeSeconds().ToString();

    private static Task<IntegrationTestHost> HostAsync() => IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now));

    private static Task<Guid[]> SeedAsync(IntegrationTestHost host, params string[] names) => host.WithScopeAsync(async sp =>
    {
        var user = await TestUsers.ResolveOrCreateAsync(sp, Owner);
        await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(user);
        var ids = new List<Guid>();
        foreach (var name in names) ids.Add((await sp.GetRequiredService<HabitService>().AddHabitAsync(user, name, null)).Habit!.Id);
        return ids.ToArray();
    });

    private static Card Reminder(Guid id, string name, IReadOnlyList<RoutineHabit>? pending = null)
        => ReminderDm.For(new Reminder(Guid.Empty, Owner, id, name, 0, false, Today, pending), Owner, Now);

    private static async Task<BotReplies> TapAsync(IntegrationTestHost host, Card message, string customId, Func<RecordingCheckInModule, Task> tap)
    {
        var replies = new BotReplies { Clicked = FakeInteraction.Message(message.Components), Tapped = customId };
        await host.WithScopeAsync(sp => tap(BotHandlers.Attach(new RecordingCheckInModule(sp, replies), Owner)));
        return replies;
    }

    private static Task<List<(Guid Habit, bool Done, bool Skipped)>> LogsAsync(IntegrationTestHost host) => host.WithScopeAsync(async sp =>
        (await sp.GetRequiredService<EmberDbContext>().HabitLogs.AsNoTracking().ToListAsync()).Select(l => (l.HabitId, l.Completed, l.Skipped)).ToList());

    [DockerFact]
    public async Task Done_and_skip_log_the_day_and_fold_the_reminder_to_the_name_and_what_happened()
    {
        await using var host = await HostAsync();
        var ids = await SeedAsync(host, "Read", "Walk");

        var done = await TapAsync(host, Reminder(ids[0], "Read"), CheckInIds.Done(ids[0], Now.ToUnixTimeSeconds()), m => m.OnDoneAsync(ids[0].ToString(), Sent));
        var skipped = await TapAsync(host, Reminder(ids[1], "Walk"), CheckInIds.Skip(ids[1], Now.ToUnixTimeSeconds()), m => m.OnSkipAsync(ids[1].ToString(), Sent));

        (await LogsAsync(host)).Should().BeEquivalentTo([(ids[0], true, false), (ids[1], false, true)]);
        done.Updated.Single().Components.AllText().Should().Be("**Read**\n-# " + Ember.Bot.BotTexts.English.Get("common.logged-today"));
        skipped.Updated.Single().Components.AllText().Should().Be("**Walk**\n-# " + Ember.Bot.BotTexts.English.Get("common.skipped-today"));
        done.Updated.Concat(skipped.Updated).SelectMany(c => c.Components.Buttons()).Should().BeEmpty();
    }

    [DockerFact]
    public async Task A_routine_is_logged_habit_by_habit_until_the_last_one_closes_it()
    {
        await using var host = await HostAsync();
        var ids = await SeedAsync(host, "Read", "Walk");
        string Done(int i) => CheckInIds.Done(ids[i], Now.ToUnixTimeSeconds());

        var first = await TapAsync(host, Reminder(TestIds.Routine(1), "Morning", [new(ids[0], "Read"), new(ids[1], "Walk")]), Done(0), m => m.OnDoneAsync(ids[0].ToString(), Sent));
        var open = first.Updated.Single();
        open.Components.Buttons().Select(b => b.CustomId).Should().Equal(Done(1), DiscordReminderIds.Stop(Owner));
        open.Components.AllText().Should().Contain("🟠 **Read**\n**Walk**");
        first.Sent.Should().ContainSingle().Which.Ephemeral.Should().BeTrue();

        var last = await TapAsync(host, open, Done(1), m => m.OnDoneAsync(ids[1].ToString(), Sent));

        last.Updated.Single().Components.AllText().Should().StartWith("**Morning**\n-# ");
        last.Updated.Single().Components.Buttons().Should().BeEmpty();
        (await LogsAsync(host)).Should().BeEquivalentTo([(ids[0], true, false), (ids[1], true, false)]);
    }

    [DockerFact]
    public async Task An_expired_reminder_closes_without_logging()
    {
        await using var host = await HostAsync();
        var id = (await SeedAsync(host, "Read"))[0];
        var old = Now.AddDays(-3).ToUnixTimeSeconds();
        var card = ReminderDm.For(new Reminder(Guid.Empty, Owner, id, "Read", 0, false, Today.AddDays(-3)), Owner, Now.AddDays(-3));

        var replies = await TapAsync(host, card, CheckInIds.Done(id, old), m => m.OnDoneAsync(id.ToString(), old.ToString()));

        replies.Updated.Single().Components.AllText().Should().Be("**Read**\n-# This reminder has closed.");
        (await LogsAsync(host)).Should().BeEmpty();
    }

    [DockerFact]
    public async Task Stop_keeps_the_reminder_and_turn_on_answers_it()
    {
        await using var host = await HostAsync();
        var id = (await SeedAsync(host, "Read"))[0];
        var replies = new BotReplies { Clicked = FakeInteraction.Message(Reminder(id, "Read").Components) };

        await host.WithScopeAsync(async sp =>
        {
            var module = BotHandlers.Attach(new RecordingDiscordRemindersModule(sp.GetRequiredService<HabitService>(), sp.GetRequiredService<ReminderService>(), replies), Owner);
            await module.OnStopAsync(Owner.ToString());
        });

        replies.Updated.Single().Components.Buttons().Select(b => b.CustomId).Should().Contain([CheckInIds.Done(id, Now.ToUnixTimeSeconds()), DiscordReminderIds.Yes(Owner)]);
        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.Select(u => u.DiscordReminders).SingleAsync())).Should().BeFalse();
    }

    [DockerFact]
    public async Task The_morning_check_in_asks_which_habits_and_logs_the_picked_ones()
    {
        await using var host = await HostAsync();
        var ids = await SeedAsync(host, "Read", "Walk");
        var yesterday = Today.AddDays(-1);
        await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits
            .ExecuteUpdateAsync(s => s.SetProperty(h => h.CreatedAt, Now.UtcDateTime.AddDays(-5))));
        var date = yesterday.ToString("yyyyMMdd");
        async Task<BotReplies> TapReflectAsync(Card message, Func<RecordingReflectModule, Task> tap)
        {
            var replies = new BotReplies { Clicked = FakeInteraction.Message(message.Components) };
            await host.WithScopeAsync(sp => tap(BotHandlers.Attach(new RecordingReflectModule(sp, replies), Owner)));
            return replies;
        }

        var asked = (await TapReflectAsync(Reminder(ids[0], "Yesterday"), m => m.LogAsync(Owner.ToString(), date))).Updated.Single();
        asked.Components.Flatten().OfType<SelectMenuComponent>().Single().Options.Select(o => o.Value).Should().Equal(ids.Select(i => i.ToString()));
        var picked = (await TapReflectAsync(asked, m => m.PickAsync(Owner.ToString(), date, [ids[1].ToString()]))).Updated.Single();

        picked.Components.AllText().Should().StartWith("Logged 1 habit for ");
        picked.Components.Buttons().Should().BeEmpty();
        (await LogsAsync(host)).Should().Equal((ids[1], true, false));
    }
}
