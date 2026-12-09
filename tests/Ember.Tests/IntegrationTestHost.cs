using Discord;
using Ember.Bot;
using Ember.Bot.Notifications;
using Ember.Bot.Services;
using Ember.Core.Data;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using Quartz;
using Quartz.Impl.Matchers;
using Quartz.Logging;

namespace Ember.Tests;

/// <summary>
/// The bot host on Postgres, like production: on the database passed in, or else on a new migrated database of the shared
/// <see cref="PostgresFixture"/> container. Tests using it need Docker (<see cref="DockerFactAttribute"/>).
/// </summary>
public sealed class IntegrationTestHost : IAsyncDisposable
{
    private static readonly PostgresFixture Postgres = new();

    private readonly string _connectionString;
    private IScheduler? _pausedScheduler;

    private IntegrationTestHost(IHost host, string connectionString, TestDiscordDmSender discord)
    {
        Host = host;
        _connectionString = connectionString;
        Discord = discord;
    }

    public IHost Host { get; }
    public TestDiscordDmSender Discord { get; }

    /// <summary>A new database with every migration applied, on the container shared by the test process.</summary>
    public static async Task<string> CreateMigratedDatabaseAsync()
    {
        await Postgres.InitializeAsync();
        return await Postgres.CreateMigratedDatabaseAsync();
    }

    /// <summary>
    /// Empties the connection pool of <paramref name="connectionString"/>, so a finished test leaves no idle connections behind on the
    /// shared container.
    /// </summary>
    public static void ClearPool(string connectionString)
    {
        using var connection = new NpgsqlConnection(connectionString);
        NpgsqlConnection.ClearPool(connection);
    }

    public static async Task<IntegrationTestHost> CreateAsync(
        bool initialize = true,
        bool start = true,
        TimeProvider? time = null,
        Action<DbContextOptionsBuilder>? configureDb = null,
        string[]? args = null,
        Action<IServiceCollection>? configureServices = null,
        string? postgresConnectionString = null,
        bool includeDiscordGateway = false)
    {
        var connectionString = postgresConnectionString ?? await CreateMigratedDatabaseAsync();
        var discord = new TestDiscordDmSender();
        var host = AppHost.CreateHostBuilder([.. args ?? [], "--hostBuilder:reloadConfigOnChange=false"], new EmberHostOptions
        {
            IncludeDiscordGateway = includeDiscordGateway,
            ConfigureDbContext = (options, _) =>
            {
                options.UseNpgsql(connectionString);
                configureDb?.Invoke(options);
            },
            ConfigureServices = (services, _) =>
            {
                services.AddSingleton(discord);
                services.AddSingleton<IDiscordDmSender>(sp => sp.GetRequiredService<TestDiscordDmSender>());
                if (time is not null)
                    services.AddSingleton(time);
                configureServices?.Invoke(services);
            }
        }).Build();

        var harness = new IntegrationTestHost(host, connectionString, discord);

        LogContext.SetCurrentLogProvider(host.Services.GetRequiredService<ILoggerFactory>());

        if (initialize)
            await AppHost.InitializeAsync(host);

        if (time is not null)
            harness._pausedScheduler = await PauseScheduledTriggersAsync(host);

        if (start)
            await host.StartAsync();

        return harness;
    }

    /// <summary>
    /// Quartz fires the app's cron triggers on the real clock, which a fake <see cref="TimeProvider"/> does not move, so a
    /// scheduled run would land mid-test and see the fake time. A test with a fake clock runs its jobs itself instead.
    /// Fetching the scheduler creates it, so <see cref="DisposeAsync"/> shuts it down even when the host never started.
    /// </summary>
    private static async Task<IScheduler> PauseScheduledTriggersAsync(IHost host)
    {
        var scheduler = await host.Services.GetRequiredService<ISchedulerFactory>().GetScheduler();
        foreach (var trigger in await scheduler.GetTriggerKeys(GroupMatcher<TriggerKey>.AnyGroup()))
            await scheduler.PauseTrigger(trigger);
        return scheduler;
    }

    public async Task EnsureCreatedAsync()
    {
        await using var scope = Host.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<EmberDbContext>();
        await db.Database.EnsureCreatedAsync();
    }

    public async Task<T> WithScopeAsync<T>(Func<IServiceProvider, Task<T>> action)
    {
        await using var scope = Host.Services.CreateAsyncScope();
        return await action(scope.ServiceProvider);
    }

    public async Task WithScopeAsync(Func<IServiceProvider, Task> action)
    {
        await using var scope = Host.Services.CreateAsyncScope();
        await action(scope.ServiceProvider);
    }

    public async Task<ITrigger?> GetTriggerAsync(string name, string group)
    {
        var scheduler = await WithScopeAsync(sp => sp.GetRequiredService<ISchedulerFactory>().GetScheduler());
        return await scheduler.GetTrigger(new TriggerKey(name, group));
    }

    /// <summary>
    /// Waits until at least <paramref name="expectedCount"/> DMs were sent. The timeout is generous because it is real time: a
    /// job runs on Quartz's threads, and a test process on a busy or low-priority machine can go seconds without CPU.
    /// </summary>
    public async Task WaitForDmCountAsync(int expectedCount, int timeoutMs = 30_000)
    {
        var start = Environment.TickCount64;
        while (Environment.TickCount64 - start < timeoutMs)
        {
            if (Discord.Messages.Count >= expectedCount)
                return;

            await Task.Delay(50);
        }

        Discord.Messages.Count.Should().BeGreaterThanOrEqualTo(expectedCount);
    }

