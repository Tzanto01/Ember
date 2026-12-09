using System.Data.Common;
using Ember.Bot.Jobs;
using Ember.Core.Data;
using Ember.Core.Models;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Quartz;
using Quartz.Listener;

namespace Ember.Tests;

[Collection("Integration")]
public class IntegrationTestHostTests
{
    private static readonly DateTimeOffset Now = new(2027, 1, 4, 12, 0, 0, TimeSpan.Zero);

    [DockerFact]
    public async Task RunJobAsync_waits_for_its_own_run_while_an_earlier_run_of_the_job_is_still_finishing()
    {
        var hold = new HoldFirstDueQuery();
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(Now), configureDb: o => o.AddInterceptors(hold));
        var scheduler = await host.WithScopeAsync(sp => sp.GetRequiredService<ISchedulerFactory>().GetScheduler());
        await scheduler.TriggerJob(ReminderDispatchJob.Key);
        await hold.Entered.WaitAsync(TimeSpan.FromSeconds(30));
        scheduler.ListenerManager.AddSchedulerListener(new ReleaseOnNextTrigger(hold));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var user = new User { Id = TestUsers.Id(930), Settings = new() { Timezone = "UTC" }, Logins = TestUsers.Discord(930), DiscordReminders = true };
            db.Users.Add(user);
            db.Habits.Add(new Habit
            {
                UserId = user.Id, Name = "Stretch", ReminderTime = new TimeOnly(9, 0),
                NextReminderUtc = Now.UtcDateTime.AddMinutes(-1), CreatedAt = Now.UtcDateTime.AddDays(-1),
            });
            await db.SaveChangesAsync();
        });

        await host.RunJobAsync(ReminderDispatchJob.Key);

        host.Discord.Messages.Should().ContainSingle().Which.UserId.Should().Be(930UL);
    }

    /// <summary>
    /// Holds the first due-reminder query after it ran until <see cref="Release"/>, so that run, which saw no reminder due, finishes only
    /// after the test has written its data and asked for its own run, as a run started by the cron trigger can on a busy machine.
    /// </summary>
    private sealed class HoldFirstDueQuery : DbCommandInterceptor
    {
        private readonly TaskCompletionSource _entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource _released = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _hits;

        public Task Entered => _entered.Task;

        public void Release() => _released.TrySetResult();

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData,
            DbDataReader result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("\"NextReminderUtc\" <=", StringComparison.Ordinal) && Interlocked.Increment(ref _hits) == 1)
            {
                _entered.TrySetResult();
                await _released.Task.WaitAsync(TimeSpan.FromSeconds(30), cancellationToken);
            }

            return result;
        }
    }

    /// <summary>Releases the hold once the next run is scheduled, which is the test's own.</summary>
    private sealed class ReleaseOnNextTrigger(HoldFirstDueQuery hold) : SchedulerListenerSupport
    {
        public override Task JobScheduled(ITrigger trigger, CancellationToken cancellationToken = default)
        {
            hold.Release();
            return Task.CompletedTask;
        }
    }
}
