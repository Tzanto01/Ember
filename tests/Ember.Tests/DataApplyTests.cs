using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Ember.Core.Data;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Rules;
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
            OfferNote = false,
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

    /// <summary>The document of <paramref name="user"/> as written, without storing the user, so its ids are free.</summary>
    private static DataDocument Document(User user) => DataDocumentBuilder.Build(user, forDiscord: false, [], []);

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
    public async Task Period_habits_export_their_weeks_anchor_and_reminder_day_only_where_set_and_import_back_with_them()
    {
        var source = FilledSource();
        source.Habits.Add(new Habit { Name = "Haircut", FrequencyType = FrequencyType.Monthly, ReminderDay = 31, CreatedAt = Created });
        source.Habits.Add(new Habit
        {
            Name = "Sheets", FrequencyType = FrequencyType.Weekly, PeriodWeeks = 2, PeriodAnchor = new DateOnly(2027, 1, 4), ReminderDay = 3,
            CreatedAt = Created.AddMinutes(2),
        });
        await using var host = await HostAsync(source, Target());
        var document = await TakeDocumentAsync(host);
        var written = JsonNode.Parse(document.ToJson())!["habits"]!.AsArray().ToDictionary(h => h!["name"]!.GetValue<string>(), h => h!.AsObject());

        written["Walk"].Select(p => p.Key).Should().NotContain(["periodWeeks", "periodAnchor", "reminderDay"]);
        (written["Haircut"].ContainsKey("periodWeeks"), written["Haircut"]["reminderDay"]!.GetValue<int>()).Should().Be((false, 31));
        written["Sheets"]["periodAnchor"]!.GetValue<string>().Should().Be("2027-01-04");

        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        (await DocumentAsync(host, TargetId)).Habits.Should().BeEquivalentTo(document.Habits, o => o.Excluding(h => h.NextReminderUtc));
    }

    [DockerFact]
    public async Task An_imported_every_few_weeks_habit_whose_anchor_is_missing_or_no_Monday_counts_from_its_start_week()
    {
        await using var host = await HostAsync(Target());
        var created = new DateTime(2027, 1, 6, 12, 0, 0, DateTimeKind.Utc);
        var source = Consented(new User { Id = SourceId, Settings = new() { Timezone = "UTC" } });
        source.Habits.Add(new Habit { Name = "Sheets", FrequencyType = FrequencyType.Weekly, PeriodWeeks = 2, PeriodAnchor = new DateOnly(2027, 1, 5), CreatedAt = created });
        source.Habits.Add(new Habit { Name = "Towels", FrequencyType = FrequencyType.Weekly, PeriodWeeks = 3, CreatedAt = created.AddMinutes(1) });

        (await ImportAsync(host, Document(source))).Outcome.Should().Be(ApplyOutcome.Applied);

        (await Db(host, db => db.Habits.Where(h => h.UserId == TargetId).OrderBy(h => h.CreatedAt).Select(h => h.PeriodAnchor).ToListAsync()))
            .Should().Equal(new DateOnly(2027, 1, 4), new DateOnly(2027, 1, 4));
    }

    [DockerFact]
    public async Task A_habit_started_before_its_creation_exports_its_start_only_where_set_and_imports_back_with_its_earlier_check_ins()
    {
        var source = FilledSource();
        var walk = source.Habits.Single(h => h.Name == "Walk");
        walk.StartedOn = Today.AddDays(-40);
        walk.Logs.Add(new HabitLog { Date = Today.AddDays(-30), Count = 2, Completed = true });
        await using var host = await HostAsync(source, Target());
        var document = await TakeDocumentAsync(host);
        var written = JsonNode.Parse(document.ToJson())!["habits"]!.AsArray().ToDictionary(h => h!["name"]!.GetValue<string>(), h => h!.AsObject());

        written["Walk"]["startedOn"]!.GetValue<string>().Should().Be("2026-12-06");
        written["Smoking"].ContainsKey("startedOn").Should().BeFalse();
        DocumentCsv.Build(document).Should().Contain("started_on").And.Contain("2026-12-06");

        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        (await DocumentAsync(host, TargetId)).Habits.Should().BeEquivalentTo(document.Habits, o => o.Excluding(h => h.NextReminderUtc));
        (await Db(host, db => db.HabitLogs.CountAsync(l => l.Habit.UserId == TargetId && l.Date == Today.AddDays(-30)))).Should().Be(1);
    }

    [DockerFact]
    public async Task An_imported_start_day_in_the_future_or_before_2020_is_refused_and_a_check_in_or_slip_before_it_is_too()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host);
        var walk = document.Habits.FindIndex(h => h.Name == "Walk");
        var smoking = document.Habits.FindIndex(h => h.Name == "Smoking");
        List<HabitRecord> With(int index, DateOnly day) => [.. document.Habits.Select((h, i) => i == index ? h with { StartedOn = day } : h)];

        var future = await ImportAsync(host, document with { Habits = With(walk, Today.AddDays(1)) });
        var ancient = await ImportAsync(host, document with { Habits = With(walk, new DateOnly(2019, 12, 31)) });
        var slipBefore = await ImportAsync(host, document with { Habits = With(smoking, Today.AddDays(-2)) });
        var logBefore = await ImportAsync(host, document with { Habits = With(walk, Today.AddDays(-1)) });

        future.Errors.Should().ContainKey($"habits[{walk}].startedOn").WhoseValue.Should().Equal("Can't be after today.");
        ancient.Errors.Should().ContainKey($"habits[{walk}].startedOn").WhoseValue.Should().Equal("Can't be before 2020-01-01.");
        slipBefore.Errors.Should().ContainKey("slips[0].date").WhoseValue.Should().Equal("Can't be before the habit's start.");
        logBefore.Errors.Keys.Should().Contain(k => k.StartsWith("logs[") && k.EndsWith(".date"));
        new[] { future, ancient, slipBefore, logBefore }.Should().OnlyContain(r => r.Outcome == ApplyOutcome.Invalid);
        (await Db(host, db => db.Habits.CountAsync(h => h.UserId == TargetId))).Should().Be(0);
    }

    [DockerFact]
    public async Task A_let_go_habit_quit_before_its_creation_round_trips_its_start_and_its_earlier_slips()
    {
        var source = FilledSource();
        var smoking = source.Habits.Single(h => h.Name == "Smoking");
        smoking.StartedOn = Today.AddDays(-90);
        smoking.Slips.Add(new HabitSlip { Date = Today.AddDays(-60), Count = 1, Reasons = [], UpdatedAt = Created });
        await using var host = await HostAsync(source, Target());
        var document = await TakeDocumentAsync(host);
        var written = JsonNode.Parse(document.ToJson())!["habits"]!.AsArray().Single(h => h!["name"]!.GetValue<string>() == "Smoking")!;

        written["startedOn"]!.GetValue<string>().Should().Be("2026-10-17");
        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        (await Db(host, db => db.Habits.Where(h => h.UserId == TargetId && h.Name == "Smoking").Select(h => h.StartedOn).SingleAsync()))
            .Should().Be(Today.AddDays(-90));
        (await Db(host, db => db.HabitSlips.CountAsync(s => s.Habit.UserId == TargetId && s.Date == Today.AddDays(-60)))).Should().Be(1);
    }

    [DockerFact]
    public async Task A_day_record_between_a_habits_start_and_its_creation_imports_and_without_a_start_it_is_refused()
    {
        var source = FilledSource();
        source.Habits.Single(h => h.Name == "Walk").Logs.Add(new HabitLog { Date = Today.AddDays(-30), Count = 2, Completed = true });
        await using var host = await HostAsync(source, Target());
        var withoutStart = await TakeDocumentAsync(host);

        var refused = await ImportAsync(host, withoutStart);
        var started = await ImportAsync(host, withoutStart with
        {
            Habits = [.. withoutStart.Habits.Select(h => h.Name == "Walk" ? h with { StartedOn = Today.AddDays(-30) } : h)],
        });

        refused.Outcome.Should().Be(ApplyOutcome.Invalid);
        started.Outcome.Should().Be(ApplyOutcome.Applied);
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
    public async Task A_days_ticked_slots_import_as_written_a_file_without_them_means_the_first_slots_and_the_fuller_day_keeps_its_slots_on_a_merge()
    {
        await using var host = await HostAsync(Target());
        var document = Document(FilledSource());
        var walk = document.Habits.Single(h => h.Name == "Walk").Id;
        var evening = new LogRecord(walk, Today.AddDays(-2), 1, false, false, null, [1]);
        var legacy = new LogRecord(walk, Today.AddDays(-1), 1, false, false, null);

        (await ImportAsync(host, document with { Logs = [evening, legacy] })).Outcome.Should().Be(ApplyOutcome.Applied);
        (await DocumentAsync(host, TargetId)).Logs.Select(l => (l.Count, string.Join(',', l.Slots!))).Should().Equal((1, "1"), (1, "0"));

        var later = document with
        {
            Logs = [evening with { Slots = [0] }, legacy with { Count = 2, Completed = true, Slots = [0, 1] }],
        };
        (await ImportAsync(host, later)).Outcome.Should().Be(ApplyOutcome.Applied);
        (await DocumentAsync(host, TargetId)).Logs.Select(l => (l.Count, string.Join(',', l.Slots!))).Should()
            .Equal([(1, "1"), (2, "0,1")], "equal counts keep the stored slots, a higher count takes its own");
    }

    [DockerFact]
    public async Task Slots_that_repeat_leave_the_habits_slots_or_differ_in_number_from_the_count_are_refused_at_their_log()
    {
        await using var host = await HostAsync(Target());
        var document = Document(FilledSource());
        var walk = document.Habits.Single(h => h.Name == "Walk").Id;
        var log = new LogRecord(walk, Today.AddDays(-1), 1, false, false, null, [0]);

        var result = await ImportAsync(host, document with
        {
            Logs =
            [
                log with { Date = Today.AddDays(-1), Count = 2, Completed = true, Slots = [1, 1] },
                log with { Date = Today.AddDays(-2), Slots = [2] },
                log with { Date = Today.AddDays(-3), Slots = [0, 1] },
                log with { Date = Today.AddDays(-4), Slots = [-1] },
            ],
        });

        result.Outcome.Should().Be(ApplyOutcome.Invalid);
        result.Errors.Keys.Should().BeEquivalentTo("logs[0].slots", "logs[1].slots", "logs[2].slots", "logs[3].slots");
        (await Db(host, db => db.Habits.CountAsync(h => h.UserId == TargetId))).Should().Be(0);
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
    public async Task An_import_lists_every_broken_record_rule_at_its_document_path_and_writes_nothing()
    {
        await using var host = await HostAsync(Target());
        var document = Document(FilledSource());
        var walk = document.Habits.Single(h => h.Name == "Walk").Id;
        var smoking = document.Habits.Single(h => h.Kind == HabitKind.LetGo).Id;
        var unknown = TestIds.Habit(99);
        var beforeStart = DateOnly.FromDateTime(Created).AddDays(-1);
        var extraHabits = Enumerable.Range(0, Limits.HabitsPerUser + 1 - document.Habits.Count)
            .Select(i => document.Habits.Single(h => h.Id == walk) with { Id = TestIds.Habit(100 + i), RoutineId = null, RoutinePosition = null });
        var broken = document with
        {
            Settings = document.Settings with { TodayOrder = [.. Enumerable.Repeat($"h:{walk}", UserSettings.MaxTodayOrderEntries + 1)] },
            Habits = [.. document.Habits, .. extraHabits],
            Logs =
            [
                new LogRecord(walk, Today.AddDays(-1), 2, true, true, null),
                new LogRecord(walk, Today.AddDays(-2), 3, false, false, null),
                new LogRecord(smoking, Today.AddDays(-1), 1, true, false, null),
                new LogRecord(walk, Today.AddDays(-3), 1, false, true, null),
            ],
            Slips =
            [
                new SlipRecord(walk, Today.AddDays(-3), 1, []),
                new SlipRecord(smoking, Today.AddDays(-3), 0, []),
                new SlipRecord(smoking, Today.AddDays(-4), 1, ["hungry"]),
            ],
            MadeItDays =
            [
                new MadeItDayRecord(walk, Today.AddDays(-5)),
                new MadeItDayRecord(smoking, Today.AddDays(-5)),
                new MadeItDayRecord(smoking, Today.AddDays(-5)),
                new MadeItDayRecord(smoking, beforeStart),
                new MadeItDayRecord(smoking, Today.AddDays(1)),
                new MadeItDayRecord(unknown, Today.AddDays(-6)),
            ],
            HabitNotes =
            [
                new HabitNoteRecord(walk, Today.AddDays(-1), "Fine", null),
                new HabitNoteRecord(walk, Today.AddDays(-1), "Same day", null),
                new HabitNoteRecord(walk, Today.AddDays(-2), new string('a', JournalLimits.HabitNoteLength + 1), null),
                new HabitNoteRecord(walk, Today.AddDays(-3), null, null),
            ],
            DayNotes =
            [
                new DayNoteRecord(Today.AddDays(-1), null, null, new EncryptedValue(1, Iv, Ct)),
                new DayNoteRecord(Today.AddDays(-2), null, $"custom:{TestIds.Mood(99)}", null),
            ],
        };

        var result = await ImportAsync(host, broken);

        result.Outcome.Should().Be(ApplyOutcome.Invalid);
        result.Errors.Keys.Should().BeEquivalentTo(
            "settings.todayOrder", "habits",
            "logs[0].skipped", "logs[1].count", "logs[2].habitId",
            "slips[0].habitId", "slips[1].count", "slips[2].reasons",
            "madeItDays[0].habitId", "madeItDays[2].date", "madeItDays[3].date", "madeItDays[4].date", "madeItDays[5].habitId",
            "habitNotes[1].date", "habitNotes[2].text", "habitNotes[3].text",
            "dayNotes[0].encrypted", "dayNotes[1].mood");
        (await Db(host, db => db.Habits.CountAsync(h => h.UserId == TargetId))).Should().Be(0);
    }

    [DockerFact]
    public async Task Into_an_account_with_a_journal_key_encrypted_entries_import_verbatim_plain_ones_are_refused_and_the_files_key_and_helps_are_not_taken()
    {
        var target = Target();
        target.JournalKey = new JournalKey
        {
            Version = 1, PassphraseSalt = "c2FsdA==", PassphraseIterations = 600000, PassphraseIv = "aXY=", PassphraseWrapped = "d3JhcA==",
            RecoverySalt = "cnNhbHQ=", RecoveryIv = "cml2", RecoveryWrapped = "cndyYXA=",
        };
        await using var host = await HostAsync(target);
        var document = Document(FilledSource());
        var cipher = new EncryptedValue(1, Iv, Ct);
        var encrypted = document with
        {
            Moods = [document.Moods!.Single() with { Label = null, Emoji = null, Encrypted = cipher }],
            DayNotes = [document.DayNotes!.Single() with { Text = null, Mood = null, Encrypted = cipher }],
            HabitNotes = [document.HabitNotes!.Single() with { Text = null, Encrypted = cipher }],
            JournalKey = new JournalKeyRecord(7, true, new PassphraseWrap("c2FsdA==", 600000, "aXY=", "d3JhcA=="), new RecoveryWrap("cnNhbHQ=", "cml2", "cndyYXA=")),
            Helps = new HelpsRecord(Ct),
        };
        var tooLong = Convert.ToBase64String(new byte[JournalLimits.HabitNoteCipherTextLength]);
        var mixed = encrypted with
        {
            DayNotes = [.. encrypted.DayNotes, new DayNoteRecord(Today.AddDays(-2), "Plain", null, null)],
            HabitNotes = [encrypted.HabitNotes[0] with { Encrypted = cipher with { Ct = tooLong } }],
        };

        var refused = await ImportAsync(host, mixed);
        var applied = await ImportAsync(host, encrypted);

        refused.Errors.Keys.Should().BeEquivalentTo("dayNotes[1].encrypted", "habitNotes[0].encrypted.ct");
        applied.Outcome.Should().Be(ApplyOutcome.Applied);
        var imported = await DocumentAsync(host, TargetId);
        (imported.Moods, imported.DayNotes, imported.HabitNotes).Should().BeEquivalentTo((encrypted.Moods, encrypted.DayNotes, encrypted.HabitNotes));
        (imported.JournalKey!.Version, imported.JournalKey.TurningOff, imported.Helps).Should().Be((1, false, (HelpsRecord?)null));
    }

    private static readonly DateTime Added = Now.UtcDateTime.AddDays(-2);

    private static HelpsRecord PlainHelps(params string[] texts)
        => new(null, texts.Select((text, i) => new HelpItem($"h{i}", text, i == 0 ? "breathing" : null, Added)).ToList());

    private static Task<UserHelps?> StoredHelpsAsync(IntegrationTestHost host)
        => Db(host, db => db.UserHelps.AsNoTracking().FirstOrDefaultAsync(h => h.UserId == TargetId));

    [DockerFact]
    public async Task A_plaintext_helps_list_imports_trimmed_into_an_account_without_a_key_once_and_a_list_the_account_holds_stays()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host) with { Helps = PlainHelps("  A walk outside  ", "Tea") };

        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        (await ImportAsync(host, document with { Helps = PlainHelps("Something else") })).Outcome.Should().Be(ApplyOutcome.Applied);

        var stored = (await StoredHelpsAsync(host))!;
        (stored.Encrypted, stored.Version).Should().Be(((string?)null, 1));
        stored.Items.Should().Equal(new HelpItem("h0", "A walk outside", "breathing", Added), new HelpItem("h1", "Tea", null, Added));
        (await DocumentAsync(host, TargetId)).Helps!.Items.Should().Equal(stored.Items);
    }

    [DockerFact]
    public async Task An_import_refuses_a_plaintext_helps_list_next_to_an_active_key_takes_it_while_the_key_turns_off_and_never_takes_a_sealed_one()
    {
        var target = Target();
        target.JournalKey = new JournalKey { Version = 1, RecoverySalt = "cnNhbHQ=", RecoveryIv = "cml2", RecoveryWrapped = "cndyYXA=" };
        await using var host = await HostAsync(FilledSource(), target);
        var document = await TakeDocumentAsync(host);
        var plain = document with { Helps = PlainHelps("Tea") };
        var sealedList = document with { Helps = new HelpsRecord(Ct) };

        var plainWhileOn = await ImportAsync(host, plain);
        await Db(host, db => db.JournalKeys.ExecuteUpdateAsync(s => s.SetProperty(k => k.TurningOff, true)));
        var sealedWhileTurningOff = await ImportAsync(host, sealedList);
        var sealedStored = await StoredHelpsAsync(host);
        var plainWhileTurningOff = await ImportAsync(host, plain);

        plainWhileOn.Errors.Should().ContainKey("helps.items").WhoseValue.Should().Equal("Private mode is on. Save this list after the upload.");
        sealedWhileTurningOff.Outcome.Should().Be(ApplyOutcome.Applied);
        sealedStored.Should().BeNull("a sealed list in a file is never taken");
        plainWhileTurningOff.Outcome.Should().Be(ApplyOutcome.Applied);
        (await StoredHelpsAsync(host))!.Items.Should().Equal(new HelpItem("h0", "Tea", "breathing", Added));
    }

    [DockerFact]
    public async Task An_imported_helps_list_must_keep_the_item_rules_and_one_form()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host);
        var tooMany = PlainHelps([.. Enumerable.Range(0, UserHelps.MaxItems + 1).Select(i => $"Item {i}")]);
        var broken = new HelpsRecord(null, [
            new HelpItem("same", new string('x', UserHelps.MaxItemTextLength + 1), "", Added),
            new HelpItem("same", "Tea\0", null, DateTime.SpecifyKind(Added, DateTimeKind.Unspecified)),
        ]);

        var overLimit = await ImportAsync(host, document with { Helps = tooMany });
        var invalid = await ImportAsync(host, document with { Helps = broken });
        var both = await ImportAsync(host, document with { Helps = new HelpsRecord(Ct, PlainHelps("Tea").Items) });

        overLimit.Errors.Keys.Should().Equal("helps.items");
        invalid.Errors.Keys.Should().BeEquivalentTo(
            "helps.items[0].text", "helps.items[0].practiceId", "helps.items[1].id", "helps.items[1].text", "helps.items[1].addedAt");
        both.Errors.Keys.Should().Equal("helps.encrypted");
        (await StoredHelpsAsync(host)).Should().BeNull();
    }

    [DockerFact]
    public async Task An_import_stores_each_reminder_time_once_and_pill_slots_normalized_with_the_times_from_the_top_as_the_habit_endpoints_do()
    {
        await using var host = await HostAsync(Target());
        var document = Document(FilledSource());
        var walk = document.Habits.Single(h => h.Name == "Walk");
        var file = document with
        {
            Habits = document.Habits.Select(h => h != walk ? h : walk with
            {
                ReminderTimes = [new TimeOnly(8, 0), new TimeOnly(8, 0), new TimeOnly(18, 0)],
                Picture = HabitPicture.Pills,
                PillSlots = [new("", "Iron "), new(" Bedtime", ""), new("", "")],
            }).ToList(),
        };

        (await ImportAsync(host, file)).Outcome.Should().Be(ApplyOutcome.Applied);

        var stored = (await DocumentAsync(host, TargetId)).Habits.Single(h => h.Id == walk.Id);
        stored.ReminderTimes.Should().Equal(new TimeOnly(8, 0), new TimeOnly(18, 0));
        stored.PillSlots.Should().Equal(new PillSlot("", "Iron", new TimeOnly(8, 0)), new PillSlot("Bedtime", "", new TimeOnly(18, 0)));
    }

    [DockerFact]
    public async Task Pill_slot_times_export_as_the_reminder_times_say_and_import_back_unchanged_also_when_retried()
    {
        var source = FilledSource();
        var evening = new Habit
        {
            Name = "Vitamins", CreatedAt = Created.AddMinutes(2), TimesPerDay = 2, Picture = HabitPicture.Pills,
            PillSlots = [new("Morning", ""), new("Evening", "Zinc", new TimeOnly(20, 0))], ReminderTimes = [new TimeOnly(20, 0)],
        };
        var beforeSlotTimes = new Habit
        {
            Name = "Iron", CreatedAt = Created.AddMinutes(3), TimesPerDay = 2, Picture = HabitPicture.Pills,
            PillSlots = [new("Breakfast", "")], ReminderTimes = [new TimeOnly(8, 0)],
        };
        source.Habits.Add(evening);
        source.Habits.Add(beforeSlotTimes);
        await using var host = await HostAsync(source, Target());
        var document = await TakeDocumentAsync(host);
        document.Habits.Single(h => h.Name == "Iron").PillSlots.Should().Equal(new PillSlot("Breakfast", "", new TimeOnly(8, 0)));

        var first = await ImportAsync(host, document);
        var afterFirst = await ExportAsync(host, TargetId);
        var retry = await ImportAsync(host, document);

        (first.Outcome, retry.Outcome).Should().Be((ApplyOutcome.Applied, ApplyOutcome.Applied));
        (await ExportAsync(host, TargetId)).Should().Be(afterFirst);
        var stored = await Db(host, db => db.Habits.AsNoTracking().Where(h => h.UserId == TargetId && h.Picture == HabitPicture.Pills)
            .OrderBy(h => h.CreatedAt).ToListAsync());
        stored.Select(h => h.PillSlots).Should().BeEquivalentTo(new[] { evening.PillSlots, [new("Breakfast", "", new TimeOnly(8, 0))] },
            o => o.WithStrictOrdering());
        stored.Select(h => h.ReminderTimes).Should().BeEquivalentTo(new[] { [new TimeOnly(20, 0)], new List<TimeOnly> { new(8, 0) } },
            o => o.WithStrictOrdering());
    }

    [DockerFact]
    public async Task A_made_it_day_on_a_day_the_file_has_a_slip_for_is_left_out_and_the_rest_imports()
    {
        await using var host = await HostAsync(Target());
        var document = Document(FilledSource());
        var smoking = document.Habits.Single(h => h.Kind == HabitKind.LetGo).Id;
        var slipDay = document.Slips.Single().Date;
        var file = document with { MadeItDays = [new MadeItDayRecord(smoking, slipDay), new MadeItDayRecord(smoking, slipDay.AddDays(1))] };

        (await ImportAsync(host, file)).Outcome.Should().Be(ApplyOutcome.Applied);

        var imported = await DocumentAsync(host, TargetId);
        imported.Slips.Select(s => s.Date).Should().Equal(slipDay);
        imported.MadeItDays.Select(m => m.Date).Should().Equal(slipDay.AddDays(1));
    }

    [DockerFact]
    public async Task An_imports_today_order_keeps_its_own_top_level_entries_once_in_order_and_its_known_tips_join_the_accounts()
    {
        var target = Target();
        target.Settings = target.Settings with { TipsSeen = ["routines"] };
        await using var host = await HostAsync(target);
        var document = Document(FilledSource());
        var walk = document.Habits.Single(h => h.Name == "Walk").Id;
        var smoking = document.Habits.Single(h => h.Kind == HabitKind.LetGo).Id;
        var routine = document.Routines.Single().Id;
        var file = document with
        {
            Settings = document.Settings with
            {
                TodayOrder = [$"h:{smoking}", $"h:{walk}", $"h:{TestIds.Habit(99)}", "x:1", $"r:{routine}", $"h:{smoking}"],
                TipsSeen = ["android", "leaderboard"],
            },
            Habits = document.Habits.Select(h => h.Id == walk ? h with { RoutineId = routine, RoutinePosition = 0 } : h).ToList(),
        };

        (await ImportAsync(host, file)).Outcome.Should().Be(ApplyOutcome.Applied);

        var settings = (await DocumentAsync(host, TargetId)).Settings;
        settings.TodayOrder.Should().Equal($"h:{smoking}", $"r:{routine}");
        settings.TipsSeen.Should().Equal("routines", "android");
    }

    [DockerFact]
    public async Task A_reimport_changing_a_stored_habit_is_refused_at_it_and_its_logs_are_checked_against_the_stored_rules()
    {
        await using var host = await HostAsync(FilledSource(), Target());
        var document = await TakeDocumentAsync(host);
        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        var smoking = document.Habits.FindIndex(h => h.Kind == HabitKind.LetGo);
        var smokingId = document.Habits[smoking].Id;
        var changed = document with
        {
            Habits = [.. document.Habits.Select((h, i) => i == smoking ? h with { Kind = HabitKind.Build, TimesPerDay = 5 } : h)],
            Logs = [.. document.Logs, new LogRecord(smokingId, Today, 5, true, false, null)],
            Slips = [],
            MadeItDays = [],
        };

        var result = await ImportAsync(host, changed);

        result.Outcome.Should().Be(ApplyOutcome.Invalid);
        result.Errors.Should().ContainKey($"habits[{smoking}]").WhoseValue.Should().Equal("Doesn't match this account's record with this id.");
        result.Errors.Keys.Should().Contain($"logs[{document.Logs.Count}].habitId");
        (await Db(host, db => db.HabitLogs.CountAsync(l => l.HabitId == smokingId))).Should().Be(0);
    }

    [DockerFact]
    public async Task A_reimport_archiving_the_stored_active_moods_to_add_new_ones_is_refused_and_keeps_the_active_mood_limit()
    {
        var source = FilledSource();
        for (var i = 1; i < JournalService.MaxActiveMoodsPerUser; i++) source.Moods.Add(new Mood { Label = $"Mood {i}", CreatedAt = Created });
        await using var host = await HostAsync(source, Target());
        var document = await TakeDocumentAsync(host);
        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);
        var moreMoods = document with
        {
            Moods =
            [
                .. document.Moods!.Select(m => m with { Archived = true }),
                .. Enumerable.Range(0, JournalService.MaxActiveMoodsPerUser)
                    .Select(i => new MoodRecord(TestIds.Mood(200 + i), $"New {i}", null, false, null, Created)),
            ],
        };

        var result = await ImportAsync(host, moreMoods);

        result.Outcome.Should().Be(ApplyOutcome.Invalid);
        result.Errors.Keys.Should().Contain(["moods", "moods[0]", $"moods[{JournalService.MaxActiveMoodsPerUser - 1}]"]);
        (await Db(host, db => db.Moods.CountAsync(m => m.UserId == TargetId && !m.Archived))).Should().Be(JournalService.MaxActiveMoodsPerUser);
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
        merged.Habits.Single(h => h.Name == "Walk").OfferNote.Should().BeFalse();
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

    [DockerFact]
    public async Task A_merge_brings_a_key_without_a_passphrase_and_the_sealed_slot_text_of_its_habits_and_takes_plaintext_slot_text_next_to_a_key_as_notes_are()
    {
        var source = FilledSource();
        source.JournalKey = new JournalKey { Version = 1, RecoverySalt = "cnNhbHQ=", RecoveryIv = "cml2", RecoveryWrapped = "cndyYXA=" };
        source.Habits.Add(new Habit
        {
            Name = "Vitamins", Picture = HabitPicture.Pills, TimesPerDay = 2, CreatedAt = Created,
            PillSlots = [new("", "", new TimeOnly(8, 0))], ReminderTimes = [new TimeOnly(8, 0)],
            PillSlotsCipherVersion = 1, PillSlotsCipherIv = Iv, PillSlotsCipherText = Ct,
        });
        await using var host = await HostAsync(source, Target());

        (await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TargetId, SourceId, 5)))
            .Result.Should().Be(AccountMergeResult.Merged);

        var key = await Db(host, db => db.JournalKeys.AsNoTracking().SingleAsync(k => k.UserId == TargetId));
        key.HasPassphrase.Should().BeFalse();
        var vitamins = await Db(host, db => db.Habits.AsNoTracking().SingleAsync(h => h.UserId == TargetId && h.Name == "Vitamins"));
        (vitamins.PillSlotsCipherVersion, vitamins.PillSlotsCipherIv, vitamins.PillSlotsCipherText).Should().Be((1, Iv, Ct));

        var plain = FilledSource();
        plain.JournalKey = new JournalKey { Version = 1, RecoverySalt = "cnNhbHQ=", RecoveryIv = "cml2", RecoveryWrapped = "cndyYXA=" };
        plain.Habits.Add(new Habit
        {
            Name = "Vitamins", Picture = HabitPicture.Pills, TimesPerDay = 2, CreatedAt = Created, PillSlots = [new("Morning", "Vitamin D")],
        });
        await using var plainHost = await HostAsync(plain, Target());
        (await plainHost.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TargetId, SourceId, 5)))
            .Result.Should().Be(AccountMergeResult.Merged);
        var kept = await Db(plainHost, db => db.Habits.AsNoTracking().SingleAsync(h => h.UserId == TargetId && h.Name == "Vitamins"));
        kept.PillSlots.Should().Equal(new PillSlot("Morning", "Vitamin D"));
        kept.PillSlotsCipherVersion.Should().BeNull();
    }

    [DockerFact]
    public async Task A_merge_moves_a_plaintext_helps_list_next_to_the_targets_key_for_the_client_to_seal_and_keeps_a_list_the_target_holds()
    {
        var source = FilledSource();
        source.Helps = new UserHelps { Items = [new HelpItem("h0", "Tea", null, Added)], Version = 4, UpdatedAt = Added };
        var target = Target();
        target.JournalKey = new JournalKey { Version = 1, RecoverySalt = "cnNhbHQ=", RecoveryIv = "cml2", RecoveryWrapped = "cndyYXA=" };
        await using var host = await HostAsync(source, target);
        Task<JournalState> StateAsync() => host.WithScopeAsync(sp => sp.GetRequiredService<JournalService>().GetJournalStateAsync(TargetId));

        (await host.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TargetId, SourceId, 5)))
            .Result.Should().Be(AccountMergeResult.Merged);

        var moved = (await StoredHelpsAsync(host))!;
        (moved.Encrypted, moved.Version).Should().Be(((string?)null, 1));
        moved.Items.Should().Equal(new HelpItem("h0", "Tea", null, Added));
        var withList = await StateAsync();
        await Db(host, db => db.UserHelps.ExecuteDeleteAsync());
        (withList.PlaintextLeft - (await StateAsync()).PlaintextLeft).Should().Be(1, "a plaintext list next to a key is left to seal");

        var other = FilledSource();
        other.Helps = new UserHelps { Items = [new HelpItem("h0", "Tea", null, Added)], Version = 1, UpdatedAt = Added };
        var holding = Target();
        holding.Helps = new UserHelps { Encrypted = Ct, Version = 2, UpdatedAt = Added };
        await using var holdingHost = await HostAsync(other, holding);
        (await holdingHost.WithScopeAsync(sp => sp.GetRequiredService<AccountService>().MergeBotOnlyAccountAsync(TargetId, SourceId, 5)))
            .Result.Should().Be(AccountMergeResult.Merged);
        var kept = (await StoredHelpsAsync(holdingHost))!;
        (kept.Encrypted, kept.Items, kept.Version).Should().Be((Ct, (List<HelpItem>?)null, 2));
    }

    /// <summary>
    /// An account with a habit since <see cref="Limits.EarliestDate"/> done and low on every day since, and <paramref name="moods"/>
    /// archived moods.
    /// </summary>
    private static User LargeSource(int moods)
    {
        var source = Consented(new User { Id = SourceId, Settings = new() { Timezone = "UTC" } });
        var start = Limits.EarliestDate;
        var habit = new Habit { Name = "Walk", CreatedAt = start.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) };
        for (var day = start; day <= Today; day = day.AddDays(1))
        {
            habit.Logs.Add(new HabitLog { Date = day, Count = 1, Completed = true });
            source.DayMarks.Add(new DayMark { Date = day });
        }
        source.Habits.Add(habit);
        for (var i = 0; i < moods; i++) source.Moods.Add(new Mood { Label = $"M{i}", Archived = true, CreatedAt = Created });
        return source;
    }

    [DockerFact]
    public async Task An_import_with_more_day_records_than_days_since_the_earliest_date_is_refused_by_section_without_reading_each_record()
    {
        await using var host = await HostAsync(Target());
        var document = Document(FilledSource());
        var days = Today.DayNumber - Limits.EarliestDate.DayNumber + 1;
        var oversized = document with
        {
            Habits = [document.Habits[0] with { Name = " " }, document.Habits[1]],
            DayMarks = [.. Enumerable.Repeat(new DayMarkRecord(Today.AddDays(1), DayMarkKind.LowDay), days + 1)],
        };

        var result = await ImportAsync(host, oversized);

        result.Outcome.Should().Be(ApplyOutcome.Invalid);
        result.Errors.Should().ContainSingle().Which.Should().BeEquivalentTo(
            new KeyValuePair<string, string[]>("dayMarks", [$"At most {days} entries."]));
    }

    [DockerFact]
    public async Task A_retried_import_of_a_file_filling_the_upload_limit_is_applied_again_in_linear_time()
    {
        await using var host = await HostAsync(Target());
        var document = Document(LargeSource(moods: 33000));
        JsonSerializer.SerializeToUtf8Bytes(document, new JsonSerializerOptions(DataDocument.JsonOptions) { WriteIndented = false }).Length
            .Should().BeLessThan(5 * 1024 * 1024);
        (await ImportAsync(host, document)).Outcome.Should().Be(ApplyOutcome.Applied);

        var watch = Stopwatch.StartNew();
        var retry = await ImportAsync(host, document);

        retry.Outcome.Should().Be(ApplyOutcome.Applied);
        watch.Elapsed.Should().BeLessThan(TimeSpan.FromSeconds(8), "a scan of the stored moods per mood of the file takes over 12 s here");
    }
}

/// <summary>The strict reader of data documents: what it accepts and what it refuses before anything is applied.</summary>
public class DataDocumentReaderTests
{
    private static readonly string Json = DataDocumentBuilder.Build(DataApplyTests.FilledSource(), forDiscord: false, [], []).ToJson();

    private static DataDocumentRead Read(string json) => DataDocumentReader.Read(JsonElement.Parse(json));

    [Fact]
    public void A_written_document_reads_back_unchanged()
        => Read(Json).Document!.ToJson().Should().Be(Json);

    [Fact]
    public void A_habit_without_offerNote_from_before_v1_41_reads_with_the_offer_on()
    {
        var root = JsonNode.Parse(Json)!.AsObject();
        var walk = root["habits"]![0]!.AsObject();
        walk["offerNote"]!.GetValue<bool>().Should().BeFalse();
        walk.Remove("offerNote");

        var read = Read(root.ToJsonString());

        read.Error.Should().BeNull();
        read.Document!.Habits[0].OfferNote.Should().BeTrue();
    }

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
