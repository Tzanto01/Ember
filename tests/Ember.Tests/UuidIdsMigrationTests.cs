using Ember.Core.Data;
using Ember.Core.Data.Migrations;
using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;

namespace Ember.Tests;

/// <summary>
/// <see cref="UseUuidIds"/> on Postgres: the SQL derivation matches the shared legacy-ids fixture, every int-era row keeps its identity
/// through <see cref="Ids.LegacyId"/>, and <c>Down</c> gives the ints back.
/// </summary>
[Collection("Postgres")]
public class UuidIdsMigrationTests(PostgresFixture postgres)
{
    private const string Before = "20261129100000_AddDiscordWeeklySummary";

    private static readonly Guid Alice = Guid.Parse("00000000-0000-0000-0000-00000000000a");
    private static readonly Guid Bob = Guid.Parse("00000000-0000-0000-0000-00000000000b");
    private static readonly Guid Cleo = Guid.Parse("00000000-0000-0000-0000-00000000000c");

    /// <summary>Every column that points at a habit, routine or mood, with the kind it names.</summary>
    private static readonly (string Table, string Column, IdKind Kind)[] References =
    [
        ("Habits", "RoutineId", IdKind.Routine),
        ("HabitLogs", "HabitId", IdKind.Habit),
        ("HabitSlips", "HabitId", IdKind.Habit),
        ("MadeItDays", "HabitId", IdKind.Habit),
        ("HabitNotes", "HabitId", IdKind.Habit),
        ("ReminderActionTokens", "HabitId", IdKind.Habit),
        ("ReminderMessages", "HabitId", IdKind.Habit),
        ("ReminderMessages", "RoutineId", IdKind.Routine),
        ("PushReminders", "HabitId", IdKind.Habit),
        ("PushReminders", "RoutineId", IdKind.Routine),
    ];

    private static readonly (string Table, IdKind Kind)[] Parents = [("Habits", IdKind.Habit), ("Routines", IdKind.Routine), ("Moods", IdKind.Mood)];

    private static readonly string[] Tables =
        [.. Parents.Select(p => p.Table).Concat(References.Select(r => r.Table)).Append("DayNotes").Distinct()];

    [DockerFact]
    public async Task The_migrations_legacy_uuid_function_derives_the_fixture_ids()
    {
        await using var connection = new NpgsqlConnection(await postgres.CreateDatabaseAsync());
        await connection.OpenAsync();
        await Execute(connection, UseUuidIds.LegacyUuidFunction);

        foreach (var c in LegacyIdFixtureTests.LoadCases())
        {
            await using var command = new NpgsqlCommand("SELECT pg_temp.legacy_uuid(@kind, @n)::text", connection);
            command.Parameters.AddWithValue("kind", c.Kind);
            command.Parameters.AddWithValue("n", c.N);
            (await command.ExecuteScalarAsync()).Should().Be(c.Id, $"{c.Kind} {c.N}");
        }
    }

