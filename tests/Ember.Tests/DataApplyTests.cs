using System.Text.Json;
using System.Text.Json.Nodes;
using Ember.Core.Data;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>
/// Applying a data document (v3) through the import entry point and the merge, on Postgres: retries, the rules for a day both sides
/// hold (P3), foreign ids, the validation that comes first, and what a merge keeps.
/// </summary>
[Collection("Postgres")]
public class DataApplyTests(PostgresFixture postgres)
{
    private static readonly DateTimeOffset Now = new(2027, 1, 15, 12, 0, 0, TimeSpan.Zero);
    private static readonly DateOnly Today = new(2027, 1, 15);
    private static readonly DateTime Created = Now.UtcDateTime.AddDays(-20);
    private static readonly Guid SourceId = TestUsers.Id(5);
    private static readonly Guid TargetId = TestUsers.Id(6);
    private const string TargetStamp = "TARGET-STAMP";
    private const string Iv = "AAAAAAAAAAAAAAAA";
    private const string Ct = "AAAAAAAAAAAAAAAAAAAAAA==";

    private static User Consented(User user)
    {
        user.HealthDataConsentAt = Now.UtcDateTime.AddDays(-30);
        user.ConsentPolicyVersion = ConsentService.CurrentConsentPolicyVersion;
        return user;
    }

    private static User Target() => Consented(new User
    {
        Id = TargetId, UserName = "web@example.test", NormalizedUserName = "WEB@EXAMPLE.TEST", Email = "web@example.test",
        SecurityStamp = TargetStamp, Settings = new() { Timezone = "UTC" },
    });

    /// <summary>
    /// A bot-only account with a routine holding a twice-a-day habit (two logs, a note), a let-go habit (a slip, a made-it day), a low day,
    /// an own mood and a day note using it.
    /// </summary>
    internal static User FilledSource()
    {
        var source = Consented(new User { Id = SourceId, Logins = TestUsers.Discord(5), Settings = new() { Timezone = "UTC", TipsSeen = ["routines"] } });
        var routine = new Routine { Name = "Morning", CreatedAt = Created };
        var walk = new Habit
        {
            Name = "Walk", Routine = routine, TimesPerDay = 2, CreatedAt = Created, ReminderTimes = [new TimeOnly(8, 0), new TimeOnly(18, 0)],
        };
        walk.Logs.Add(new HabitLog { Date = Today.AddDays(-2), Count = 2, Completed = true });
        walk.Logs.Add(new HabitLog { Date = Today.AddDays(-1), Count = 1 });
        walk.Notes.Add(new HabitNote { Date = Today.AddDays(-1), Text = "Rainy" });
        var smoking = new Habit { Name = "Smoking", Kind = HabitKind.LetGo, CreatedAt = Created.AddMinutes(1) };
        smoking.Slips.Add(new HabitSlip { Date = Today.AddDays(-3), Count = 1, Reasons = ["stressed"], UpdatedAt = Created });
        smoking.MadeItDays.Add(new MadeItDay { Date = Today.AddDays(-2), CreatedAt = Created });
        var calm = new Mood { Label = "Calm", Emoji = "🌿", CreatedAt = Created };
        source.Routines.Add(routine);
        source.Habits.Add(walk);
        source.Habits.Add(smoking);
        source.DayMarks.Add(new DayMark { Date = Today.AddDays(-4) });
        source.Moods.Add(calm);
        source.DayNotes.Add(new DayNote { Date = Today.AddDays(-1), Text = "A walk", Mood = $"custom:{calm.Id}" });
        return source;
    }

