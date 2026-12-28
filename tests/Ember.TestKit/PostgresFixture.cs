using Ember.Core.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace Ember.TestKit;

/// <summary>
/// Hands out a new database per call on one Postgres container shared by the whole test process, so test classes that each
/// hold a fixture can run in parallel without a container each. The container goes away with the process (Testcontainers' reaper).
/// </summary>
public sealed class PostgresFixture : IAsyncLifetime
{
    private const string TemplateName = "ember_template";

    private static readonly Lazy<Task<PostgreSqlContainer>> Server = new(StartServerAsync);
    private static readonly Lazy<Task> Template = new(CreateTemplateAsync);
    private static readonly SemaphoreSlim CreateGate = new(1, 1);

    private PostgreSqlContainer? _container;

    public async Task InitializeAsync()
    {
        if (DockerFactAttribute.ShouldRun)
            _container = await Server.Value;
    }

    /// <summary>A new empty database.</summary>
    public Task<string> CreateDatabaseAsync() => CreateAsync(template: null);

    /// <summary>A new database with every migration applied, copied from a template that is migrated once per test run.</summary>
    public async Task<string> CreateMigratedDatabaseAsync()
    {
        await Template.Value;
        return await CreateAsync(TemplateName);
    }

    /// <summary>Runs one of the <c>ops/sql</c> scripts with psql as superuser on the database of <paramref name="connectionString"/>, with <paramref name="variable"/> in its environment, as an operator does.</summary>
    public async Task RunScriptAsync(string connectionString, string script, string variable, string password)
    {
        var container = _container ?? throw new InvalidOperationException("Postgres container is not running.");
        var database = new NpgsqlConnectionStringBuilder(connectionString).Database;
        var target = $"/tmp/{Path.GetFileName(script)}";
        await container.CopyAsync(await File.ReadAllBytesAsync(script), target);
        var result = await container.ExecAsync(["sh", "-c", $"{variable}='{password}' psql -U postgres -d {database} -f - < {target}"]);
        if (result.ExitCode != 0) throw new InvalidOperationException($"{Path.GetFileName(script)} failed ({result.ExitCode}): {result.Stderr}");
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<string> CreateAsync(string? template)
    {
        var container = _container ?? throw new InvalidOperationException("Postgres container is not running.");
        var name = $"ember_{Guid.NewGuid():N}";
        await CreateDatabaseAsync(container, name, template);
        return ConnectionString(container, name);
    }

    private static async Task<PostgreSqlContainer> StartServerAsync()
    {
        var container = new PostgreSqlBuilder("postgres:17-alpine")
            .WithCommand("-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off", "-c", "max_connections=300")
            // nice doesn't reach a container; without a low CPU weight the tests compete with production on the same machine.
            .WithCreateParameterModifier(parameters => parameters.HostConfig!.CPUShares = 128)
            .Build();
        await using (await HoldStartLockAsync())
            await container.StartAsync();
        return container;
    }

    /// <summary>
    /// Test runs in several checkouts on one machine start their containers one at a time. Starting them all at once overloads the
    /// Docker daemon: a cancelled start leaves its reaper container behind in "created", where nothing removes it. The lock is a file
    /// in the temp folder, so the operating system releases it when a test process dies.
    /// </summary>
    private static async Task<FileStream> HoldStartLockAsync()
    {
        var path = Path.Combine(Path.GetTempPath(), "ember-testcontainers-start.lock");
        var deadline = DateTime.UtcNow + StartLockTimeout;
        while (true)
        {
            try
            {
                return new FileStream(path, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            }
            catch (IOException) when (DateTime.UtcNow < deadline)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(250));
            }
        }
    }

    private static readonly TimeSpan StartLockTimeout = TimeSpan.FromMinutes(5);

    private static async Task CreateTemplateAsync()
    {
        var container = await Server.Value;
        await CreateDatabaseAsync(container, TemplateName, template: null);
        var connectionString = ConnectionString(container, TemplateName);
        await using (var db = new EmberDbContext(new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options))
            await db.Database.MigrateAsync();
        await using (var connection = new NpgsqlConnection(connectionString))
            NpgsqlConnection.ClearPool(connection);
    }

    /// <summary>One database is created at a time: Postgres refuses to copy a template that another session is using.</summary>
    private static async Task CreateDatabaseAsync(PostgreSqlContainer container, string name, string? template)
    {
        await CreateGate.WaitAsync();
        try
        {
            await using var connection = new NpgsqlConnection(container.GetConnectionString());
            await connection.OpenAsync();
            var sql = template is null ? $"CREATE DATABASE \"{name}\"" : $"CREATE DATABASE \"{name}\" TEMPLATE \"{template}\"";
            await using var command = new NpgsqlCommand(sql, connection);
            await command.ExecuteNonQueryAsync();
        }
        finally
        {
            CreateGate.Release();
        }
    }

    private static string ConnectionString(PostgreSqlContainer container, string database)
        => new NpgsqlConnectionStringBuilder(container.GetConnectionString()) { Database = database }.ConnectionString;
}
