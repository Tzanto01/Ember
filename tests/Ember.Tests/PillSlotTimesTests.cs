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

/// <summary>A stored time per pill slot (API v1.39): every write through <see cref="HabitService"/> keeps the slots and reminder times together.</summary>
[Collection("Integration")]
public class PillSlotTimesTests
{
    private const ulong DiscordUser = 31;

    // Friday 2027-01-15, 12:00 UTC; the user's zone is UTC.
    private static readonly DateTimeOffset Now = new(2027, 1, 15, 12, 0, 0, TimeSpan.Zero);

    private static DateTime Utc(int day, int hour) => new(2027, 1, day, hour, 0, 0, DateTimeKind.Utc);

    private static TimeOnly T(string value) => TimeOnly.Parse(value);

    private static Guid UserId => TestUsers.Id((long)DiscordUser);

    private static async Task<IntegrationTestHost> HostAsync(FakeTimeProvider time, Habit habit)
    {
        var host = await IntegrationTestHost.CreateAsync(start: false, time: time);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User
            {
                Id = UserId,
                Logins = TestUsers.Discord((long)DiscordUser),
                DiscordReminders = true,
                Settings = new() { Timezone = "UTC" },
                HealthDataConsentAt = Now.UtcDateTime,
                ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion,
            });
            habit.UserId = UserId;
            db.Habits.Add(habit);
            await db.SaveChangesAsync();
        });
        return host;
    }

    private static Habit Pills(List<PillSlot> slots, List<TimeOnly> times, int timesPerDay = 2) => new()
    {
        Id = TestIds.Habit(1),
        Name = "Vitamins",
        Picture = HabitPicture.Pills,
        PillSlots = slots,
        ReminderTimes = times,
        TimesPerDay = timesPerDay,
        NextReminderUtc = times.Count > 0 ? Now.UtcDateTime : null,
        CreatedAt = Now.UtcDateTime.AddDays(-10),
    };

    private static Task<Habit> StoredAsync(IntegrationTestHost host)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Habits.AsNoTracking().SingleAsync(h => h.Id == TestIds.Habit(1)));

    private static Task<(HabitWriteResult Result, Habit? Habit)> EditAsync(IntegrationTestHost host,
        Func<HabitService, Task<(HabitWriteResult, Habit?)>> edit)
        => host.WithScopeAsync(sp => edit(sp.GetRequiredService<HabitService>()));

    private static Task RunDispatchAsync(IntegrationTestHost host)
        => ActivatorUtilities.CreateInstance<ReminderDispatchJob>(host.Host.Services).RunAsync();

    [DockerFact]
    public async Task An_evening_only_slot_reminds_at_its_time_and_not_in_the_morning()
    {
        var time = new FakeTimeProvider(Now);
        await using var host = await HostAsync(time, Pills([new("Morning", "")], []));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, null, false,
            pillSlots: [new("Morning", ""), new("Evening", "", T("20:00"))], pillSlotTimesSent: true));

        var stored = await StoredAsync(host);
        stored.PillSlots.Should().Equal(new PillSlot("Morning", ""), new PillSlot("Evening", "", T("20:00")));
        stored.ReminderTimes.Should().Equal(T("20:00"));
        stored.NextReminderUtc.Should().Be(Utc(15, 20));

        time.SetUtcNow(Utc(15, 20));
        await RunDispatchAsync(host);
        host.Discord.Messages.Should().ContainSingle();
        (await StoredAsync(host)).NextReminderUtc.Should().Be(Utc(16, 20));
    }

    [DockerFact]
    public async Task Discord_set_reminder_replaces_all_slot_times_with_one_and_clear_removes_them()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", "", T("08:00")), new("Evening", "", T("20:00"))], [T("08:00"), T("20:00")]));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, T("09:00"), false));
        var set = await StoredAsync(host);
        set.PillSlots.Should().Equal(new PillSlot("Morning", "", T("09:00")), new PillSlot("Evening", ""));
        set.ReminderTimes.Should().Equal(T("09:00"));
        set.NextReminderUtc.Should().Be(Utc(16, 9));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, null, true));
        var cleared = await StoredAsync(host);
        cleared.PillSlots.Should().Equal(new PillSlot("Morning", ""), new PillSlot("Evening", ""));
        cleared.ReminderTimes.Should().BeEmpty();
        cleared.NextReminderUtc.Should().BeNull();
    }

    [DockerFact]
    public async Task Discord_set_reminder_keeps_an_evening_only_slot_in_the_evening()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", ""), new("Evening", "", T("20:00"))], [T("20:00")]));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, T("21:00"), false));

        (await StoredAsync(host)).PillSlots.Should().Equal(new PillSlot("Morning", ""), new PillSlot("Evening", "", T("21:00")));
    }

    [DockerFact]
    public async Task A_count_drop_clears_the_time_of_the_slot_past_the_new_count()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("", "", T("08:00")), new("", "", T("12:00")), new("Bedtime", "", T("21:00"))], [T("08:00"), T("12:00"), T("21:00")], 3));

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>()
            .SetScheduleAsync(UserId, TestIds.Habit(1), FrequencyType.Daily, null, null, 2));

        var stored = await StoredAsync(host);
        stored.PillSlots.Should().Equal(new PillSlot("", "", T("08:00")), new PillSlot("", "", T("12:00")), new PillSlot("Bedtime", ""));
        stored.ReminderTimes.Should().Equal(T("08:00"), T("12:00"));
    }

    [DockerFact]
    public async Task A_count_drop_keeps_both_times_when_they_still_fit()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", "", T("08:00")), new("Lunch", ""), new("Bedtime", "", T("21:00"))], [T("08:00"), T("21:00")], 3));

        await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>()
            .SetScheduleAsync(UserId, TestIds.Habit(1), FrequencyType.Daily, null, null, 2));

        var stored = await StoredAsync(host);
        stored.PillSlots.Should().Equal(new PillSlot("Morning", "", T("08:00")), new PillSlot("Lunch", "", T("21:00")), new PillSlot("Bedtime", ""));
        stored.ReminderTimes.Should().Equal(T("08:00"), T("21:00"));
    }

    [DockerFact]
    public async Task Leaving_pills_keeps_the_reminder_times_and_coming_back_puts_them_on_the_slots_from_the_top()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", ""), new("Evening", "", T("20:00"))], [T("20:00")]));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, null, false, clearPicture: true));
        var off = await StoredAsync(host);
        (off.Picture, off.PillSlots.Count, off.NextReminderUtc).Should().Be(((HabitPicture?)null, 0, (DateTime?)Now.UtcDateTime));
        off.ReminderTimes.Should().Equal(T("20:00"));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, null, false, picture: HabitPicture.Pills));
        var on = await StoredAsync(host);
        on.PillSlots.Should().Equal(new PillSlot("", "", T("20:00")));
        on.ReminderTimes.Should().Equal(T("20:00"));
    }

    [DockerFact]
    public async Task A_time_only_change_needs_no_consent_but_new_slot_text_does()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", "Iron", T("08:00"))], [T("08:00")]));
        await host.WithScopeAsync(sp => sp.GetRequiredService<ConsentService>().WithdrawHealthDataConsentAsync(UserId));

        var timeOnly = await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, null, false,
            pillSlots: [new("Morning", "Iron", T("09:00"))], pillSlotTimesSent: true));
        var text = await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), null, null, false,
            pillSlots: [new("Breakfast", "Iron", T("09:00"))], pillSlotTimesSent: true));

        (timeOnly.Result, text.Result).Should().Be((HabitWriteResult.Saved, HabitWriteResult.ConsentRequired));
        (await StoredAsync(host)).PillSlots.Should().Equal(new PillSlot("Morning", "Iron", T("09:00")));
    }

    [DockerFact]
    public async Task Slot_times_that_break_the_order_are_refused_and_nothing_is_written()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now), Pills([new("Morning", "", T("08:00"))], [T("08:00")]));

        var write = () => EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), "Renamed", null, false,
            pillSlots: [new("", "", T("20:00")), new("", "", T("08:00"))], pillSlotTimesSent: true));

        (await write.Should().ThrowAsync<ArgumentException>()).Which.ParamName.Should().Be("pillSlots");
        var stored = await StoredAsync(host);
        (stored.Name, stored.PillSlots.Single().Time).Should().Be(("Vitamins", (TimeOnly?)T("08:00")));
    }

    [DockerFact]
    public async Task A_Discord_rename_of_a_pill_habit_from_before_slot_times_keeps_its_reminders_and_is_still_dispatched()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", ""), new("Evening", "")], [T("12:00"), T("20:00")]));

        await host.WithScopeAsync(sp => BotHandlers.RunAsync(() => BotHandlers.Attach(new RecordingHabitActionModule(sp, new BotReplies()), DiscordUser)
            .OnRenameModalAsync(TestIds.Habit(1).ToString(), "1", new HabitRenameModal { HabitName = "Evening vitamins" })));

        var stored = await StoredAsync(host);
        stored.Name.Should().Be("Evening vitamins");
        stored.ReminderTimes.Should().Equal(T("12:00"), T("20:00"));
        stored.PillSlots.Should().Equal(new PillSlot("Morning", "", T("12:00")), new PillSlot("Evening", "", T("20:00")));
        stored.NextReminderUtc.Should().Be(Now.UtcDateTime);
        await RunDispatchAsync(host);
        host.Discord.Messages.Should().ContainSingle();
    }

    [DockerFact]
    public async Task A_rename_of_a_row_an_older_version_edited_keeps_the_newer_reminder_times()
    {
        await using var host = await HostAsync(new FakeTimeProvider(Now),
            Pills([new("Morning", "", T("08:00")), new("Evening", "", T("20:00"))], [T("09:00"), T("20:00")]));

        await EditAsync(host, h => h.EditHabitAsync(UserId, TestIds.Habit(1), "Renamed", null, false));

        var stored = await StoredAsync(host);
        stored.ReminderTimes.Should().Equal(T("09:00"), T("20:00"));
        stored.PillSlots.Should().Equal(new PillSlot("Morning", "", T("09:00")), new PillSlot("Evening", "", T("20:00")));
    }
}