    /// <summary>
    /// Triggers <paramref name="key"/> and waits until that run has finished, however long the machine takes to get to it. A run
    /// its cron trigger started meanwhile does not count: it may have looked at the data before the test wrote it.
    /// </summary>
    public async Task RunJobAsync(JobKey key)
    {
        var scheduler = await WithScopeAsync(sp => sp.GetRequiredService<ISchedulerFactory>().GetScheduler());
        var finished = new JobFinishedListener();
        scheduler.ListenerManager.AddJobListener(finished, KeyMatcher<JobKey>.KeyEquals(key));
        try
        {
            await scheduler.TriggerJob(key, new JobDataMap { { JobFinishedListener.RunKey, finished.Name } });
            await finished.Run.WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally
        {
            scheduler.ListenerManager.RemoveJobListener(finished.Name);
        }
    }

    private sealed class JobFinishedListener : IJobListener
    {
        public const string RunKey = "test-run";

        private readonly TaskCompletionSource _run = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public string Name { get; } = $"test-run-{Guid.NewGuid():N}";

        public Task Run => _run.Task;

        public Task JobToBeExecuted(IJobExecutionContext context, CancellationToken cancellationToken = default) => Task.CompletedTask;

        public Task JobExecutionVetoed(IJobExecutionContext context, CancellationToken cancellationToken = default) => Task.CompletedTask;

        public Task JobWasExecuted(IJobExecutionContext context, JobExecutionException? jobException, CancellationToken cancellationToken = default)
        {
            if (context.Trigger.JobDataMap.TryGetValue(RunKey, out var run) && Equals(run, Name))
                _run.TrySetResult();
            return Task.CompletedTask;
        }
    }

    public async ValueTask DisposeAsync()
    {
        await Host.StopAsync();
        if (_pausedScheduler is { IsShutdown: false })
            await _pausedScheduler.Shutdown();
        Host.Dispose();
        LogContext.SetCurrentLogProvider(NullLoggerFactory.Instance);
        ClearPool(_connectionString);
    }
}

public sealed record SentDiscordDm(ulong UserId, string? Text, Embed? Embed, MessageComponent? Components, ulong MessageId = 0);

/// <summary>An edit or delete of a sent DM: <see cref="Line"/> is the appended subtext of a close, null for a delete.</summary>
public sealed record ChangedDiscordDm(ulong ChannelId, ulong MessageId, string? Line);

public sealed class TestDiscordDmSender : IDiscordDmSender
{
    private readonly List<SentDiscordDm> _messages = [];
    private readonly List<ChangedDiscordDm> _changes = [];
    private readonly Lock _gate = new();
    private ulong _nextMessageId = 1000;

    /// <summary>The DM channel id the fake reports for a user.</summary>
    public static ulong ChannelOf(ulong userId) => userId + 500_000;

    /// <summary>Closes and deletes of sent DMs, in order (failed ones too).</summary>
    public IReadOnlyList<ChangedDiscordDm> Changes
    {
        get
        {
            lock (_gate)
            {
                return _changes.ToList();
            }
        }
    }

    /// <summary>What <see cref="IDiscordDmSender.IsLoggedIn"/> reports; true unless a test takes the client offline.</summary>
    public bool IsLoggedIn { get; set; } = true;

    /// <summary>Whether deleting a message succeeds.</summary>
    public bool DeleteSucceeds { get; set; } = true;

    public Task<SentDm> SendTrackedMessageAsync(ulong userId, string text, MessageComponent components,
        CancellationToken cancellationToken = default)
    {
        ulong messageId;
        lock (_gate)
        {
            messageId = _nextMessageId++;
            _messages.Add(new SentDiscordDm(userId, text, null, components, messageId));
        }

        var outcome = Deliver(userId);
        return Task.FromResult(outcome == DeliveryOutcome.Delivered
            ? new SentDm(outcome, ChannelOf(userId), messageId)
            : new SentDm(outcome));
    }

    public Task<bool> CloseMessageAsync(ulong channelId, ulong messageId, string line, CancellationToken cancellationToken = default)
    {
        lock (_gate)
        {
            _changes.Add(new ChangedDiscordDm(channelId, messageId, line));
        }

        return Task.FromResult(true);
    }

    public Task<bool> DeleteMessageAsync(ulong channelId, ulong messageId, CancellationToken cancellationToken = default)
    {
        lock (_gate)
        {
            _changes.Add(new ChangedDiscordDm(channelId, messageId, null));
        }

        return Task.FromResult(DeleteSucceeds);
    }

    public IReadOnlyList<SentDiscordDm> Messages
    {
        get
        {
            lock (_gate)
            {
                return _messages.ToList();
            }
        }
    }

    /// <summary>Decides each send's result per recipient; throw from it to simulate a transport error. Every attempt is recorded.</summary>
    public Func<ulong, DeliveryOutcome> Deliver { get; set; } = _ => DeliveryOutcome.Delivered;

    public Task<DeliveryOutcome> SendMessageAsync(
        ulong userId,
        string? text = null,
        Embed? embed = null,
        MessageComponent? components = null,
        CancellationToken cancellationToken = default)
    {
        lock (_gate)
        {
            _messages.Add(new SentDiscordDm(userId, text, embed, components));
        }

        return Task.FromResult(Deliver(userId));
    }

    public void Clear()
    {
        lock (_gate)
        {
            _messages.Clear();
        }
    }
}
