using System.Net;
using System.Text.Json;
using Ember.Core.Models;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

/// <summary>
/// A stored time per pill slot (API v1.39, habit-visuals-v1.md "Slot times"). Bodies are written as JSON so each one is exactly what a
/// client sends; the beta.6.1 ones are what its editor sends (slots without a <c>time</c> key, reminder times on their own).
/// </summary>
public class PillSlotTimesApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static JsonElement Body(string json) => JsonElement.Parse(json);

    private static async Task<string> CreateAsync(ApiClient user, string json)
    {
        var habit = await (await user.Post("/api/habits", Body(json))).ExpectJson(HttpStatusCode.Created);
        return $"/api/habits/{habit.GetProperty("id").GetGuid()}";
    }

    private static async Task<(string Slots, string Times)> ShapeAsync(HttpResponseMessage response, HttpStatusCode status = HttpStatusCode.OK)
    {
        var habit = await response.ExpectJson(status);
        return (habit.GetProperty("pillSlots").GetRawText(), habit.GetProperty("reminderTimes").GetRawText());
    }

    private static async Task ExpectError(HttpResponseMessage response, string field, string message)
        => await response.ExpectErrors($$"""{"{{field}}":["{{message}}"]}""");

    private Task<DateTime?> NextReminderAsync(string url)
    {
        var id = Guid.Parse(url[(url.LastIndexOf('/') + 1)..]);
        return Host.Db(db => db.Habits.Where(h => h.Id == id).Select(h => h.NextReminderUtc).SingleAsync());
    }

    private const string Pills = """ "name": "Vitamins", "frequency": "daily", "picture": "pills" """;

    [DockerFact]
    public async Task Slot_times_are_stored_and_read_back_as_HH_mm_and_give_the_reminder_times()
    {
        var user = await Host.SignedInAsync();

        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "name": "Morning" }, { "name": "Evening", "time": "20:00" }] }""");

        (await ShapeAsync(await user.Get(url))).Should().Be((
            """[{"name":"Morning","note":"","time":null},{"name":"Evening","note":"","time":"20:00"}]""", """["20:00"]"""));
        (await NextReminderAsync(url)).Should().NotBeNull();
    }

    [DockerFact]
    public async Task An_absent_a_null_and_a_set_time_are_three_states()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 1, "pillSlots": [{ "name": "Morning", "time": "08:00" }] }""");

        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast" }] }""")))).Should().Be((
            """[{"name":"Breakfast","note":"","time":"08:00"}]""", """["08:00"]"""), "a slot without a time key keeps its time");
        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast", "time": null }] }""")))).Should().Be((
            """[{"name":"Breakfast","note":"","time":null}]""", "[]"), "a null time clears it");
        (await NextReminderAsync(url)).Should().BeNull();
        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast", "time": "07:15" }] }""")))).Should().Be((
            """[{"name":"Breakfast","note":"","time":"07:15"}]""", """["07:15"]"""));
    }

    [DockerFact]
    public async Task Every_time_null_with_empty_names_stores_no_slots_and_no_reminder()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "time": "08:00" }, { "time": "20:00" }] }""");

        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "", "note": "", "time": null }, { "name": "", "note": "", "time": null }] }"""))))
            .Should().Be(("[]", "[]"));
        (await NextReminderAsync(url)).Should().BeNull();
    }

    [DockerFact]
    public async Task Slot_times_that_break_a_rule_are_refused_and_nothing_is_written()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "name": "Morning", "time": "08:00" }] }""");
        const string order = "Each time must be later than the slot times above it.";

        await ExpectError(await user.Patch(url, Body("""{ "name": "Pills", "pillSlots": [{ "time": "20:00" }, { "time": "08:00" }] }""")), "pillSlots", order);
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "08:00" }, { "time": "08:00" }] }""")), "pillSlots", order);
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "08:00" }, {}, { "time": "21:00" }] }""")), "pillSlots",
            "Only the first 2 slots can have a time, one per check-in.");
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "8am" }] }""")), "pillSlots", "Each time must be a time as HH:mm.");
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "" }] }""")), "pillSlots", "Each time must be a time as HH:mm.");
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "08:00" }], "reminderTimes": ["09:00"] }""")), "reminderTimes",
            "Must be the pill slots' times.");
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "08:00" }], "reminderTime": "09:00" }""")), "reminderTimes",
            "Must be the pill slots' times.");
        await ExpectError(await user.Patch(url, Body("""{ "pillSlots": [{ "time": "08:00" }], "clearReminder": true }""")), "pillSlots",
            "Can't hold times with clearReminder.");
        await ExpectError(await user.Post("/api/habits", Body($$"""{ {{Pills}}, "pillSlots": [{ "time": "08:00" }], "reminderTimes": ["09:00"] }""")),
            "reminderTimes", "Must be the pill slots' times.");

        (await ShapeAsync(await user.Get(url))).Should().Be(("""[{"name":"Morning","note":"","time":"08:00"}]""", """["08:00"]"""));
        (await (await user.Get(url)).ExpectJson()).GetProperty("name").GetString().Should().Be("Vitamins");
    }

    [DockerFact]
    public async Task Matching_reminder_times_and_clearReminder_with_every_time_null_are_accepted()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "time": "08:00" }, { "time": "20:00" }], "reminderTimes": ["20:00", "08:00"] }""");

        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Morning", "time": null }], "clearReminder": true }"""))))
            .Should().Be(("""[{"name":"Morning","note":"","time":null}]""", "[]"));
    }

    [DockerFact]
    public async Task Slots_sent_with_the_reminder_times_they_give_are_accepted_on_every_editor_path()
    {
        var user = await Host.SignedInAsync();
        var untimed = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "name": "Morning", "time": null }, { "time": null }], "reminderTimes": [] }""");
        (await ShapeAsync(await user.Get(untimed))).Should().Be(("""[{"name":"Morning","note":"","time":null}]""", "[]"));

        var url = await CreateAsync(user, """{ "name": "Vitamins", "frequency": "daily", "timesPerDay": 3, "reminderTimes": ["08:00"] }""");
        (await ShapeAsync(await user.Patch(url, Body("""
            { "picture": "pills", "pillSlots": [{ "time": "08:00" }, { "time": null }, { "time": null }], "reminderTimes": ["08:00"] }
            """)))).Should().Be(("""[{"name":"","note":"","time":"08:00"}]""", """["08:00"]"""));
        (await ShapeAsync(await user.Patch(url, Body("""
            { "pillSlots": [{ "time": "08:00" }, { "time": "13:00" }, { "name": "Bedtime", "time": "21:00" }], "reminderTimes": ["08:00", "13:00", "21:00"] }
            """)))).Should().Be((
            """[{"name":"","note":"","time":"08:00"},{"name":"","note":"","time":"13:00"},{"name":"Bedtime","note":"","time":"21:00"}]""",
            """["08:00","13:00","21:00"]"""));
        (await ShapeAsync(await user.Patch(url, Body("""
            { "timesPerDay": 2, "pillSlots": [{ "time": "08:00" }, { "time": "13:00" }, { "name": "Bedtime", "time": null }], "reminderTimes": ["08:00", "13:00"] }
            """)))).Should().Be((
            """[{"name":"","note":"","time":"08:00"},{"name":"","note":"","time":"13:00"},{"name":"Bedtime","note":"","time":null}]""",
            """["08:00","13:00"]"""));
        (await ShapeAsync(await user.Patch(url, Body("""
            { "pillSlots": [{ "time": null }, { "time": null }, { "name": "Bedtime", "time": null }], "reminderTimes": [] }
            """)))).Should().Be((
            """[{"name":"","note":"","time":null},{"name":"","note":"","time":null},{"name":"Bedtime","note":"","time":null}]""", "[]"));
        (await NextReminderAsync(url)).Should().BeNull();
    }

    [DockerFact]
    public async Task A_beta_6_1_create_with_reminder_times_and_untimed_slots_gets_the_times_from_the_top()
    {
        var user = await Host.SignedInAsync();

        var url = await CreateAsync(user, $$"""
            { {{Pills}}, "timesPerDay": 3, "reminderTimes": ["20:00", "08:00"], "pillSlots": [{ "name": "Morning", "note": "Iron" }, { "name": "Evening", "note": "" }] }
            """);

        (await ShapeAsync(await user.Get(url))).Should().Be((
            """[{"name":"Morning","note":"Iron","time":"08:00"},{"name":"Evening","note":"","time":"20:00"}]""", """["08:00","20:00"]"""));
    }

    [DockerFact]
    public async Task A_beta_6_1_rename_with_a_shorter_list_keeps_every_time()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "name": "Morning", "time": "08:00" }, { "name": "Evening", "time": "20:00" }] }""");

        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast", "note": "" }] }""")))).Should().Be((
            """[{"name":"Breakfast","note":"","time":"08:00"},{"name":"","note":"","time":"20:00"}]""", """["08:00","20:00"]"""));
    }

    [DockerFact]
    public async Task A_beta_6_1_times_edit_keeps_the_slots_for_the_same_count_and_fills_from_the_top_for_another()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 3, "pillSlots": [{ "name": "Morning" }, { "name": "Lunch", "time": "12:00" }, { "name": "Evening", "time": "20:00" }] }""");

        (await ShapeAsync(await user.Patch(url, Body("""{ "reminderTimes": ["12:30", "21:00"] }""")))).Should().Be((
            """[{"name":"Morning","note":"","time":null},{"name":"Lunch","note":"","time":"12:30"},{"name":"Evening","note":"","time":"21:00"}]""",
            """["12:30","21:00"]"""));
        (await ShapeAsync(await user.Patch(url, Body("""{ "reminderTimes": ["07:00", "12:00", "19:00"] }""")))).Should().Be((
            """[{"name":"Morning","note":"","time":"07:00"},{"name":"Lunch","note":"","time":"12:00"},{"name":"Evening","note":"","time":"19:00"}]""",
            """["07:00","12:00","19:00"]"""));
    }

    [DockerFact]
    public async Task A_beta_6_1_patch_that_lowers_the_count_and_renames_keeps_both_times()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 3, "pillSlots": [{ "name": "Morning", "time": "08:00" }, { "name": "Lunch" }, { "name": "Bedtime", "time": "21:00" }] }""");

        (await ShapeAsync(await user.Patch(url, Body("""
            { "timesPerDay": 2, "pillSlots": [{ "name": "Morning", "note": "" }, { "name": "Midday", "note": "" }, { "name": "Bedtime", "note": "" }] }
            """)))).Should().Be((
            """[{"name":"Morning","note":"","time":"08:00"},{"name":"Midday","note":"","time":"21:00"},{"name":"Bedtime","note":"","time":null}]""",
            """["08:00","21:00"]"""));
    }

    [DockerFact]
    public async Task A_count_drop_in_the_new_shape_keeps_the_names_past_the_count_without_times()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 3, "pillSlots": [{ "time": "08:00" }, { "time": "12:00" }, { "name": "Bedtime", "time": "21:00" }] }""");

        (await ShapeAsync(await user.Patch(url, Body("""
            { "timesPerDay": 2, "pillSlots": [{ "time": "08:00" }, { "time": "12:00" }, { "name": "Bedtime", "time": null }] }
            """)))).Should().Be((
            """[{"name":"","note":"","time":"08:00"},{"name":"","note":"","time":"12:00"},{"name":"Bedtime","note":"","time":null}]""",
            """["08:00","12:00"]"""));
    }

    [DockerFact]
    public async Task A_time_only_change_needs_no_consent_but_a_name_change_does()
    {
        var user = await Host.SignedInAsync();
        var userId = await user.IdAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "pillSlots": [{ "name": "Morning", "note": "Iron", "time": "08:00" }] }""");
        await Host.Db(db => db.Users.Where(u => u.Id == userId).ExecuteUpdateAsync(s => s.SetProperty(u => u.HealthDataConsentAt, (DateTime?)null)));

        (await ShapeAsync(await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Morning", "note": "Iron", "time": "09:00" }] }""")))).Times
            .Should().Be("""["09:00"]""");
        await (await user.Patch(url, Body("""{ "pillSlots": [{ "name": "Breakfast", "note": "Iron", "time": "09:00" }] }""")))
            .ExpectProblem(HttpStatusCode.Forbidden, "consent_required");
    }

    [DockerFact]
    public async Task A_pill_habit_from_before_slot_times_reads_and_renames_with_its_reminder_times_on_the_slots()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 2, "pillSlots": [{ "name": "Morning" }, { "name": "Evening" }] }""");
        var id = Guid.Parse(url[(url.LastIndexOf('/') + 1)..]);
        await Host.Db(db => db.Habits.Where(h => h.Id == id).ExecuteUpdateAsync(s => s
            .SetProperty(h => h.ReminderTimes, new List<TimeOnly> { new(8, 0), new(20, 0) })
            .SetProperty(h => h.PillSlots, new List<PillSlot> { new("Morning", ""), new("Evening", "") })));

        var read = await ShapeAsync(await user.Get(url));
        var renamed = await ShapeAsync(await user.Patch(url, Body("""{ "name": "Evening vitamins" }""")));

        read.Should().Be(("""[{"name":"Morning","note":"","time":"08:00"},{"name":"Evening","note":"","time":"20:00"}]""", """["08:00","20:00"]"""));
        renamed.Should().Be(read);
    }

    [DockerFact]
    public async Task A_pill_habit_with_far_too_many_check_ins_a_day_is_refused_on_create_and_change()
    {
        var user = await Host.SignedInAsync();
        var url = await CreateAsync(user, $$"""{ {{Pills}}, "timesPerDay": 1 }""");

        await ExpectError(await user.Post("/api/habits", Body($$"""{ {{Pills}}, "timesPerDay": 2147483647 }""")),
            "timesPerDay", "Must be between 1 and 10.");
        await ExpectError(await user.Patch(url, Body("""{ "timesPerDay": 2147483647 }""")), "timesPerDay", "Must be between 1 and 10.");
    }
}
