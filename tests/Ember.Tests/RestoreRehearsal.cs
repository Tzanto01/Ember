using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;
using Ember.Core.Data;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit.Abstractions;

namespace Ember.Tests;

/// <summary>Runs only when <see cref="RestoreRehearsal.ConnectionVariable"/> names a restored copy of production.</summary>
public sealed class RehearsalFactAttribute : FactAttribute
{
    public RehearsalFactAttribute()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable(RestoreRehearsal.ConnectionVariable)))
            Skip = $"Set {RestoreRehearsal.ConnectionVariable} to a scratch copy of production to run the release rehearsal.";
    }
}

/// <summary>
/// Release rehearsal (step 3, S7): migrates a restored copy of production, checks the derived ids, Today order keys and custom moods,
/// and merges every bot-only account into a fresh web account to count the ones a validating merge refuses. It writes only
/// aggregates (counts and error paths without indexes or values) to <see cref="ReportVariable"/>. Never point it at a live database:
/// it merges and deletes accounts.
/// </summary>
public class RestoreRehearsal(ITestOutputHelper output)
{
    public const string ConnectionVariable = "EMBER_S7_CONNECTION";
    public const string ReportVariable = "EMBER_S7_REPORT";

    private static readonly string[] Tables =
        ["AspNetUsers", "Habits", "Routines", "Moods", "HabitLogs", "HabitSlips", "MadeItDays", "HabitNotes", "DayMarks", "DayNotes"];

