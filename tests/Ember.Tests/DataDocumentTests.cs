using System.Text.Json;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Privacy;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>
/// The data document (format version 3) and its CSV are file formats users keep and the import reads back: the goldens pin both for one
/// synthetic user with a row in every section, and the Discord document pins what the bot may send.
/// </summary>
public class DataDocumentTests
{
    private static User FixtureUser()
    {
        var user = DocumentFixtures.FullUser();
        user.Settings = user.Settings with { TodayOrder = [$"r:{TestIds.Routine(7)}", $"h:{TestIds.Habit(10)}"] };
        user.ConsentWithdrawnAt = new DateTime(2027, 1, 18, 10, 0, 0, DateTimeKind.Utc);
        var letGo = user.Habits.Single(h => h.Kind == HabitKind.LetGo);
        letGo.MadeItDays.Add(new MadeItDay { Date = new DateOnly(2027, 1, 11) });
        letGo.MadeItDays.Add(new MadeItDay { Date = new DateOnly(2027, 1, 9) });
        return user;
    }

    private static readonly Feedback[] FixtureFeedback =
    [
        new() { Id = 3, Platform = "web", Version = "1.4.0", Title = "=1+1", Text = "Der \"Speichern\"-Knopf fehlt, seit gestern",
            CreatedAt = new DateTime(2027, 1, 3, 10, 0, 0, DateTimeKind.Utc) },
        new() { Id = 5, Platform = "android", Title = "Dark mode", Text = "Please", CreatedAt = new DateTime(2027, 1, 5, 10, 0, 0, DateTimeKind.Utc) },
    ];

    private static readonly AuthSession[] FixtureSessions =
    [
        new()
        {
            Id = new Guid("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"),
            CreatedUtc = new DateTimeOffset(2027, 1, 1, 8, 0, 0, TimeSpan.Zero), ExpiresUtc = new DateTimeOffset(2027, 1, 15, 8, 0, 0, TimeSpan.Zero),
            LastSeenUtc = new DateTimeOffset(2027, 1, 2, 9, 0, 0, TimeSpan.Zero), Platform = "android", AppVersion = "1.4.0", WidgetKeyHash = [1, 2, 3],
        },
        new()
        {
            Id = new Guid("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c"),
            CreatedUtc = new DateTimeOffset(2027, 1, 4, 8, 0, 0, TimeSpan.Zero), ExpiresUtc = new DateTimeOffset(2027, 1, 18, 8, 0, 0, TimeSpan.Zero),
        },
    ];

    private static DataDocument Web(User user) => DataDocumentBuilder.Build(user, forDiscord: false, FixtureFeedback, FixtureSessions);

    private static JsonElement At(JsonElement root, string path)
    {
        foreach (var name in path.Split('.'))
            root = root.GetProperty(name);
        return root;
    }

    [Fact]
    public void WebDocument_MatchesTheGolden()
        => GoldenFile.AssertMatches("document-v3.json", Web(FixtureUser()).ToJson());

    [Fact]
    public void DiscordDocument_MatchesTheGolden()
        => GoldenFile.AssertMatches("document-v3-discord.json",
            DataDocumentBuilder.Build(FixtureUser(), forDiscord: true, FixtureFeedback, FixtureSessions).ToJson());

    [Fact]
    public void Csv_MatchesTheGolden()
        => GoldenFile.AssertMatches("document-v3.csv", DocumentFixtures.WithCrlfRows(DocumentCsv.Build(Web(FixtureUser()))));

    [Fact]
    public void Csv_NamesHabitsAndRoutinesInsteadOfIds_LabelsTimestampsUtc_AndComesWithAByteOrderMark()
    {
        var document = Web(FixtureUser());
        var rows = GoldenFile.ParseCsv(DocumentCsv.Build(document));
        var header = rows[0];

        header.Should().Contain(["habit_id", "habit_name", "routine_id", "routine_name", "created_at_utc", "next_reminder_utc"])
            .And.NotContain("created_at");
        var habitName = Array.IndexOf(header, "habit_name");
        var referencing = rows.Skip(1).Where(r => r[0] is "log" or "slip" or "made_it" or "habit_note").ToList();
        var habitId = Array.IndexOf(header, "habit_id");
        referencing.Should().NotBeEmpty().And.OnlyContain(r => document.Habits.Any(h => h.Id.ToString() == r[habitId] && h.Name == r[habitName]));
        rows.Skip(1).Single(r => r[0] == "settings")[Array.IndexOf(header, "today_order")]
            .Should().Be($"{document.Routines.Single(r => r.Id == TestIds.Routine(7)).Name};{document.Habits.Single(h => h.Id == TestIds.Habit(10)).Name}");

        var bytes = DocumentCsv.Bytes(document);
        bytes.Take(3).Should().Equal(0xEF, 0xBB, 0xBF);
        System.Text.Encoding.UTF8.GetString(bytes, 3, bytes.Length - 3).Should().Be(DocumentCsv.Build(document));
    }