    private async Task<IntegrationTestHost> HostAsync(params User[] users)
    {
        var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(Now),
            postgresConnectionString: await postgres.CreateDatabaseAsync());
        await Db(host, db =>
        {
            db.Users.AddRange(users);
            return db.SaveChangesAsync();
        });
        return host;
    }

    private static Task<T> Db<T>(IntegrationTestHost host, Func<EmberDbContext, Task<T>> action)
        => host.WithScopeAsync(sp => action(sp.GetRequiredService<EmberDbContext>()));

    private static Task<DataDocument> DocumentAsync(IntegrationTestHost host, Guid userId)
        => Db(host, async db => (await DataDocumentBuilder.BuildAsync(db, userId))!);

    private static async Task<string> ExportAsync(IntegrationTestHost host, Guid userId) => (await DocumentAsync(host, userId)).ToJson();

    /// <summary>The source's document, with the source deleted afterwards so its ids are free, as for a restore.</summary>
    private static async Task<DataDocument> TakeDocumentAsync(IntegrationTestHost host)
    {
        var document = await DocumentAsync(host, SourceId);
        await Db(host, db => db.Users.Where(u => u.Id == SourceId).ExecuteDeleteAsync());
        return document;
    }

    private static Task<ApplyResult> ImportAsync(IntegrationTestHost host, DataDocument document)
        => host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().ImportAsync(TargetId, document));

    [DockerFact]
    public async Task An_import_retried_after_a_lost_response_is_applied_again_writes_one_copy_with_the_files_ids_and_leaves_the_export_byte_identical()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host);

        var first = await ImportAsync(host, document);
        var afterFirst = await ExportAsync(host, TargetId);
        var retry = await ImportAsync(host, document);

        (first.Outcome, retry.Outcome).Should().Be((ApplyOutcome.Applied, ApplyOutcome.Applied));
        (await ExportAsync(host, TargetId)).Should().Be(afterFirst);
        var imported = await DocumentAsync(host, TargetId);
        imported.Routines.Should().BeEquivalentTo(document.Routines, o => o.Excluding(r => r.NextReminderUtc));
        imported.Habits.Should().BeEquivalentTo(document.Habits, o => o.Excluding(h => h.NextReminderUtc));
        (imported.Logs, imported.Slips, imported.MadeItDays, imported.HabitNotes, imported.DayMarks, imported.DayNotes, imported.Moods)
            .Should().BeEquivalentTo((document.Logs, document.Slips, document.MadeItDays, document.HabitNotes, document.DayMarks,
                document.DayNotes, document.Moods));
    }

    [DockerFact]
    public async Task A_day_both_hold_keeps_the_higher_count_stays_done_combines_slips_and_joins_plain_notes_once()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host);
        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        var walk = document.Habits.Single(h => h.Name == "Walk").Id;
        var later = document with
        {
            Logs =
            [
                new LogRecord(walk, Today.AddDays(-2), 1, false, false, null),
                new LogRecord(walk, Today.AddDays(-1), 2, true, false, null),
            ],
            Slips = [document.Slips.Single() with { Count = 3, Reasons = ["bored", "stressed"] }],
            HabitNotes = [document.HabitNotes!.Single() with { Text = "Windy" }],
            DayNotes = [document.DayNotes!.Single() with { Text = "Sunny" }],
        };

        (await ImportAsync(host, later)).Outcome.Should().Be(ApplyOutcome.Applied);
        var joined = await ExportAsync(host, TargetId);
        (await ImportAsync(host, later)).Outcome.Should().Be(ApplyOutcome.Applied);

        (await ExportAsync(host, TargetId)).Should().Be(joined, "joining the same notes again changes nothing");
        var result = await DocumentAsync(host, TargetId);
        result.Logs.Select(l => (l.Date, l.Count, l.Completed)).Should().Equal((Today.AddDays(-2), 2, true), (Today.AddDays(-1), 2, true));
        result.Slips.Single().Should().BeEquivalentTo(new { Count = 3, Reasons = new[] { "stressed", "bored" } });
        result.HabitNotes!.Single().Text.Should().Be("Rainy\n\nWindy");
        result.DayNotes!.Single().Text.Should().Be("A walk\n\nSunny");
    }

    [DockerFact]
    public async Task An_import_holding_another_accounts_id_writes_nothing()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await DocumentAsync(host, SourceId);
        var (sourceBefore, targetBefore) = (await ExportAsync(host, SourceId), await ExportAsync(host, TargetId));

        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.ForeignId);

        (await ExportAsync(host, SourceId)).Should().Be(sourceBefore);
        (await ExportAsync(host, TargetId)).Should().Be(targetBefore);
    }

    [DockerFact]
    public async Task An_import_with_one_invalid_record_writes_nothing_and_names_it()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host);
        var targetBefore = await ExportAsync(host, TargetId);
        var broken = document with { Habits = [document.Habits[0], document.Habits[1] with { Name = " " }] };

        var result = await ImportAsync(host, broken);

        result.Outcome.Should().Be(ApplyOutcome.Invalid);
        result.Errors.Keys.Should().Equal("habits[1].name");
        (await ExportAsync(host, TargetId)).Should().Be(targetBefore);
    }

    [DockerFact]
    public async Task An_import_into_an_account_holding_a_record_the_file_lacks_is_refused()
    {
        var target = Target();
        target.Habits.Add(new Habit { Name = "Read", CreatedAt = Created });
        await using var host = await HostAsync(FilledSource(), target);
        var document = await TakeDocumentAsync(host);

        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.NotEmpty);

        (await Db(host, db => db.Habits.CountAsync(h => h.UserId == TargetId))).Should().Be(1);
    }

    [DockerFact]
    public async Task A_merge_moves_the_Discord_login_keeps_the_sources_ids_and_seen_tips_and_rotates_the_targets_stamp()
    {
        var target = Target();
        target.Habits.Add(new Habit { Name = "Read", CreatedAt = Created });
        await using var host = await HostAsync(FilledSource(), target);
        var source = await DocumentAsync(host, SourceId);

        var merge = await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TargetId, SourceId, 5));

        merge.Result.Should().Be(AccountMergeResult.Merged);
        (await host.WithScopeAsync(sp => sp.GetRequiredService<HabitService>().FindDiscordUserAsync(5))).Should().Be(TargetId);
        (await Db(host, db => db.Users.AnyAsync(u => u.Id == SourceId))).Should().BeFalse();
        (await Db(host, db => db.Users.Where(u => u.Id == TargetId).Select(u => u.SecurityStamp).SingleAsync())).Should().NotBe(TargetStamp);
        var merged = await DocumentAsync(host, TargetId);
        merged.Habits.Select(h => h.Id).Should().Contain(source.Habits.Select(h => h.Id)).And.HaveCount(3);
        merged.Routines.Select(r => r.Id).Should().Equal(source.Routines.Select(r => r.Id));
        merged.Moods!.Select(m => m.Id).Should().Equal(source.Moods!.Select(m => m.Id));
        merged.Logs.Should().BeEquivalentTo(source.Logs);
        merged.Settings.TipsSeen.Should().Contain("routines");
    }

    [DockerFact]
    public async Task A_merge_keeps_the_targets_note_on_days_with_an_encrypted_or_too_long_note_lists_them_and_joins_the_rest()
    {
        var source = FilledSource();
        source.JournalKey = new JournalKey
        {
            Version = 1, PassphraseSalt = "c2FsdA==", PassphraseIterations = 600000, PassphraseIv = "aXY=", PassphraseWrapped = "d3JhcA==",
            RecoverySalt = "cnNhbHQ=", RecoveryIv = "cml2", RecoveryWrapped = "cndyYXA=",
        };
        source.DayNotes.Add(new DayNote { Date = Today.AddDays(-2), CipherVersion = 1, CipherIv = Iv, CipherText = Ct });
        source.DayNotes.Add(new DayNote { Date = Today.AddDays(-3), Text = "Twenty characters ok" });
        var target = Target();
        var longNote = new string('x', 1985);
        target.DayNotes.Add(new DayNote { Date = Today.AddDays(-1), Text = "Mine" });
        target.DayNotes.Add(new DayNote { Date = Today.AddDays(-2), Text = "Plain" });
        target.DayNotes.Add(new DayNote { Date = Today.AddDays(-3), Text = longNote });
        await using var host = await HostAsync(source, target);

        var preview = await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().GetMergePreviewAsync(TargetId, SourceId, 5));
        var merge = await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TargetId, SourceId, 5));

        DateOnly[] kept = [Today.AddDays(-3), Today.AddDays(-2)];
        preview!.KeptNoteDates.Should().Equal(kept);
        merge.Result.Should().Be(AccountMergeResult.Merged);
        merge.KeptNoteDates.Should().Equal(kept);
        (await Db(host, db => db.DayNotes.Where(n => n.UserId == TargetId).OrderBy(n => n.Date)
                .Select(n => new { n.Text, n.CipherText }).ToListAsync()))
            .Should().Equal(new { Text = (string?)longNote, CipherText = (string?)null }, new { Text = (string?)"Plain", CipherText = (string?)null },
                new { Text = (string?)"Mine\n\nA walk", CipherText = (string?)null });
    }
}