    [DockerFact]
    public async Task Up_keys_every_row_by_its_derived_id_and_Down_gives_the_ints_back()
    {
        var connectionString = await postgres.CreateDatabaseAsync();
        await using var db = new EmberDbContext(new DbContextOptionsBuilder<EmberDbContext>().UseNpgsql(connectionString).Options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync();
        db.Users.AddRange(new User { Id = Alice }, new User { Id = Bob }, new User { Id = Cleo });
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        await migrator.MigrateAsync(Before);
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await SeedIntEraAsync(connection);
        var seeded = await StateAsync(connection);

        await migrator.MigrateAsync();

        foreach (var (table, kind) in Parents)
        {
            var rows = await Rows(connection, $"SELECT \"Id\", \"LegacyId\" FROM \"{table}\"", r => (r.GetGuid(0), r.GetInt32(1)));
            rows.Select(r => r.Item1).Should().Equal(rows.Select(r => Ids.LegacyId(kind, r.Item2)), table);
            rows.Select(r => r.Item2).Should().BeEquivalentTo(seeded.Keys[table], table);
        }
        foreach (var (table, column, kind) in References)
            (await ReferencesAsync<Guid>(connection, table, column)).Should().Equal(
                seeded.References[(table, column)].Select(r => (r.Id, r.Parent is { } n ? Ids.LegacyId(kind, n) : (Guid?)null)),
                $"{table}.{column}");
        (await CountsAsync(connection)).Should().Equal(seeded.Counts);
        (await SchemaAsync(connection)).Should().BeEquivalentTo(seeded.Schema, "the keys, indexes and foreign keys are recreated as they were");
        (await TodayOrdersAsync(connection)).Should().BeEquivalentTo(new List<string>?[]
        {
            [$"r:{TestIds.Routine(7)}", $"h:{TestIds.Habit(42)}", $"h:{TestIds.Habit(1)}", "x:9", "h:01", "h:abc", "r:9999999999", $"h:{TestIds.Habit(999)}"],
            [],
            null,
        }, o => o.WithStrictOrdering());
        (await MoodsAsync(connection)).Should().Equal([$"custom:{TestIds.Mood(5)}", "okay", null, $"custom:{TestIds.Mood(2147483647)}"]);

        var after = Ids.New();
        db.Habits.Add(new Habit
        {
            Id = after, UserId = Bob, Name = "Made after", CreatedAt = new DateTime(2027, 2, 1, 0, 0, 0, DateTimeKind.Utc),
            Logs = [new HabitLog { Date = new DateOnly(2027, 2, 1), Count = 1, Completed = true }],
        });
        await db.SaveChangesAsync();
        await db.Users.Where(u => u.Id == Bob)
            .ExecuteUpdateAsync(s => s.SetProperty(u => u.Settings.TodayOrder, new List<string> { $"h:{after}", $"h:{TestIds.Habit(42)}" }));

        await migrator.MigrateAsync(Before);

        var restored = await StateAsync(connection);
        restored.Keys["Habits"].Should().Equal([.. seeded.Keys["Habits"], 43], "a row made after the migration is numbered after the largest");
        restored.Keys["Routines"].Should().Equal(seeded.Keys["Routines"]);
        restored.Keys["Moods"].Should().Equal(seeded.Keys["Moods"]);
        restored.References[("HabitLogs", "HabitId")].Should().ContainSingle(r => r.Parent == 43, "its log follows it");
        foreach (var (table, column, kind) in References)
            restored.References[(table, column)]
                .Where(r => !(table == "Habits" && r.Id == 43) && !(kind == IdKind.Habit && r.Parent == 43))
                .Should().Equal(seeded.References[(table, column)], $"{table}.{column}");
        restored.Schema.Should().BeEquivalentTo(seeded.Schema);
        (await TodayOrdersAsync(connection)).Should().BeEquivalentTo(new List<string>?[]
        {
            ["r:7", "h:42", "h:1", "x:9", "h:01", "h:abc", "r:9999999999", $"h:{TestIds.Habit(999)}"],
            ["h:43", "h:42"],
            null,
        }, o => o.WithStrictOrdering());
        (await MoodsAsync(connection)).Should().Equal(["custom:5", "okay", null, "custom:2147483647"]);
        await Execute(connection, $"INSERT INTO \"Habits\" (\"UserId\", \"Name\", \"FrequencyType\", \"Kind\", \"TimesPerDay\", \"RoutinePosition\", " +
            $"\"CreatedAt\", \"ReminderTimes\", \"ReminderExclusions\") VALUES ('{Alice}', 'Numbered', 0, 0, 1, 0, now(), '{{}}', '{{}}')");
        (await Rows(connection, "SELECT \"Id\" FROM \"Habits\" WHERE \"Name\" = 'Numbered'", r => r.GetInt32(0))).Should().Equal(44);
    }

    /// <summary>
    /// Two users' int-era rows: habits 1, 2, 3 (let go) and 42, habit 2 in routine 7, routines 7 and 8, moods 5 and 2147483647, every kind
    /// of habit fact and reminder row, and day notes with a custom, a built-in, an encrypted and the largest custom mood.
    /// </summary>
    private static Task SeedIntEraAsync(NpgsqlConnection connection) => Execute(connection, $$"""
        INSERT INTO "Routines" ("Id", "UserId", "Name", "CreatedAt", "Position", "ReminderExclusions", "ReminderTime") VALUES
            (7, '{{Alice}}', 'Morning', '2027-01-01', 0, '{}', '07:00'), (8, '{{Bob}}', 'Evening', '2027-01-01', 0, '{}', NULL);
        INSERT INTO "Habits" ("Id", "UserId", "Name", "FrequencyType", "Kind", "TimesPerDay", "RoutineId", "RoutinePosition", "CreatedAt",
            "ReminderTimes", "ReminderExclusions") VALUES
            (1, '{{Alice}}', 'Walk', 0, 0, 1, NULL, 0, '2027-01-01', '{}', '{}'),
            (2, '{{Alice}}', 'Stretch', 0, 0, 2, 7, 0, '2027-01-01', '{}', '{}'),
            (3, '{{Alice}}', 'Coffee', 0, 1, 1, NULL, 0, '2027-01-01', '{}', '{}'),
            (42, '{{Bob}}', 'Read', 0, 0, 1, NULL, 0, '2027-01-01', '{}', '{}');
        INSERT INTO "Moods" ("Id", "UserId", "Label", "Archived", "CreatedAt") VALUES
            (5, '{{Alice}}', 'Proud', FALSE, '2027-01-01'), (2147483647, '{{Bob}}', 'Calm', FALSE, '2027-01-01');
        INSERT INTO "HabitLogs" ("HabitId", "Date", "Completed", "Count", "Skipped") VALUES
            (1, '2027-01-02', TRUE, 1, FALSE), (1, '2027-01-03', FALSE, 0, TRUE), (2, '2027-01-02', FALSE, 1, FALSE), (42, '2027-01-02', TRUE, 1, FALSE);
        INSERT INTO "HabitSlips" ("HabitId", "Date", "Count", "Reasons", "UpdatedAt") VALUES (3, '2027-01-02', 2, '{bored}', '2027-01-02');
        INSERT INTO "MadeItDays" ("HabitId", "Date", "CreatedAt") VALUES (3, '2027-01-03', '2027-01-03');
        INSERT INTO "HabitNotes" ("HabitId", "Date", "Text") VALUES (1, '2027-01-02', 'Easy'), (42, '2027-01-02', 'Good book');
        INSERT INTO "ReminderActionTokens" ("TokenHash", "UserId", "HabitId", "Day", "ExpiresUtc") VALUES ('\x01', '{{Alice}}', 1, '2027-01-03', '2027-01-04');
        INSERT INTO "ReminderMessages" ("UserId", "HabitId", "RoutineId", "Date", "ChannelId", "MessageId") VALUES
            ('{{Alice}}', 1, NULL, '2027-01-03', 10, 11), ('{{Alice}}', NULL, 7, '2027-01-03', 10, 12);
        INSERT INTO "PushReminders" ("UserId", "HabitId", "RoutineId", "Date") VALUES ('{{Bob}}', 42, NULL, '2027-01-03'), ('{{Bob}}', NULL, 8, '2027-01-03');
        INSERT INTO "DayNotes" ("UserId", "Date", "Text", "Mood", "CipherVersion", "CipherIv", "CipherText") VALUES
            ('{{Alice}}', '2027-01-02', 'Fine', 'custom:5', NULL, NULL, NULL),
            ('{{Alice}}', '2027-01-03', NULL, 'okay', NULL, NULL, NULL),
            ('{{Alice}}', '2027-01-04', NULL, NULL, 1, 'aXY=', 'Y3Q='),
            ('{{Bob}}', '2027-01-02', NULL, 'custom:2147483647', NULL, NULL, NULL);
        UPDATE "AspNetUsers" SET "TodayOrder" = ARRAY['r:7', 'h:42', 'h:1', 'x:9', 'h:01', 'h:abc', 'r:9999999999', 'h:{{TestIds.Habit(999)}}'] WHERE "Id" = '{{Alice}}';
        UPDATE "AspNetUsers" SET "TodayOrder" = ARRAY[]::text[] WHERE "Id" = '{{Bob}}';
        """);

    private sealed record State(
        Dictionary<string, List<int>> Keys,
        Dictionary<(string, string), List<(int Id, int? Parent)>> References,
        List<int> Counts,
        List<string> Schema);

    private static async Task<State> StateAsync(NpgsqlConnection connection)
    {
        var keys = new Dictionary<string, List<int>>();
        foreach (var (table, _) in Parents)
            keys[table] = await Rows(connection, $"SELECT \"Id\" FROM \"{table}\" ORDER BY \"Id\"", r => r.GetInt32(0));
        var references = new Dictionary<(string, string), List<(int, int?)>>();
        foreach (var (table, column, _) in References)
            references[(table, column)] = await ReferencesAsync<int>(connection, table, column);
        return new State(keys, references, await CountsAsync(connection), await SchemaAsync(connection));
    }

    /// <summary>Each row's own int key with the parent it points at, by that key; Habits are read by <c>LegacyId</c> once they have one.</summary>
    private static async Task<List<(int Id, T? Parent)>> ReferencesAsync<T>(NpgsqlConnection connection, string table, string column) where T : struct
    {
        var key = table == "Habits" && typeof(T) == typeof(Guid) ? "LegacyId" : "Id";
        return await Rows(connection, $"SELECT \"{key}\", \"{column}\" FROM \"{table}\" ORDER BY \"{key}\"",
            r => (r.GetInt32(0), r.IsDBNull(1) ? (T?)null : r.GetFieldValue<T>(1)));
    }

    private static async Task<List<int>> CountsAsync(NpgsqlConnection connection)
    {
        var counts = new List<int>();
        foreach (var table in Tables) counts.AddRange(await Rows(connection, $"SELECT count(*)::int FROM \"{table}\"", r => r.GetInt32(0)));
        return counts;
    }

    /// <summary>The indexes (with their definitions) and the foreign keys (with their delete rules) of the touched tables.</summary>
    private static async Task<List<string>> SchemaAsync(NpgsqlConnection connection)
    {
        var tables = string.Join(", ", Tables.Select(t => $"'{t}'"));
        return
        [
            .. await Rows(connection, $"SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ({tables})", r => r.GetString(0)),
            .. await Rows(connection,
                $"SELECT conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE contype = 'f' AND conrelid::regclass::text IN ({string.Join(", ", Tables.Select(t => $"'\"{t}\"'"))})",
                r => r.GetString(0)),
        ];
    }

    private static Task<List<List<string>?>> TodayOrdersAsync(NpgsqlConnection connection)
        => Rows(connection, $"SELECT \"TodayOrder\" FROM \"AspNetUsers\" WHERE \"Id\" IN ('{Alice}', '{Bob}', '{Cleo}') ORDER BY \"Id\"",
            r => r.IsDBNull(0) ? null : r.GetFieldValue<string[]>(0).ToList());

    private static Task<List<string?>> MoodsAsync(NpgsqlConnection connection)
        => Rows(connection, "SELECT \"Mood\" FROM \"DayNotes\" ORDER BY \"UserId\", \"Date\"", r => r.IsDBNull(0) ? null : r.GetString(0));

    private static async Task Execute(NpgsqlConnection connection, string sql)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<List<T>> Rows<T>(NpgsqlConnection connection, string sql, Func<NpgsqlDataReader, T> read)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var rows = new List<T>();
        while (await reader.ReadAsync()) rows.Add(read(reader));
        return rows;
    }
}
