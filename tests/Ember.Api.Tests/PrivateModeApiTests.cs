using System.Net;
using System.Text.Json;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

/// <summary>
/// Private mode on the server (API v1.43, contract "Private mode v1.43"): a key without a passphrase and the pill slots' names and
/// notes sealed into one blob per habit while the slot times stay readable. Bodies are JSON strings so each is exactly what a client sends.
/// </summary>
public class PrivateModeApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private const string Pills = """ "name": "Vitamins", "frequency": "daily", "picture": "pills", "timesPerDay": 2 """;
    private const string Plain = """[{ "name": "Morning", "note": "Vitamin D", "time": "08:00" }, { "name": "Evening", "time": "20:00" }]""";

    private static string B64(int bytes, byte fill = 7) => Convert.ToBase64String(Enumerable.Repeat(fill, bytes).ToArray());

    private static string Blob(byte fill = 7) => $$"""{ "v": 1, "iv": "{{B64(12)}}", "ct": "{{B64(40, fill)}}" }""";

    private static string KeyBody(bool passphrase, int? ifVersion = null, string recoveryWrapped = "")
        => $$"""
            {
              {{(passphrase ? $$""" "passphrase": { "salt": "{{B64(16)}}", "iterations": 600000, "iv": "{{B64(12)}}", "wrapped": "{{B64(48)}}" }, """ : "")}}
              "recovery": { "salt": "{{B64(16)}}", "iv": "{{B64(12)}}", "wrapped": "{{(recoveryWrapped.Length > 0 ? recoveryWrapped : B64(48))}}" },
              "password": "{{ApiClient.Passphrase}}"{{(ifVersion is { } v ? $$""", "ifVersion": {{v}}""" : "")}}
            }
            """;

    private static JsonElement Body(string json) => JsonElement.Parse(json);

    private static async Task TurnOnAsync(ApiClient user, bool passphrase = false)
        => await (await user.Put("/api/me/journal-key", Body(KeyBody(passphrase)))).Expect(HttpStatusCode.OK);

    private static async Task<(Guid Id, string Url)> CreatePillsAsync(ApiClient user, string slots = Plain)
    {
        var habit = await (await user.Post("/api/habits", Body($$"""{ {{Pills}}, "pillSlots": {{slots}} }"""))).ExpectJson(HttpStatusCode.Created);
        var id = habit.GetProperty("id").GetGuid();
        return (id, $"/api/habits/{id}");
    }

    private static async Task<JsonElement> JournalAsync(ApiClient user)
        => (await (await user.Get("/api/me")).ExpectJson()).GetProperty("journal");

    private static Task<HttpResponseMessage> Seal(ApiClient user, string url, string was, string? blob = null)
        => user.Post($"{url}/pill-slot-text", Body($$"""{ "pillSlotText": {{blob ?? Blob()}}, "pillSlotsWas": {{was}} }"""));

    private static async Task ExpectFieldError(HttpResponseMessage response, string field)
        => (await response.ExpectProblem(HttpStatusCode.BadRequest, "validation")).GetProperty("errors").Has(field).Should().BeTrue();

    private static string Slots(JsonElement habit) => habit.GetProperty("pillSlots").GetRawText();

    private const string WasPlain = """[{ "name": "Morning", "note": "Vitamin D" }, { "name": "Evening", "note": "" }]""";
    private const string BlankSlots = """[{"name":"","note":"","time":"08:00"},{"name":"","note":"","time":"20:00"}]""";

    [DockerFact]
    public async Task A_key_without_a_passphrase_is_stored_and_read_back_and_a_passphrase_can_be_added_and_dropped_again()
    {
        var user = await Host.SignedInAsync();

        var created = await (await user.Put("/api/me/journal-key", Body(KeyBody(passphrase: false)))).ExpectJson();
        created.GetProperty("passphrase").ValueKind.Should().Be(JsonValueKind.Null);
        (await (await user.Get("/api/me/journal-key")).ExpectJson()).GetProperty("passphrase").ValueKind.Should().Be(JsonValueKind.Null);
        (await JournalAsync(user)).GetProperty("encrypted").GetBoolean().Should().BeTrue();

        var withPassphrase = await (await user.Put("/api/me/journal-key", Body(KeyBody(passphrase: true, ifVersion: 1)))).ExpectJson();
        withPassphrase.GetProperty("passphrase").GetProperty("iterations").GetInt32().Should().Be(600000);
        var dropped = await (await user.Put("/api/me/journal-key", Body(KeyBody(passphrase: false, ifVersion: 2)))).ExpectJson();
        (dropped.GetProperty("version").GetInt32(), dropped.GetProperty("passphrase").ValueKind).Should().Be((3, JsonValueKind.Null));
        dropped.GetProperty("recovery").GetProperty("wrapped").GetString().Should().Be(B64(48));
    }

    [DockerFact]
    public async Task A_passphrase_wrap_that_is_sent_must_be_whole_and_the_recovery_wrap_is_always_required()
    {
        var user = await Host.SignedInAsync();

        await ExpectFieldError(await user.Put("/api/me/journal-key", Body($$"""
            { "passphrase": { "salt": "{{B64(16)}}", "iterations": 600000, "wrapped": "{{B64(48)}}" },
              "recovery": { "salt": "{{B64(16)}}", "iv": "{{B64(12)}}", "wrapped": "{{B64(48)}}" }, "password": "{{ApiClient.Passphrase}}" }
            """)), "passphrase.iv");
        await ExpectFieldError(await user.Put("/api/me/journal-key", Body($$"""{ "password": "{{ApiClient.Passphrase}}" }""")), "recovery.salt");
        (await user.Get("/api/me/journal-key")).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [DockerFact]
    public async Task Sealing_moves_the_names_and_notes_into_the_blob_and_leaves_the_times_and_the_reminder_alone()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        var before = await JournalAsync(user);
        (before.GetProperty("plaintextLeft").GetInt32(), before.GetProperty("encryptedLeft").GetInt32()).Should().Be((1, 0));
        var reminder = await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.NextReminderUtc).SingleAsync());
        reminder.Should().NotBeNull();

        var sealedHabit = await (await Seal(user, url, WasPlain)).ExpectJson();

        Slots(sealedHabit).Should().Be(BlankSlots);
        sealedHabit.GetProperty("pillSlotText").GetRawText().Should().Be($$"""{"v":1,"iv":"{{B64(12)}}","ct":"{{B64(40)}}"}""");
        sealedHabit.GetProperty("reminderTimes").GetRawText().Should().Be("""["08:00","20:00"]""");
        var after = await JournalAsync(user);
        (after.GetProperty("plaintextLeft").GetInt32(), after.GetProperty("encryptedLeft").GetInt32()).Should().Be((0, 1));
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.NextReminderUtc).SingleAsync())).Should().Be(reminder);
        (await (await user.Get(url)).ExpectJson()).GetProperty("pillSlotText").GetProperty("ct").GetString().Should().Be(B64(40));
        (await Host.Db(db => db.Habits.AsNoTracking().SingleAsync(h => h.Id == id))).PillSlots
            .Should().OnlyContain(s => s.Name == "" && s.Note == "").And.HaveCount(2);
    }

    [DockerFact]
    public async Task Sealing_ignores_trailing_empty_entries_and_refuses_a_habit_without_text_even_with_no_consent()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        var (bareId, bare) = await CreatePillsAsync(user, """[{ "time": "08:00" }]""");
        await TurnOnAsync(user);
        await Host.Db(db => db.Users.ExecuteUpdateAsync(s => s.SetProperty(u => u.ConsentPolicyVersion, "older")));

        await (await Seal(user, url, """[{ "name": "Morning", "note": "Vitamin D" }, { "name": "Evening" }, { }, { "name": "", "note": "" }]""")).Expect(HttpStatusCode.OK);
        await (await Seal(user, bare, "[]")).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await Host.Db(db => db.Habits.Where(h => h.Id == bareId).Select(h => h.PillSlotsCipherVersion).SingleAsync())).Should().BeNull();
    }

    [DockerFact]
    public async Task A_habit_edit_that_started_before_a_seal_does_not_put_the_plaintext_text_back_next_to_the_blob()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        var userId = await user.IdAsync();
        await TurnOnAsync(user);

        await Host.Service(async habits =>
        {
            var stale = await habits.GetHabitAsync(userId, id);
            stale!.PillSlots.Should().Contain(s => s.Name == "Morning");
            await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);

            var (result, _) = await habits.EditHabitAsync(userId, id, null, null, false,
                pillSlots: [new PillSlot("", "", new TimeOnly(7, 0)), new PillSlot("", "", new TimeOnly(21, 0))], pillSlotTimesSent: true);
            return result;
        });

        var stored = await Host.Db(db => db.Habits.AsNoTracking().SingleAsync(h => h.Id == id));
        stored.PillSlotsCipherText.Should().Be(B64(40));
        stored.PillSlots.Should().Equal(new PillSlot("", "", new TimeOnly(7, 0)), new PillSlot("", "", new TimeOnly(21, 0)));
    }

    [DockerFact]
    public async Task A_plaintext_edit_that_was_checked_before_a_seal_is_a_conflict_and_leaves_the_blob_and_blank_slots_alone()
    {
        var user = await Host.SignedInAsync();
        const string repeated = """[{ "name": "Pill", "note": "Pill", "time": "08:00" }, { "name": "Pill", "time": "20:00" }]""";
        var (id, url) = await CreatePillsAsync(user, repeated);
        var userId = await user.IdAsync();
        await TurnOnAsync(user);

        var result = await Host.Service(async habits =>
        {
            await (await Seal(user, url, """[{ "name": "Pill", "note": "Pill" }, { "name": "Pill" }]""")).Expect(HttpStatusCode.OK);
            return (await habits.EditHabitAsync(userId, id, null, null, false, pillSlots:
                [new PillSlot("Pill", "Pill", new TimeOnly(8, 0)), new PillSlot("Pill", "", new TimeOnly(20, 0))], pillSlotTimesSent: true)).Result;
        });

        result.Should().Be(HabitWriteResult.SlotTextChanged);
        var stored = await Host.Db(db => db.Habits.AsNoTracking().SingleAsync(h => h.Id == id));
        stored.PillSlotsCipherText.Should().Be(B64(40));
        stored.PillSlots.Should().Equal(new PillSlot("", "", new TimeOnly(8, 0)), new PillSlot("", "", new TimeOnly(20, 0)));
        await (await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Pill", "note": "Pill", "time": "08:00" }, { "name": "Pill", "time": "20:00" }] }""")))
            .ExpectProblem(HttpStatusCode.BadRequest, "validation");
    }

    [DockerFact]
    public async Task A_sealed_write_is_a_conflict_when_the_key_is_gone_by_the_time_the_habit_is_written()
    {
        var user = await Host.SignedInAsync();
        var userId = await user.IdAsync();
        var cipher = new JournalCipher(1, B64(12), B64(40));

        var created = await Host.Service(habits => habits.AddHabitAsync(userId,
            new HabitDefinition("Vitamins", Picture: HabitPicture.Pills, PillSlots: [new PillSlot("", "", new TimeOnly(8, 0))]),
            null, false, true, cipher));

        created.Result.Should().Be(HabitWriteResult.SlotTextChanged);
        (await Host.Db(db => db.Habits.CountAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task A_create_with_sealed_text_and_an_id_another_account_holds_is_refused_cleanly_and_a_stale_null_blob_write_cannot_put_plaintext_back()
    {
        var owner = await Host.SignedInAsync();
        var (takenId, _) = await CreatePillsAsync(owner);
        var user = await Host.SignedInAsync();
        var userId = await user.IdAsync();
        var (id, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);

        var taken = await Host.Service(habits => habits.AddHabitAsync(userId,
            new HabitDefinition("Vitamins", Picture: HabitPicture.Pills, PillSlots: [new PillSlot("", "", new TimeOnly(8, 0))], Id: takenId),
            null, false, true, new JournalCipher(1, B64(12), B64(40))));

        taken.Result.Should().Be(HabitWriteResult.IdTaken);

        var result = await Host.Service(async habits =>
        {
            await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);
            return (await habits.EditHabitAsync(userId, id, null, null, false, pillSlots:
                [new PillSlot("Morning", "Vitamin D", new TimeOnly(8, 0)), new PillSlot("Evening", "", new TimeOnly(20, 0))],
                pillSlotTimesSent: true, pillSlotText: new PillSlotTextChange(null))).Result;
        });

        result.Should().Be(HabitWriteResult.SlotTextChanged);
        (await Host.Db(db => db.Habits.AsNoTracking().SingleAsync(h => h.Id == id))).PillSlotsCipherText.Should().Be(B64(40));
    }

    [DockerFact]
    public async Task Sealing_is_a_conflict_when_the_stored_text_is_not_what_the_client_read_and_changes_nothing()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);

        foreach (var was in new[]
        {
            """[{ "name": "Morning", "note": "Vitamin D" }]""",
            """[{ "name": "Morning", "note": "Vitamin C" }, { "name": "Evening" }]""",
            """[{ "name": "Morning", "note": "Vitamin D" }, { "name": "Evening" }, { "name": "Night" }]""",
            "[]",
        })
            await (await Seal(user, url, was)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        var stored = await Host.Db(db => db.Habits.AsNoTracking().SingleAsync(h => h.Id == id));
        stored.PillSlotsCipherVersion.Should().BeNull();
        stored.PillSlots.Select(s => s.Name).Should().Equal("Morning", "Evening");

        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);
        await (await Seal(user, url, """[{ "name": "", "note": "" }]""", Blob(9))).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherText).SingleAsync())).Should().Be(B64(40));
    }

    [DockerFact]
    public async Task Sealing_is_refused_without_Private_mode_or_while_it_turns_off_for_other_peoples_habits_and_for_a_malformed_body()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);

        await ExpectFieldError(await Seal(user, url, WasPlain), "pillSlotText");

        await TurnOnAsync(user);
        var stranger = await Host.SignedInAsync();
        await TurnOnAsync(stranger);
        await (await Seal(stranger, url, WasPlain)).ExpectProblem(HttpStatusCode.NotFound);
        await ExpectFieldError(await user.Post($"{url}/pill-slot-text", Body($$"""{ "pillSlotText": {{Blob()}} }""")), "pillSlotsWas");
        await ExpectFieldError(await user.Post($"{url}/pill-slot-text", Body("""{ "pillSlotsWas": [] }""")), "pillSlotText");
        await ExpectFieldError(await Seal(user, url, WasPlain, """{ "v": 2, "iv": "x", "ct": "y" }"""), "pillSlotText.v");
        await ExpectFieldError(await Seal(user, url, $$"""[{ "name": "{{new string('a', 25)}}" }]"""), "pillSlotsWas");
        await ExpectFieldError(await Seal(user, url, """[{ "name": "Morning\u0000" }]"""), "pillSlotsWas");
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherVersion).SingleAsync())).Should().BeNull();

        var plain = await Host.SignedInAsync();
        var walk = (await plain.CreateHabitAsync()).GetProperty("id").GetGuid();
        await TurnOnAsync(plain);
        await (await Seal(plain, $"/api/habits/{walk}", "[]")).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);
        await (await Seal(user, url, WasPlain)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherVersion).SingleAsync())).Should().BeNull();
    }

    [DockerFact]
    public async Task Sealing_needs_no_consent_but_writing_new_sealed_text_does()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        var (_, other) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await Host.Db(db => db.Users.ExecuteUpdateAsync(s => s.SetProperty(u => u.ConsentPolicyVersion, "older")));

        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);
        await (await user.Patch(other, Body($$"""{ "pillSlots": [{ "time": "09:00" }], "pillSlotText": {{Blob(3)}} }"""))).ExpectProblem(HttpStatusCode.Forbidden, "consent_required");
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherVersion).SingleAsync())).Should().Be(1);
    }

    [DockerFact]
    public async Task While_Private_mode_is_on_slot_text_is_refused_in_plaintext_unless_it_is_what_the_habit_holds()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);

        await ExpectFieldError(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast" }] }""")), "pillSlots");
        await ExpectFieldError(await user.Post("/api/habits", Body($$"""{ {{Pills}}, "pillSlots": [{ "name": "Morning" }] }""")), "pillSlots");

        var sameText = await (await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Morning", "note": "Vitamin D", "time": "07:30" }, { "name": "Evening", "time": "20:00" }] }"""))).ExpectJson();
        sameText.GetProperty("pillSlots").GetRawText().Should().Be(
            """[{"name":"Morning","note":"Vitamin D","time":"07:30"},{"name":"Evening","note":"","time":"20:00"}]""");
    }

    [DockerFact]
    public async Task A_write_without_slot_text_cannot_blank_the_plaintext_text_a_habit_still_holds()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);

        var timesOnly = await (await user.Patch(url, Body("""{ "pillSlots": [{ "time": "07:00" }, { "time": "21:00" }] }"""))).ExpectJson();
        Slots(timesOnly).Should().Be("""[{"name":"Morning","note":"Vitamin D","time":"07:00"},{"name":"Evening","note":"","time":"21:00"}]""");

        var cleared = await (await user.Patch(url, Body("""{ "pillSlots": [] }"""))).ExpectJson();
        cleared.GetProperty("pillSlots").EnumerateArray().Select(s => s.GetProperty("name").GetString()).Should().Equal("Morning", "Evening");
    }

    [DockerFact]
    public async Task A_sealed_write_stores_the_blob_keeps_it_when_absent_and_removes_it_when_null()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);

        var replaced = await (await user.Patch(url, Body($$"""{ "pillSlots": [{ "time": "07:00" }, { "time": "21:00" }], "pillSlotText": {{Blob(9)}} }"""))).ExpectJson();
        replaced.GetProperty("pillSlotText").GetProperty("ct").GetString().Should().Be(B64(40, 9));
        Slots(replaced).Should().Be("""[{"name":"","note":"","time":"07:00"},{"name":"","note":"","time":"21:00"}]""");

        var kept = await (await user.Patch(url, Body("""{ "pillSlots": [{ "time": "06:00" }, { "time": "21:00" }] }"""))).ExpectJson();
        kept.GetProperty("pillSlotText").GetProperty("ct").GetString().Should().Be(B64(40, 9));

        var cleared = await (await user.Patch(url, Body("""{ "pillSlotText": null }"""))).ExpectJson();
        cleared.GetProperty("pillSlotText").ValueKind.Should().Be(JsonValueKind.Null);
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherIv).SingleAsync())).Should().BeNull();
    }

    [DockerFact]
    public async Task A_blob_is_refused_next_to_plaintext_text_without_a_key_for_a_habit_that_is_not_pills_and_when_malformed()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        var walk = $"/api/habits/{(await user.CreateHabitAsync()).GetProperty("id").GetGuid()}";

        await ExpectFieldError(await user.Patch(url, Body($$"""{ "pillSlotText": {{Blob()}} }""")), "pillSlotText");

        await TurnOnAsync(user);
        await ExpectFieldError(await user.Patch(url, Body($$"""{ "pillSlots": [{ "name": "Morning" }], "pillSlotText": {{Blob()}} }""")), "pillSlotText");
        await ExpectFieldError(await user.Patch(url, Body($$"""{ "pillSlotText": {{Blob()}}, "timesPerDay": 3 }""")), "pillSlotText");
        (await (await user.Get(url)).ExpectJson()).GetProperty("timesPerDay").GetInt32().Should().Be(2, "a refused write changes nothing");
        await ExpectFieldError(await user.Patch(walk, Body($$"""{ "pillSlotText": {{Blob()}} }""")), "pillSlotText");
        var (_, clean) = await CreatePillsAsync(user, """[{ "time": "08:00" }]""");
        await ExpectFieldError(await user.Patch(clean, Body($$"""{ "pillSlotText": { "v": 1, "iv": "{{B64(12)}}", "ct": "{{B64(6200)}}" } }""")), "pillSlotText.ct");
        await ExpectFieldError(await user.Patch(clean, Body($$"""{ "pillSlotText": { "v": 1, "iv": "short", "ct": "{{B64(40)}}" } }""")), "pillSlotText.iv");
        await (await user.Patch(clean, Body($$"""{ "pillSlotText": { "v": 1, "iv": "{{B64(12)}}", "ct": "{{B64(6000)}}" } }"""))).Expect(HttpStatusCode.OK);
    }

    [DockerFact]
    public async Task A_habit_can_be_created_with_sealed_slot_text()
    {
        var user = await Host.SignedInAsync();
        await TurnOnAsync(user);

        var habit = await (await user.Post("/api/habits", Body($$"""{ {{Pills}}, "pillSlots": [{ "time": "08:00" }, { "time": "20:00" }], "pillSlotText": {{Blob()}} }"""))).ExpectJson(HttpStatusCode.Created);

        habit.GetProperty("pillSlotText").GetProperty("v").GetInt32().Should().Be(1);
        Slots(habit).Should().Be(BlankSlots);
        var counts = await JournalAsync(user);
        (counts.GetProperty("plaintextLeft").GetInt32(), counts.GetProperty("encryptedLeft").GetInt32()).Should().Be((0, 1));
        var off = await Host.SignedInAsync();
        await ExpectFieldError(await off.Post("/api/habits", Body($$"""{ {{Pills}}, "pillSlotText": {{Blob()}} }""")), "pillSlotText");
    }

    [DockerFact]
    public async Task A_sealed_habit_that_stops_being_a_pills_habit_loses_its_blob_and_its_slots()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);

        var cleared = await (await user.Patch(url, Body("""{ "clearPicture": true }"""))).ExpectJson();

        (cleared.GetProperty("pillSlotText").ValueKind, cleared.GetProperty("pillSlots").GetArrayLength()).Should().Be((JsonValueKind.Null, 0));
        (await JournalAsync(user)).GetProperty("encryptedLeft").GetInt32().Should().Be(0);
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherText).SingleAsync())).Should().BeNull();
    }

    [DockerFact]
    public async Task A_lower_check_in_count_keeps_the_blob_and_clears_the_times_past_it()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);

        var fewer = await (await user.Patch(url, Body("""{ "timesPerDay": 1 }"""))).ExpectJson();

        fewer.GetProperty("pillSlotText").GetProperty("ct").GetString().Should().Be(B64(40));
        Slots(fewer).Should().Be("""[{"name":"","note":"","time":"08:00"}]""");
    }

    [DockerFact]
    public async Task Turning_off_waits_for_sealed_slot_text_and_takes_it_back_as_plaintext()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);

        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);
        await (await user.Send(HttpMethod.Delete, "/api/me/journal-key", new { password = ApiClient.Passphrase, discardEncrypted = false }))
            .ExpectProblem(HttpStatusCode.Conflict, "conflict");

        var back = await (await user.Patch(url, Body($$"""{ "pillSlots": {{Plain}}, "pillSlotText": null }"""))).ExpectJson();
        back.GetProperty("pillSlotText").ValueKind.Should().Be(JsonValueKind.Null);
        Slots(back).Should().Be("""[{"name":"Morning","note":"Vitamin D","time":"08:00"},{"name":"Evening","note":"","time":"20:00"}]""");
        await (await user.Send(HttpMethod.Delete, "/api/me/journal-key", new { password = ApiClient.Passphrase, discardEncrypted = false })).Expect(HttpStatusCode.NoContent);
    }

    [DockerFact]
    public async Task Plaintext_slot_text_written_while_turning_off_replaces_the_blob_it_left_behind()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);
        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);

        var written = await (await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast" }] }"""))).ExpectJson();

        written.GetProperty("pillSlotText").ValueKind.Should().Be(JsonValueKind.Null);
        written.GetProperty("pillSlots")[0].GetProperty("name").GetString().Should().Be("Breakfast");
    }

    [DockerFact]
    public async Task Discarding_the_encrypted_data_drops_the_blobs_and_keeps_the_slot_times()
    {
        var user = await Host.SignedInAsync();
        var (id, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);

        await (await user.Send(HttpMethod.Delete, "/api/me/journal-key", new { password = ApiClient.Passphrase, discardEncrypted = true })).Expect(HttpStatusCode.NoContent);

        var habit = await (await user.Get(url)).ExpectJson();
        habit.GetProperty("pillSlotText").ValueKind.Should().Be(JsonValueKind.Null);
        Slots(habit).Should().Be(BlankSlots);
        (await Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.PillSlotsCipherVersion).SingleAsync())).Should().BeNull();
    }

    [DockerFact]
    public async Task The_export_carries_the_blob_and_an_import_into_an_account_with_a_key_restores_it()
    {
        var source = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(source);
        await TurnOnAsync(source);
        await (await Seal(source, url, WasPlain)).Expect(HttpStatusCode.OK);
        var document = JsonElement.Parse(await (await source.Get("/api/me/export")).Expect(HttpStatusCode.OK));
        document.GetProperty("habits")[0].GetProperty("pillSlotText").GetProperty("ct").GetString().Should().Be(B64(40));
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);

        var target = await Host.SignedInAsync();
        await TurnOnAsync(target);
        await (await target.Post("/api/me/import", document)).Expect(HttpStatusCode.NoContent);

        var habit = (await (await target.Get("/api/habits")).ExpectJson())[0];
        (habit.GetProperty("pillSlotText").GetProperty("ct").GetString(), Slots(habit)).Should().Be((B64(40), BlankSlots));
    }

    [DockerFact]
    public async Task An_import_with_plaintext_slot_text_is_refused_by_an_account_with_a_key_and_a_blob_by_one_without()
    {
        var plain = await Host.SignedInAsync();
        await CreatePillsAsync(plain);
        var plaintext = JsonElement.Parse(await (await plain.Get("/api/me/export")).Expect(HttpStatusCode.OK));
        var sealer = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(sealer);
        await TurnOnAsync(sealer);
        await (await Seal(sealer, url, WasPlain)).Expect(HttpStatusCode.OK);
        var sealedDocument = JsonElement.Parse(await (await sealer.Get("/api/me/export")).Expect(HttpStatusCode.OK));

        var keyed = await Host.SignedInAsync();
        await TurnOnAsync(keyed);
        (await (await keyed.Post("/api/me/import", plaintext)).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
            .GetProperty("errors").Has("habits[0].pillSlots").Should().BeTrue();
        var keyless = await Host.SignedInAsync();
        (await (await keyless.Post("/api/me/import", sealedDocument)).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
            .GetProperty("errors").Has("habits[0].pillSlotText").Should().BeTrue();
        (await (await keyless.Get("/api/habits")).ExpectJson()).GetArrayLength().Should().Be(0);
    }

    [DockerFact]
    public async Task The_Discord_export_leaves_the_blob_out()
    {
        var user = await Host.SignedInAsync();
        var (_, url) = await CreatePillsAsync(user);
        await TurnOnAsync(user);
        await (await Seal(user, url, WasPlain)).Expect(HttpStatusCode.OK);
        var userId = await user.IdAsync();

        var web = await Host.Db(db => DataDocumentBuilder.BuildAsync(db, userId, forDiscord: false));
        var discord = await Host.Db(db => DataDocumentBuilder.BuildAsync(db, userId, forDiscord: true));

        web!.Habits.Single().PillSlotText.Should().NotBeNull();
        discord!.Habits.Single().PillSlotText.Should().BeNull();
        discord.Habits.Single().PillSlots.Should().OnlyContain(s => s.Name == "" && s.Note == "");
    }
}