    [Fact]
    public void TheGoldenUser_FillsEverySectionTheRegistryNames()
    {
        using var json = JsonDocument.Parse(Web(FixtureUser()).ToJson());

        foreach (var section in DataLifecycle.Entities.Select(e => e.Section).OfType<DocumentSection>())
        {
            var part = At(json.RootElement, section.Path);
            (part.ValueKind == JsonValueKind.Object || part is { ValueKind: JsonValueKind.Array } && part.GetArrayLength() > 0)
                .Should().BeTrue($"the golden must show a {section.Path} record");
        }
    }

    [Fact]
    public void AKeyWithoutAPassphrase_IsExportedWithoutOne_AndTheDiscordExportLeavesSealedSlotTextOut()
    {
        var user = FixtureUser();
        user.JournalKey!.PassphraseSalt = user.JournalKey.PassphraseIv = user.JournalKey.PassphraseWrapped = null;
        user.JournalKey.PassphraseIterations = null;

        var web = Web(user);
        web.JournalKey!.Passphrase.Should().BeNull();
        web.JournalKey.Recovery.Wrapped.Should().Be("cnc=");
        JsonDocument.Parse(web.ToJson()).RootElement.GetProperty("journalKey").GetProperty("passphrase").ValueKind.Should().Be(JsonValueKind.Null);
        var rows = GoldenFile.ParseCsv(DocumentCsv.Build(web));
        rows.Skip(1).Single(r => r[0] == "journal_key")[Array.IndexOf(rows[0], "passphrase_salt")].Should().BeEmpty();
        web.Habits.Single(h => h.Id == TestIds.Habit(13)).PillSlotText.Should().Be(new EncryptedValue(1, "aXY=", "Y3Q="));

        var discord = DataDocumentBuilder.Build(user, forDiscord: true, FixtureFeedback, FixtureSessions);
        discord.Habits.Single(h => h.Id == TestIds.Habit(13)).PillSlotText.Should().BeNull();
    }

    [Fact]
    public void Csv_PrefixesFormulasInText_AndKeepsBase64AndCiphertextVerbatim()
    {
        var user = FixtureUser();
        user.Routines.Single().Name = " -2+3";
        user.Habits.Single(h => h.Id == TestIds.Habit(11)).Name = "@SUM(1,2)";
        user.Habits.Single(h => h.Id == TestIds.Habit(12)).Name = "\t+SUM(1)";
        user.DayNotes.Single(n => n.CipherVersion is not null).CipherIv = "+aXY=";
        user.JournalKey!.RecoveryWrapped = "+nc=";

        var rows = GoldenFile.ParseCsv(DocumentCsv.Build(Web(user)));
        var header = rows[0];
        string Cell(string recordType, string column, Func<string[], bool>? where = null)
            => rows.Skip(1).Single(r => r[0] == recordType && (where?.Invoke(r) ?? true))[Array.IndexOf(header, column)];

        Cell("routine", "name").Should().Be("' -2+3");
        Cell("habit", "name", r => r[Array.IndexOf(header, "id")] == TestIds.Habit(11).ToString()).Should().Be("'@SUM(1,2)");
        Cell("habit", "name", r => r[Array.IndexOf(header, "id")] == TestIds.Habit(12).ToString()).Should().Be("'\t+SUM(1)");
        Cell("day_note", "text", r => r[Array.IndexOf(header, "date")] == "2027-01-13").Should().Be("'=cmd|' /C calc'!A0");
        Cell("feedback", "title", r => r[Array.IndexOf(header, "id")] == "3").Should().Be("'=1+1");
        Cell("day_note", "encrypted_iv", r => r[Array.IndexOf(header, "date")] == "2027-01-14").Should().Be("+aXY=");
        Cell("helps", "encrypted").Should().Be("+aGVscHM=");
        Cell("journal_key", "recovery_wrapped").Should().Be("+nc=");
    }
}
