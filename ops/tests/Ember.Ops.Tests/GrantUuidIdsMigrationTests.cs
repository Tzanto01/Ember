using Ember.Ops.TestHost;
using FluentAssertions;
using Npgsql;

namespace Ember.Ops.Tests;

/// <summary>
/// The UUID ids migration renames <c>Habits."Id"</c> and <c>Routines."Id"</c> to <c>"LegacyId"</c>, and Postgres moves a column's
/// grants with it. A production role that still holds the revision 4 script's grants on those ids must lose them on the next run.
/// </summary>
public sealed class GrantUuidIdsMigrationTests
{
    private const string HabitAndRoutineGrants = """
        SELECT string_agg(table_name || '.' || column_name, ',' ORDER BY table_name, column_name) FROM information_schema.column_privileges
        WHERE grantee = 'ember_dashboard' AND table_schema = 'public' AND table_name IN ('Habits', 'Routines')
        """;

    [Fact]
    public async Task Rerunning_the_grant_script_after_the_migration_leaves_neither_the_old_nor_the_new_id_granted()
    {
        await using var database = await OpsTestDatabase.StartAsync(productionSchema: true, DatabaseFixture.OpsRoot());
        await ExecuteAsync(database, """GRANT SELECT ("Id") ON "Habits" TO ember_dashboard; GRANT SELECT ("Id") ON "Routines" TO ember_dashboard;""");
        await database.MigrateAsync();
        (await GrantsAsync(database)).Should().Contain("Habits.LegacyId").And.Contain("Routines.LegacyId");

        await database.RunScriptAsync(Path.Combine(DatabaseFixture.OpsRoot(), "sql", "ember_dashboard.sql"), "emberdb", "DASH_PW",
            File.ReadAllText(database.EmberPasswordFile).Trim());

        (await GrantsAsync(database)).Should().Be("Habits.CreatedAt,Habits.NextReminderUtc,Habits.UserId,Routines.NextReminderUtc");
        var builder = new NpgsqlConnectionStringBuilder(database.EmberConnection) { Password = File.ReadAllText(database.EmberPasswordFile).Trim() };
        await using var dashboard = new NpgsqlConnection(builder.ConnectionString);
        await dashboard.OpenAsync();
        await using var health = new NpgsqlCommand("""
            SELECT (SELECT count(*) FROM "Habits" WHERE "NextReminderUtc" < now()) + (SELECT count(*) FROM "Routines" WHERE "NextReminderUtc" < now())
            """, dashboard);
        (await health.ExecuteScalarAsync()).Should().Be(0L);
    }

    private static async Task ExecuteAsync(OpsTestDatabase database, string sql)
    {
        await using var connection = new NpgsqlConnection(database.SuperuserConnection("emberdb"));
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<string?> GrantsAsync(OpsTestDatabase database)
    {
        await using var connection = new NpgsqlConnection(database.SuperuserConnection("emberdb"));
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(HabitAndRoutineGrants, connection);
        return await command.ExecuteScalarAsync() as string;
    }
}