    [RehearsalFact]
    public async Task A_restored_copy_migrates_with_every_record_kept_and_the_merges_it_would_refuse_counted()
    {
        var connection = Environment.GetEnvironmentVariable(ConnectionVariable)!;
        if (!new NpgsqlConnectionStringBuilder(connection).Database!.Contains("s7", StringComparison.Ordinal))
            throw new InvalidOperationException("The rehearsal only runs against a scratch database whose name contains s7.");
        var report = new Dictionary<string, object>();

        var before = await CountAsync(connection);
        var clock = Stopwatch.StartNew();
        await using var host = await IntegrationTestHost.CreateAsync(start: false, postgresConnectionString: connection);
        report["migrationSeconds"] = Math.Round(clock.Elapsed.TotalSeconds, 1);
        var after = await CountAsync(connection);
        report["rowsBefore"] = before;
        report["rowsAfter"] = after;
        report["rowsChanged"] = Tables.Where(t => before[t] != after[t]).ToArray();

        report["idChecks"] = await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            var habits = await db.Habits.Select(h => new { h.Id, Legacy = EF.Property<int?>(h, "LegacyId") }).ToListAsync();
            var routines = await db.Routines.Select(r => new { r.Id, Legacy = EF.Property<int?>(r, "LegacyId") }).ToListAsync();
            var moods = await db.Moods.Select(m => new { m.Id, Legacy = EF.Property<int?>(m, "LegacyId") }).ToListAsync();
            var users = await db.Users.Select(u => new { u.Id, u.Settings.TodayOrder }).ToListAsync();
            var own = (await db.Habits.Select(h => new { h.UserId, Key = "h:" + h.Id }).ToListAsync())
                .Concat(await db.Routines.Select(r => new { r.UserId, Key = "r:" + r.Id }).ToListAsync())
                .Select(k => (k.UserId, k.Key.ToLowerInvariant())).ToHashSet();
            var ownMoods = (await db.Moods.Select(m => new { m.UserId, m.Id }).ToListAsync()).Select(m => (m.UserId, m.Id)).ToHashSet();
            var customMoods = await db.DayNotes.Where(n => n.Mood != null && n.Mood.StartsWith("custom:"))
                .Select(n => new { n.UserId, n.Mood }).ToListAsync();
            return new Dictionary<string, int>
            {
                ["habitsWithoutLegacyId"] = habits.Count(h => h.Legacy is null),
                ["habitIdsNotDerived"] = habits.Count(h => h.Legacy is { } n && h.Id != Ids.LegacyId(IdKind.Habit, n)),
                ["routinesWithoutLegacyId"] = routines.Count(r => r.Legacy is null),
                ["routineIdsNotDerived"] = routines.Count(r => r.Legacy is { } n && r.Id != Ids.LegacyId(IdKind.Routine, n)),
                ["moodsWithoutLegacyId"] = moods.Count(m => m.Legacy is null),
                ["moodIdsNotDerived"] = moods.Count(m => m.Legacy is { } n && m.Id != Ids.LegacyId(IdKind.Mood, n)),
                ["todayOrderKeys"] = users.Sum(u => u.TodayOrder?.Count ?? 0),
                ["todayOrderKeysNotOwn"] = users.Sum(u => u.TodayOrder?.Count(k => !own.Contains((u.Id, k))) ?? 0),
                ["plainCustomMoods"] = customMoods.Count,
                ["plainCustomMoodsNotOwn"] = customMoods.Count(n =>
                    !Guid.TryParse(n.Mood!["custom:".Length..], out var id) || !ownMoods.Contains((n.UserId, id))),
            };
        });

        report["merges"] = await MergeEveryBotOnlyAccountAsync(host);

        var json = JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true });
        output.WriteLine(json);
        if (Environment.GetEnvironmentVariable(ReportVariable) is { Length: > 0 } path) await File.WriteAllTextAsync(path, json);
    }

    private static async Task<Dictionary<string, object>> MergeEveryBotOnlyAccountAsync(IntegrationTestHost host)
    {
        var sources = await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users
            .Where(u => u.PasswordHash == null && u.Email == null && !u.TwoFactorEnabled)
            .SelectMany(u => u.Logins.Where(l => l.LoginProvider == DiscordLogin.Provider).Select(l => new { u.Id, l.ProviderKey }))
            .ToListAsync());

        var results = new Dictionary<string, int>();
        var refusedPaths = new Dictionary<string, int>();
        foreach (var source in sources)
        {
            var target = await NewWebAccountAsync(host);
            var document = await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().GetDocumentAsync(source.Id, forDiscord: false));
            var merge = await host.WithScopeAsync(sp =>
                sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(target, source.Id, ulong.Parse(source.ProviderKey)));
            results[merge.Result.ToString()] = results.GetValueOrDefault(merge.Result.ToString()) + 1;
            if (merge.Result != AccountMergeResult.Invalid) continue;

            var probe = await NewWebAccountAsync(host);
            var import = await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().ImportAsync(probe, document!));
            foreach (var path in import.Errors.Keys.Select(k => Regex.Replace(k, @"\[\d+\]", "[]")).Distinct())
                refusedPaths[path] = refusedPaths.GetValueOrDefault(path) + 1;
        }
        return new Dictionary<string, object> { ["botOnlyAccounts"] = sources.Count, ["results"] = results, ["refusedPathsAsImport"] = refusedPaths };
    }

    private static async Task<Guid> NewWebAccountAsync(IntegrationTestHost host)
    {
        var id = Ids.New();
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User
            {
                Id = id, UserName = $"s7-{id:N}@example.test", NormalizedUserName = $"S7-{id:N}@EXAMPLE.TEST", Email = $"s7-{id:N}@example.test",
                SecurityStamp = Guid.NewGuid().ToString(), Settings = new() { Timezone = "Europe/Berlin" },
                HealthDataConsentAt = DateTime.UtcNow, ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion,
            });
            await db.SaveChangesAsync();
        });
        return id;
    }

    private static async Task<Dictionary<string, long>> CountAsync(string connection)
    {
        await using var db = new NpgsqlConnection(connection);
        await db.OpenAsync();
        var counts = new Dictionary<string, long>();
        foreach (var table in Tables)
        {
            await using var command = new NpgsqlCommand($"SELECT count(*) FROM \"{table}\"", db);
            counts[table] = (long)(await command.ExecuteScalarAsync())!;
        }
        return counts;
    }
}
