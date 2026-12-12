using System.Net;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

/// <summary>
/// The "What helps me" list, <c>/api/me/helps</c> (contract "Companion extras v1.17" and "What helps me in plaintext v1.46"): sealed
/// while the private journal is on, plaintext items while it is off or turning off.
/// </summary>
public class HelpsApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private sealed record KeyRequest(object Passphrase, object Recovery, string? Password, int? IfVersion);

    private static string B64(int bytes) => Convert.ToBase64String(Enumerable.Repeat((byte)7, bytes).ToArray());

    private static readonly KeyRequest Key = new(
        new { salt = B64(16), iterations = 600_000, iv = B64(12), wrapped = B64(48) },
        new { salt = B64(16), iv = B64(12), wrapped = B64(48) },
        ApiClient.Passphrase, null);

    private static async Task<ApiClient> WithJournalAsync(ApiHost host, bool consent = true)
    {
        var user = await host.SignedInAsync(consent);
        await (await user.Put("/api/me/journal-key", Key)).Expect(HttpStatusCode.OK);
        return user;
    }

    private static Task<HttpResponseMessage> PutHelps(ApiClient user, string encrypted, int version)
        => user.Put("/api/me/helps", new { encrypted, version });

    private static async Task<int> VersionAsync(HttpResponseMessage response)
        => (await response.ExpectJson()).GetProperty("version").GetInt32();

    private Task<int> HelpsRowsAsync(Guid userId) => Host.Db(db => db.UserHelps.CountAsync(h => h.UserId == userId));

    [DockerFact]
    public async Task Put_and_get_round_trip_and_each_save_needs_the_version_last_read()
    {
        var user = await WithJournalAsync(Host);
        await (await user.Get("/api/me/helps")).ExpectProblem(HttpStatusCode.NotFound, "not_found");

        (await VersionAsync(await PutHelps(user, "first", 0))).Should().Be(1);
        await (await PutHelps(user, "again from zero", 0)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await VersionAsync(await PutHelps(user, "second", 1))).Should().Be(2);
        await (await PutHelps(user, "stale", 1)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await PutHelps(user, "ahead", 3)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        var stored = await (await user.Get("/api/me/helps")).ExpectJson();
        stored.GetProperty("encrypted").GetString().Should().Be("second");
        stored.GetProperty("version").GetInt32().Should().Be(2);
    }

    [DockerFact]
    public async Task Concurrent_saves_from_the_same_version_let_exactly_one_win()
    {
        var user = await WithJournalAsync(Host);
        await (await PutHelps(user, "base", 0)).Expect(HttpStatusCode.OK);

        var responses = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => PutHelps(user, $"device {i}", 1)));

        responses.Count(r => r.StatusCode == HttpStatusCode.OK).Should().Be(1);
        responses.Count(r => r.StatusCode == HttpStatusCode.Conflict).Should().Be(5);
        (await (await user.Get("/api/me/helps")).ExpectJson()).GetProperty("version").GetInt32().Should().Be(2);
    }

    [DockerFact]
    public async Task Saving_needs_the_private_journal_on_and_not_turning_off()
    {
        var user = await Host.SignedInAsync();
        await (await PutHelps(user, "no journal", 0)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        await (await user.Put("/api/me/journal-key", Key)).Expect(HttpStatusCode.OK);
        await (await PutHelps(user, "on", 0)).Expect(HttpStatusCode.OK);
        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);

        await (await PutHelps(user, "turning off", 1)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await (await user.Get("/api/me/helps")).ExpectJson()).GetProperty("encrypted").GetString().Should().Be("on");
    }

    [DockerFact]
    public async Task Encrypted_is_at_most_16_KiB_and_version_must_be_given()
    {
        var user = await WithJournalAsync(Host);

        var tooLong = await (await PutHelps(user, new string('a', 16 * 1024 + 1), 0)).ExpectProblem(HttpStatusCode.BadRequest, "validation");
        var empty = await (await PutHelps(user, "", 0)).ExpectProblem(HttpStatusCode.BadRequest, "validation");
        var noVersion = await (await user.Put("/api/me/helps", new { encrypted = "x" })).ExpectProblem(HttpStatusCode.BadRequest, "validation");
        var negative = await (await PutHelps(user, "x", -1)).ExpectProblem(HttpStatusCode.BadRequest, "validation");

        tooLong.GetProperty("errors").Has("encrypted").Should().BeTrue();
        empty.GetProperty("errors").Has("encrypted").Should().BeTrue();
        noVersion.GetProperty("errors").Has("version").Should().BeTrue();
        negative.GetProperty("errors").Has("version").Should().BeTrue();
        await (await PutHelps(user, new string('a', 16 * 1024), 0)).Expect(HttpStatusCode.OK);
    }

    [DockerFact]
    public async Task Saving_needs_consent_but_reading_and_deleting_dont()
    {
        var user = await WithJournalAsync(Host, consent: false);

        await (await PutHelps(user, "x", 0)).ExpectProblem(HttpStatusCode.Forbidden, "consent_required");
        await (await user.Get("/api/me/helps")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await user.Delete("/api/me/helps")).Expect(HttpStatusCode.NoContent);
    }

    [DockerFact]
    public async Task Delete_removes_the_list_and_is_idempotent_and_a_new_list_starts_again_from_zero()
    {
        var user = await WithJournalAsync(Host);
        await (await PutHelps(user, "x", 0)).Expect(HttpStatusCode.OK);

        await (await user.Delete("/api/me/helps")).Expect(HttpStatusCode.NoContent);
        await (await user.Delete("/api/me/helps")).Expect(HttpStatusCode.NoContent);

        await (await user.Get("/api/me/helps")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        (await VersionAsync(await PutHelps(user, "y", 0))).Should().Be(1);
    }

    [DockerFact]
    public async Task A_sealed_list_stops_a_turn_off_until_the_client_sends_it_as_plaintext_which_then_survives_the_finish()
    {
        var user = await WithJournalAsync(Host);
        await (await PutHelps(user, "x", 0)).Expect(HttpStatusCode.OK);
        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);

        var refused = await (await FinishTurnOff(user, discard: false)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        refused.GetProperty("detail").GetString().Should().Be(
            "Some journal entries, moods, pill box texts or your “What helps me” list are still encrypted. Finish turning the private journal off first.");
        (await JournalCountsAsync(user)).Should().Be((0, 1));

        await (await PutItems(user, version: 1, Item("a", "A walk"))).Expect(HttpStatusCode.OK);
        (await JournalCountsAsync(user)).Should().Be((1, 0));
        await (await FinishTurnOff(user, discard: false)).Expect(HttpStatusCode.NoContent);

        var stored = await (await user.Get("/api/me/helps")).ExpectJson();
        stored.GetProperty("items")[0].GetProperty("text").GetString().Should().Be("A walk");
        stored.GetProperty("version").GetInt32().Should().Be(2);
        (await JournalCountsAsync(user)).Should().Be((0, 0));
    }

    [DockerFact]
    public async Task Discarding_the_journal_deletes_a_sealed_list_only_and_a_plaintext_list_stays()
    {
        var user = await WithJournalAsync(Host);
        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);
        await (await PutItems(user, version: 0, Item("a", "Tea"))).Expect(HttpStatusCode.OK);

        await (await FinishTurnOff(user, discard: true)).Expect(HttpStatusCode.NoContent);

        (await (await user.Get("/api/me/helps")).ExpectJson()).GetProperty("items").GetArrayLength().Should().Be(1);
    }

    private static object Item(string id, string text, string? practiceId = null, string addedAt = "2026-12-01T10:00:00Z")
        => practiceId is null ? new { id, text, addedAt } : new { id, text, practiceId, addedAt };

    private static Task<HttpResponseMessage> PutItems(ApiClient user, int version, params object[] items)
        => user.Put("/api/me/helps", new { items, version });

    private static Task<HttpResponseMessage> FinishTurnOff(ApiClient user, bool discard)
        => user.Send(HttpMethod.Delete, "/api/me/journal-key", new { password = ApiClient.Passphrase, discardEncrypted = discard });

    private static async Task<(int Plaintext, int Encrypted)> JournalCountsAsync(ApiClient user)
    {
        var journal = (await (await user.Get("/api/me")).ExpectJson()).GetProperty("journal");
        return (journal.GetProperty("plaintextLeft").GetInt32(), journal.GetProperty("encryptedLeft").GetInt32());
    }

    private static async Task<string[]> FieldErrorsAsync(HttpResponseMessage response)
        => (await response.ExpectProblem(HttpStatusCode.BadRequest, "validation")).GetProperty("errors").EnumerateObject()
            .Select(p => p.Name).ToArray();

    [DockerFact]
    public async Task With_the_journal_off_the_list_is_saved_and_read_as_plaintext_items_in_order_with_trimmed_text()
    {
        var user = await Host.SignedInAsync();

        (await VersionAsync(await PutItems(user, 0, Item("b", "  Tea  ", "breathing"), Item("a", "A walk")))).Should().Be(1);

        var stored = await (await user.Get("/api/me/helps")).ExpectJson();
        stored.GetProperty("encrypted").ValueKind.Should().Be(JsonValueKind.Null);
        stored.GetProperty("version").GetInt32().Should().Be(1);
        stored.GetProperty("items").GetRawText().Should().Be(
            """[{"id":"b","text":"Tea","practiceId":"breathing","addedAt":"2026-12-01T10:00:00Z"},{"id":"a","text":"A walk","addedAt":"2026-12-01T10:00:00Z"}]""");
        await (await PutItems(user, 0, Item("c", "Stale"))).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await JournalCountsAsync(user)).Should().Be((0, 0), "a plaintext list counts only while a key exists");
    }

    [DockerFact]
    public async Task While_the_journal_is_on_plaintext_items_are_refused_before_the_version_and_a_sealed_write_replaces_a_plaintext_list()
    {
        var user = await Host.SignedInAsync();
        await (await PutItems(user, 0, Item("a", "Tea"))).Expect(HttpStatusCode.OK);
        await (await user.Put("/api/me/journal-key", Key)).Expect(HttpStatusCode.OK);
        (await JournalCountsAsync(user)).Should().Be((1, 0));

        var refused = await (await PutItems(user, 7, Item("a", "Coffee"))).ExpectProblem(HttpStatusCode.BadRequest, "validation");
        refused.GetProperty("errors").GetProperty("items")[0].GetString().Should().Be("Private mode is on. Reload and try again.");

        (await VersionAsync(await PutHelps(user, "sealed", 1))).Should().Be(2);
        var stored = await (await user.Get("/api/me/helps")).ExpectJson();
        (stored.GetProperty("encrypted").GetString(), stored.GetProperty("items").ValueKind).Should().Be(("sealed", JsonValueKind.Null));
        (await JournalCountsAsync(user)).Should().Be((0, 1));
    }

    [DockerFact]
    public async Task Items_keep_the_limits_and_a_body_sends_exactly_one_form()
    {
        var user = await Host.SignedInAsync();
        var full = Enumerable.Range(0, 20).Select(i => Item($"i{i}", $" {new string('x', 80)} ", new string('p', 64))).ToArray();

        (await FieldErrorsAsync(await PutItems(user, 0, [.. full, Item("i20", "One more")]))).Should().Equal("items");
        (await FieldErrorsAsync(await PutItems(user, 0, Item("a", new string('x', 81)), Item("a", "Dup"), Item("", "No id"))))
            .Should().BeEquivalentTo("items[0].text", "items[1].id", "items[2].id");
        (await FieldErrorsAsync(await PutItems(user, 0, Item(new string('i', 65), "   "), Item("b", "Tea\0", ""))))
            .Should().BeEquivalentTo("items[0].id", "items[0].text", "items[1].text", "items[1].practiceId");
        (await FieldErrorsAsync(await PutItems(user, 0, new { id = "a", text = "Tea" }, Item("b", "Tea", addedAt: "2026-12-01T10:00:00"))))
            .Should().BeEquivalentTo("items[0].addedAt", "items[1].addedAt");
        var both = await (await user.Put("/api/me/helps", new { encrypted = "x", items = Array.Empty<object>(), version = 0 }))
            .ExpectProblem(HttpStatusCode.BadRequest, "validation");
        both.GetProperty("errors").GetProperty("encrypted")[0].GetString().Should().Be("Send either encrypted or items.");
        (await FieldErrorsAsync(await user.Put("/api/me/helps", new { version = 0 }))).Should().Equal("encrypted");
        (await HelpsRowsAsync(await user.IdAsync())).Should().Be(0);

        await (await PutItems(user, 0, full)).Expect(HttpStatusCode.OK);
        var stored = (await (await user.Get("/api/me/helps")).ExpectJson()).GetProperty("items");
        (stored.GetArrayLength(), stored[0].GetProperty("text").GetString()).Should().Be((20, new string('x', 80)));
    }

    [DockerFact]
    public async Task The_json_and_csv_exports_hold_a_plaintext_list_as_items()
    {
        var user = await Host.SignedInAsync();
        await (await PutItems(user, 0, Item("a", "Tea, warm", "breathing"))).Expect(HttpStatusCode.OK);

        using var json = JsonDocument.Parse(await (await user.Get("/api/me/export?format=json")).Expect(HttpStatusCode.OK));
        var csv = await (await user.Get("/api/me/export?format=csv")).Expect(HttpStatusCode.OK);

        var helps = json.RootElement.GetProperty("helps");
        helps.GetProperty("encrypted").ValueKind.Should().Be(JsonValueKind.Null);
        helps.GetProperty("items").GetRawText().Should().Contain("\"text\": \"Tea, warm\"");
        var lines = csv.Split("\r\n");
        var header = lines[0].Split(',');
        Array.IndexOf(header, "items").Should().Be(Array.IndexOf(header, "encrypted") + 1);
        lines.Should().ContainSingle(l => l.StartsWith("helps,")).Which.Should().Contain(
            ",,\"[{\"\"id\"\":\"\"a\"\",\"\"text\"\":\"\"Tea, warm\"\",\"\"practiceId\"\":\"\"breathing\"\",\"\"addedAt\"\":\"\"2026-12-01T10:00:00Z\"\"}]\"");
    }

    [DockerFact]
    public async Task Discarding_the_journal_deletes_the_list_but_a_refused_finish_keeps_it()
    {
        var user = await WithJournalAsync(Host);
        await user.CreateHabitAsync();
        var today = (await (await user.Get("/api/me")).ExpectJson()).GetProperty("localToday").GetString();
        await (await user.Put($"/api/day-notes/{today}", new { encrypted = new { v = 1, iv = B64(12), ct = B64(32) } })).Expect(HttpStatusCode.OK);
        await (await PutHelps(user, "x", 0)).Expect(HttpStatusCode.OK);

        await (await user.Send(HttpMethod.Delete, "/api/me/journal-key", new { password = ApiClient.Passphrase, discardEncrypted = false }))
            .ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await HelpsRowsAsync(await user.IdAsync())).Should().Be(1);

        await (await user.Send(HttpMethod.Delete, "/api/me/journal-key", new { password = ApiClient.Passphrase, discardEncrypted = true }))
            .Expect(HttpStatusCode.NoContent);
        (await HelpsRowsAsync(await user.IdAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task Deleting_the_account_deletes_the_list()
    {
        var user = await WithJournalAsync(Host);
        var userId = await user.IdAsync();
        await (await PutHelps(user, "x", 0)).Expect(HttpStatusCode.OK);

        await (await user.Post("/api/me/delete", new DeleteRequest(ApiClient.Passphrase, null))).Expect(HttpStatusCode.NoContent);

        (await HelpsRowsAsync(userId)).Should().Be(0);
    }

    [DockerFact]
    public async Task The_json_export_has_the_ciphertext_and_the_csv_a_helps_row()
    {
        var user = await WithJournalAsync(Host);
        using var empty = JsonDocument.Parse(await (await user.Get("/api/me/export?format=json")).Expect(HttpStatusCode.OK));
        await (await PutHelps(user, "aGVscHM=", 0)).Expect(HttpStatusCode.OK);

        using var json = JsonDocument.Parse(await (await user.Get("/api/me/export?format=json")).Expect(HttpStatusCode.OK));
        var csv = await (await user.Get("/api/me/export?format=csv")).Expect(HttpStatusCode.OK);

        empty.RootElement.GetProperty("helps").ValueKind.Should().Be(JsonValueKind.Null);
        json.RootElement.GetProperty("helps").GetProperty("encrypted").GetString().Should().Be("aGVscHM=");
        var lines = csv.Split("\r\n");
        var column = Array.IndexOf(lines[0].Split(','), "encrypted");
        lines.Should().ContainSingle(l => l.StartsWith("helps,") && l.Split(',')[column] == "aGVscHM=");
    }
}
