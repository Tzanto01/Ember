using Ember.Bot;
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
/// Buttons on Discord messages sent before UUID ids still carry the habit's old int. A tap reaches the habit the migration gave
/// the derived id, and only when it belongs to the clicking user.
/// </summary>
[Collection("Integration")]
public class LegacyButtonIdTests
{
    private const ulong Owner = 77;
    private const ulong Other = 88;
    private const int OldId = 12;
    private static readonly Guid MigratedId = Ids.LegacyId(IdKind.Habit, OldId);
    private static readonly DateOnly Today = new(2027, 1, 15);

    private static async Task<IntegrationTestHost> HostWithMigratedHabitAsync()
    {
        var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(new DateTimeOffset(2027, 1, 15, 12, 0, 0, TimeSpan.Zero)));
        await host.WithScopeAsync(async sp =>
        {
            var consent = sp.GetRequiredService<ConsentService>();
            var owner = await TestUsers.ResolveOrCreateAsync(sp, Owner);
            var other = await TestUsers.ResolveOrCreateAsync(sp, Other);
            await consent.GiveHealthDataConsentAsync(owner);
            await consent.GiveHealthDataConsentAsync(other);
            await sp.GetRequiredService<HabitService>().AddHabitAsync(other, "Sugar", null, kind: HabitKind.LetGo);

            var db = sp.GetRequiredService<EmberDbContext>();
            var habit = new Habit { Id = MigratedId, UserId = owner, Name = "Smoking", Kind = HabitKind.LetGo, CreatedAt = new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
            db.Habits.Add(habit);
            db.Entry(habit).Property<int?>(EmberDbContext.LegacyIdColumn).CurrentValue = OldId;
            await db.SaveChangesAsync();
        });
        return host;
    }

    private static Task<BotReplies> TapSlipAsync(IntegrationTestHost host, ulong user)
        => host.WithScopeAsync(async sp =>
        {
            var replies = new BotReplies();
            var module = BotHandlers.Attach(new RecordingHabitActionModule(sp, replies), user);
            await BotHandlers.RunAsync(() => module.OnListSlipAsync(OldId.ToString()));
            return replies;
        });

    private static Task<List<(Guid HabitId, DateOnly Date)>> SlipsAsync(IntegrationTestHost host)
        => host.WithScopeAsync(async sp => (await sp.GetRequiredService<EmberDbContext>().HabitSlips.AsNoTracking().ToListAsync())
            .Select(s => (s.HabitId, s.Date)).ToList());

    [DockerFact]
    public async Task An_old_int_slip_button_records_the_slip_on_the_clicking_users_migrated_habit()
    {
        await using var host = await HostWithMigratedHabitAsync();

        var replies = await TapSlipAsync(host, Owner);

        replies.Sent.Should().ContainSingle().Which.Text.Should().NotBe(BotTexts.English.Get("common.not-found"));
        (await SlipsAsync(host)).Should().Equal((MigratedId, Today));
    }

    [DockerFact]
    public async Task The_same_old_int_from_another_account_finds_nothing_and_writes_nothing()
    {
        await using var host = await HostWithMigratedHabitAsync();

        var replies = await TapSlipAsync(host, Other);

        replies.Sent.Should().ContainSingle().Which.Text.Should().Be(BotTexts.English.Get("common.not-found"));
        (await SlipsAsync(host)).Should().BeEmpty();
    }
}