/// <summary>The strict reader of data documents: what it accepts and what it refuses before anything is applied.</summary>
public class DataDocumentReaderTests
{
    private static readonly string Json = DataDocumentBuilder.Build(DataApplyTests.FilledSource(), forDiscord: false, [], []).ToJson();

    private static DataDocumentRead Read(string json) => DataDocumentReader.Read(JsonDocument.Parse(json).RootElement);

    [Fact]
    public void A_written_document_reads_back_unchanged()
        => Read(Json).Document!.ToJson().Should().Be(Json);

    [Theory]
    [InlineData("""{ "formatVersion": 2, "habits": [] }""")]
    [InlineData("""{ "format_version": 2, "habits": [] }""")]
    public void An_older_format_is_refused_with_its_version_in_either_spelling(string json)
    {
        var read = Read(json);

        (read.Document, read.FormatVersion, read.Path).Should().Be(((DataDocument?)null, (int?)2, "formatVersion"));
    }

    [Theory]
    [InlineData("extra")]
    [InlineData("habits[0].extra")]
    [InlineData("-moods")]
    [InlineData("-habits[0].kind")]
    public void An_unknown_or_missing_member_is_refused(string change)
    {
        var root = JsonNode.Parse(Json)!.AsObject();
        var path = change.TrimStart('-').Split('.');
        var parent = path.Length == 1 ? root : root["habits"]![0]!.AsObject();
        if (change.StartsWith('-')) parent.Remove(path[^1]);
        else parent[path[^1]] = 1;

        var read = Read(root.ToJsonString());

        (read.Document, read.FormatVersion).Should().Be(((DataDocument?)null, (int?)3));
        read.Error.Should().NotBeNull();
    }
}
