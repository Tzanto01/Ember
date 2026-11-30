using System.Net;
using System.Text.Json.Nodes;
using Ember.Core.Rules;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

/// <summary>UUID record ids (contract "Record ids v1.34"): the 426 rule for int ids and creates with a chosen id.</summary>
public class RecordIdApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static async Task<DateOnly> TodayAsync(ApiClient user)
        => DateOnly.Parse((await (await user.Get("/api/me")).ExpectJson()).GetProperty("localToday").GetString()!);

    private static async Task<string?[]> TodayOrderAsync(ApiClient user)
        => (await (await user.Get("/api/me")).ExpectJson()).GetProperty("todayOrder").EnumerateArray().Select(k => k.GetString()).ToArray();

    [DockerFact]
    public async Task An_int_id_in_a_route_is_told_to_update_so_an_offline_queue_keeps_the_edit_while_an_unknown_uuid_is_not_found()
    {
        var user = await Host.SignedInAsync();
        var today = await TodayAsync(user);

        var legacy = new[]
        {
            await user.Put($"/api/habits/12/days/{today:yyyy-MM-dd}", new { completed = true }),
            await user.Delete($"/api/habits/12/notes/{today:yyyy-MM-dd}"),
            await user.Patch("/api/routines/3", new { name = "Morning" }),
            await user.Patch("/api/moods/7", new { archived = true }),
            await user.Get("/api/habits/12"),
        };

        foreach (var response in legacy) await response.ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
        await (await user.Put($"/api/habits/{Guid.CreateVersion7()}/days/{today:yyyy-MM-dd}", new { completed = true }))
            .ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await user.Get("/api/no-such/12")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task An_int_id_in_a_body_is_told_to_update_and_changes_nothing_while_a_malformed_one_stays_a_validation_error()
    {
        var user = await Host.SignedInAsync();
        var habit = (await user.CreateHabitAsync()).GetProperty("id").GetGuid();
        await (await user.Put("/api/me/today-order", new { order = new[] { $"h:{habit}" } })).Expect(HttpStatusCode.OK);
        var today = await TodayAsync(user);

        var legacy = new[]
        {
            await user.Put("/api/me/today-order", new { order = new[] { "h:12" } }),
            await user.Put("/api/routines/order", new { ids = new[] { 1, 2 } }),
            await user.Post("/api/routines", new { name = "Morning", habitIds = new[] { "12" } }),
            await user.Post("/api/habits", new { name = "Water", frequency = "daily", id = 5 }),
            await user.Put($"/api/day-notes/{today:yyyy-MM-dd}", new { mood = "custom:3" }),
        };

        foreach (var response in legacy) await response.ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
        (await TodayOrderAsync(user)).Should().Equal($"h:{habit}");
        (await (await user.Get("/api/routines")).ExpectJson()).GetArrayLength().Should().Be(0);
        (await (await user.Get("/api/habits")).ExpectJson()).GetArrayLength().Should().Be(1);
        await (await user.Post("/api/routines", new { name = "Morning", habitIds = new[] { "abc" } }))
            .ExpectProblem(HttpStatusCode.BadRequest, "validation");
    }

    [DockerFact]
    public async Task A_mood_edit_ignores_an_id_in_its_body_and_edits_the_mood_its_route_names()
    {
        var user = await Host.SignedInAsync();
        var mood = (await (await user.Post("/api/moods", new { label = "Calm" })).ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetGuid();

        var edited = await (await user.Patch($"/api/moods/{mood}", new { id = 5, archived = true })).ExpectJson();

        edited.GetProperty("id").GetGuid().Should().Be(mood);
        edited.GetProperty("archived").GetBoolean().Should().BeTrue();
    }

    [DockerFact]
    public async Task A_habit_routine_and_mood_keep_the_uuidv7_their_creator_chose()
    {
        var user = await Host.SignedInAsync();
        var (habit, routine, mood) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());

        var created = new[]
        {
            (await user.Post("/api/habits", new { id = habit, name = "Water", frequency = "daily" }), $"/api/habits/{habit}"),
            (await user.Post("/api/routines", new { id = routine, name = "Morning", habitIds = new[] { habit } }), $"/api/routines/{routine}"),
            (await user.Post("/api/moods", new { id = mood, label = "Calm" }), $"/api/moods/{mood}"),
        };

        foreach (var (response, location) in created)
        {
            response.Headers.Location!.ToString().Should().Be(location);
            (await response.ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetString().Should().Be(location[(location.LastIndexOf('/') + 1)..]);
        }
        (await (await user.Get($"/api/habits/{habit}")).ExpectJson()).GetProperty("routineId").GetGuid().Should().Be(routine);
        (await (await user.Get("/api/moods")).ExpectJson()).EnumerateArray().Single().GetProperty("id").GetGuid().Should().Be(mood);
    }

    [DockerFact]
    public async Task A_retried_create_answers_like_the_first_with_the_stored_record_and_stores_nothing_twice()
    {
        var user = await Host.SignedInAsync();
        var (habit, routine, mood) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());
        await (await user.Post("/api/habits", new { id = habit, name = "Water", frequency = "daily" })).Expect(HttpStatusCode.Created);
        await (await user.Post("/api/routines", new { id = routine, name = "Morning" })).Expect(HttpStatusCode.Created);
        await (await user.Post("/api/moods", new { id = mood, label = "Calm" })).Expect(HttpStatusCode.Created);

        var habitRetry = await user.Post("/api/habits", new { id = habit, name = "Tea", frequency = "daily" });
        var routineRetry = await user.Post("/api/routines", new { id = routine, name = "Evening" });
        var moodRetry = await user.Post("/api/moods", new { id = mood, label = "Proud" });

        habitRetry.Headers.Location!.ToString().Should().Be($"/api/habits/{habit}");
        (await habitRetry.ExpectJson(HttpStatusCode.Created)).GetProperty("name").GetString().Should().Be("Water");
        (await routineRetry.ExpectJson(HttpStatusCode.Created)).GetProperty("name").GetString().Should().Be("Morning");
        (await moodRetry.ExpectJson(HttpStatusCode.Created)).GetProperty("label").GetString().Should().Be("Calm");
        (await (await user.Get("/api/habits")).ExpectJson()).GetArrayLength().Should().Be(1);
        (await (await user.Get("/api/routines")).ExpectJson()).GetArrayLength().Should().Be(1);
        (await (await user.Get("/api/moods")).ExpectJson()).GetArrayLength().Should().Be(1);
    }

    [DockerFact]
    public async Task An_id_another_account_holds_gets_the_same_bare_conflict_and_leaves_both_accounts_unchanged()
    {
        var owner = await Host.SignedInAsync();
        var other = await Host.SignedInAsync();
        var (habit, routine, mood) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());
        await (await owner.Post("/api/habits", new { id = habit, name = "Owner's habit", frequency = "daily" })).Expect(HttpStatusCode.Created);
        await (await owner.Post("/api/routines", new { id = routine, name = "Owner's routine" })).Expect(HttpStatusCode.Created);
        await (await owner.Post("/api/moods", new { id = mood, label = "Owner's mood" })).Expect(HttpStatusCode.Created);

        var conflict = new JsonObject
        {
            ["type"] = "conflict", ["title"] = "Conflict", ["status"] = 409, ["detail"] = "This id can't be used. Make a new one.",
        }.ToJsonString();
        await (await other.Post("/api/habits", new { id = habit, name = "Mine", frequency = "daily" })).ExpectExactProblem(HttpStatusCode.Conflict, conflict);
        await (await other.Post("/api/routines", new { id = routine, name = "Mine" })).ExpectExactProblem(HttpStatusCode.Conflict, conflict);
        await (await other.Post("/api/moods", new { id = mood, label = "Mine" })).ExpectExactProblem(HttpStatusCode.Conflict, conflict);

        (await (await other.Get("/api/habits")).ExpectJson()).GetArrayLength().Should().Be(0);
        (await (await other.Get("/api/routines")).ExpectJson()).GetArrayLength().Should().Be(0);
        (await (await other.Get("/api/moods")).ExpectJson()).GetArrayLength().Should().Be(0);
        (await (await owner.Get($"/api/habits/{habit}")).ExpectJson()).GetProperty("name").GetString().Should().Be("Owner's habit");
    }

    [DockerFact]
    public async Task A_chosen_id_that_is_not_a_uuidv7_is_refused_before_anyone_owning_it_is_looked_up()
    {
        var owner = await Host.SignedInAsync();
        var other = await Host.SignedInAsync();
        var legacy = Ids.LegacyId(IdKind.Habit, 1);
        var owned = (await owner.CreateHabitAsync()).GetProperty("id").GetGuid();
        await Host.Db(db => db.Database.ExecuteSqlAsync($"""UPDATE "Habits" SET "Id" = {legacy} WHERE "Id" = {owned}"""));

        foreach (var id in new[] { Guid.NewGuid(), Guid.Empty, legacy })
        {
            await (await other.Post("/api/habits", new { id, name = "Water", frequency = "daily" }))
                .ExpectProblem(HttpStatusCode.UnprocessableEntity, "invalid_id");
            await (await other.Post("/api/routines", new { id, name = "Morning" })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "invalid_id");
            await (await other.Post("/api/moods", new { id, label = "Calm" })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "invalid_id");
        }

        (await (await other.Get("/api/habits")).ExpectJson()).GetArrayLength().Should().Be(0);
        (await (await other.Get("/api/routines")).ExpectJson()).GetArrayLength().Should().Be(0);
        (await (await other.Get("/api/moods")).ExpectJson()).GetArrayLength().Should().Be(0);
    }

    [DockerFact]
    public async Task Creates_racing_with_the_same_id_all_answer_with_the_one_habit_they_stored()
    {
        var user = await Host.SignedInAsync();
        var id = Guid.CreateVersion7();

        var responses = await Task.WhenAll(Enumerable.Range(0, 8)
            .Select(i => user.Post("/api/habits", new { id, name = $"Water {i}", frequency = "daily" })));

        var names = new List<string?>();
        foreach (var response in responses)
        {
            var habit = await response.ExpectJson(HttpStatusCode.Created);
            habit.GetProperty("id").GetGuid().Should().Be(id);
            names.Add(habit.GetProperty("name").GetString());
        }
        names.Distinct().Should().ContainSingle();
        (await Host.Db(db => db.Habits.CountAsync(h => h.Id == id))).Should().Be(1);
    }
}
