using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace Ember.Api.Tests;

/// <summary>A habit's "Started on" (let-go: "Letting go since") day (contract "Started on v1.45"). The host's today is Sunday 2026-11-01.</summary>
public class StartedOnApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static async Task<string> FieldError(HttpResponseMessage response, string field)
    {
        var problem = await response.ExpectProblem(HttpStatusCode.BadRequest, "validation");
        var errors = problem.GetProperty("errors").EnumerateObject().ToList();
        errors.Select(e => e.Name).Should().Equal(field);
        return errors[0].Value[0].GetString()!;
    }

    private static string StartDate(JsonElement habit) => habit.GetProperty("startDate").GetString()!;

    [DockerFact]
    public async Task A_habit_created_with_an_earlier_start_opens_every_day_from_it_and_no_start_means_today()
    {
        var user = await Host.SignedInAsync();

        var backdated = await (await user.Post("/api/habits", new { name = "Run", frequency = "daily", startDate = "2026-10-01" })).ExpectJson(HttpStatusCode.Created);
        var today = await (await user.Post("/api/habits", new { name = "Read", frequency = "daily", startDate = "2026-11-01" })).ExpectJson(HttpStatusCode.Created);
        var plain = await (await user.Post("/api/habits", new { name = "Stretch", frequency = "daily" })).ExpectJson(HttpStatusCode.Created);

        (StartDate(backdated), StartDate(today), StartDate(plain)).Should().Be(("2026-10-01", "2026-11-01", "2026-11-01"));
        var id = backdated.GetProperty("id").GetGuid();
        await (await user.Put($"/api/habits/{id}/days/2026-10-01", new { completed = true })).Expect(HttpStatusCode.OK);
        await (await user.Put($"/api/habits/{id}/days/2026-09-30", new { completed = true })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "before_habit_start");
        await (await user.Put($"/api/low-days/2026-10-02")).Expect(HttpStatusCode.NoContent);
        await (await user.Put($"/api/low-days/2026-09-30")).ExpectProblem(HttpStatusCode.UnprocessableEntity, "before_habit_start");
    }

    [DockerFact]
    public async Task A_let_go_habit_quit_three_months_ago_shows_about_ninety_days_free_right_away()
    {
        var user = await Host.SignedInAsync();

        var coffee = await (await user.Post("/api/habits", new { name = "Coffee", kind = "letGo", frequency = "daily", startDate = "2026-08-01" }))
            .ExpectJson(HttpStatusCode.Created);

        StartDate(coffee).Should().Be("2026-08-01");
        var stats = coffee.GetProperty("stats");
        (stats.GetProperty("daysFree").GetInt32(), stats.GetProperty("longestStretch").GetInt32()).Should().Be((93, 93));
        var id = coffee.GetProperty("id").GetGuid();
        await (await user.Post($"/api/habits/{id}/slips", new { date = "2026-08-01" })).Expect(HttpStatusCode.OK);
        await (await user.Post($"/api/habits/{id}/slips", new { date = "2026-07-31" })).Expect(HttpStatusCode.BadRequest);
    }

    [DockerFact]
    public async Task A_patch_moves_a_let_go_habits_start_earlier_and_refuses_moving_it_past_its_first_slip()
    {
        var user = await Host.SignedInAsync();
        var coffee = (await (await user.Post("/api/habits", new { name = "Coffee", kind = "letGo", frequency = "daily" })).ExpectJson(HttpStatusCode.Created))
            .GetProperty("id").GetGuid();

        var earlier = await (await user.Patch($"/api/habits/{coffee}", new { startDate = "2026-09-01" })).ExpectJson();
        await (await user.Post($"/api/habits/{coffee}/slips", new { date = "2026-09-10" })).Expect(HttpStatusCode.OK);

        StartDate(earlier).Should().Be("2026-09-01");
        (await FieldError(await user.Patch($"/api/habits/{coffee}", new { startDate = "2026-09-11" }), "startDate"))
            .Should().Be("Can't be after the first entry on 2026-09-10.");
        (await FieldError(await user.Patch($"/api/habits/{coffee}", new { startDate = "2026-11-02" }), "startDate")).Should().Be("Can't be after today.");
    }

    [DockerFact]
    public async Task A_start_that_is_not_a_date_lies_in_the_future_or_before_2020_is_a_validation_error()
    {
        var user = await Host.SignedInAsync();

        (await FieldError(await user.Post("/api/habits", new { name = "Run", frequency = "daily", startDate = "yesterday" }), "startDate"))
            .Should().Be("Must be a date as yyyy-MM-dd.");
        (await FieldError(await user.Post("/api/habits", new { name = "Run", frequency = "daily", startDate = "2026-11-02" }), "startDate"))
            .Should().Be("Can't be after today.");
        (await FieldError(await user.Post("/api/habits", new { name = "Run", frequency = "daily", startDate = "2019-12-31" }), "startDate"))
            .Should().Be("Can't be before 2020-01-01.");
        (await FieldError(await user.Post("/api/habits", new { name = "Coffee", kind = "letGo", frequency = "daily", startDate = "2026-11-02" }), "startDate"))
            .Should().Be("Can't be after today.");
        (await (await user.Get("/api/habits")).ExpectJson()).GetArrayLength().Should().Be(0);
    }

    [DockerFact]
    public async Task A_patch_moves_the_start_earlier_or_later_up_to_the_first_check_in_and_refuses_going_past_it()
    {
        var user = await Host.SignedInAsync();
        var id = (await (await user.Post("/api/habits", new { name = "Run", frequency = "daily", startDate = "2026-10-01" })).ExpectJson(HttpStatusCode.Created))
            .GetProperty("id").GetGuid();
        await (await user.Put($"/api/habits/{id}/days/2026-10-10", new { completed = true })).Expect(HttpStatusCode.OK);
        async Task<JsonElement> Patch(object body) => await (await user.Patch($"/api/habits/{id}", body)).ExpectJson();

        (await FieldError(await user.Patch($"/api/habits/{id}", new { startDate = "2026-10-11" }), "startDate"))
            .Should().Be("Can't be after the first entry on 2026-10-10.");
        StartDate(await Patch(new { startDate = "2026-10-10" })).Should().Be("2026-10-10");
        StartDate(await Patch(new { startDate = "2026-09-01" })).Should().Be("2026-09-01");
        StartDate(await Patch(new { name = "Run more" })).Should().Be("2026-09-01");
        (await FieldError(await user.Patch($"/api/habits/{id}", new { startDate = "2026-11-02" }), "startDate")).Should().Be("Can't be after today.");
        (await FieldError(await user.Patch($"/api/habits/{id}", new { startDate = "nope" }), "startDate")).Should().Be("Must be a date as yyyy-MM-dd.");
    }

    [DockerFact]
    public async Task A_refused_start_writes_nothing_else_of_the_patch()
    {
        var user = await Host.SignedInAsync();
        var run = (await (await user.Post("/api/habits", new { name = "Run", frequency = "daily", startDate = "2026-10-01" })).ExpectJson(HttpStatusCode.Created))
            .GetProperty("id").GetGuid();
        var coffee = (await (await user.Post("/api/habits", new { name = "Coffee", kind = "letGo", frequency = "daily", startDate = "2026-10-01" }))
            .ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetGuid();
        await (await user.Put($"/api/habits/{run}/days/2026-10-10", new { completed = true })).Expect(HttpStatusCode.OK);
        await (await user.Post($"/api/habits/{coffee}/slips", new { date = "2026-10-10" })).Expect(HttpStatusCode.OK);

        await FieldError(await user.Patch($"/api/habits/{run}", new { name = "Run fast", startDate = "2026-10-20" }), "startDate");
        await FieldError(await user.Patch($"/api/habits/{coffee}", new { name = "Less coffee", startDate = "2026-10-20" }), "startDate");

        var habits = await (await user.Get("/api/habits")).ExpectJson();
        habits.EnumerateArray().Select(h => h.GetProperty("name").GetString()).Should().BeEquivalentTo("Run", "Coffee");
    }
}
