using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Privacy;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>
/// Pins, on Postgres, that a stale unconfirmed email signup holding a single row of one entity survives
/// <see cref="AccountService.DeleteStaleUnconfirmedAccountsAsync"/> exactly where the registry says
/// <see cref="UserData.KeepsUnconfirmedSignup"/>.
/// </summary>
[Collection("Postgres")]
public class UnconfirmedSignupPerTableTests(PostgresFixture postgres)
{
    private static readonly DateTimeOffset Now = new(2027, 1, 15, 9, 0, 0, TimeSpan.Zero);

    [DockerFact]
    public async Task StaleSignupWithOneRowOfAnEntity_SurvivesTheCleanup_ExactlyWhereTheRegistryKeepsIt()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now),
            postgresConnectionString: await postgres.CreateDatabaseAsync());
        var cases = ImportEmptinessPerTableTests.Seeds.Keys
            .Select((type, index) => (Type: type, UserId: Guid.CreateVersion7(Now.AddDays(-8)), FriendId: TestUsers.Id(500 + index)))
            .ToList();

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            foreach (var (type, userId, friendId) in cases)
            {
                db.Users.Add(new User
                {
                    Id = userId,
                    UserName = $"signup-{userId}@example.test",
                    Email = $"signup-{userId}@example.test",
                    PasswordHash = "synthetic-hash",
                });
                db.Users.Add(new User { Id = friendId, UserName = $"friend-{friendId}" });
                await db.SaveChangesAsync();
                db.AddRange(ImportEmptinessPerTableTests.Seeds[type](userId, friendId));
                await db.SaveChangesAsync();
            }
        });

        var left = await host.WithScopeAsync(async sp =>
        {
            await sp.GetRequiredService<AccountService>().DeleteStaleUnconfirmedAccountsAsync();
            return await sp.GetRequiredService<EmberDbContext>().Users.Select(u => u.Id).ToListAsync();
        });

        foreach (var (type, userId, _) in cases)
        {
            var keeps = DataLifecycle.Entities.Single(e => e.Entity == type).KeepsUnconfirmedSignup;
            left.Contains(userId).Should().Be(keeps, $"{type.Name} KeepsUnconfirmedSignup is {keeps}");
        }
    }
}
