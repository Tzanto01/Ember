using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace Ember.Api.Tests;

/// <summary>A habit's <c>yesterday</c>, the open day before today (API v1.50, api-v1.md "Yesterday on Today").</summary>
public class YesterdayApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    [DockerFact]
    public async Task A_check_in_for_yesterday_shows_on_yesterday_and_leaves_today_open()
    {
        var user = await Host.SignedInAsync();
        var yesterday = Host.Today.AddDays(-1).Iso();
        var habit = await (await user.Post("/api/habits", new { name = "Meds", frequency = "daily", timesPerDay = 2, startDate = yesterday }))
            .ExpectJson(HttpStatusCode.Created);
        var url = $"/api/habits/{habit.GetProperty("id").GetGuid()}/days/{yesterday}";

        habit.GetProperty("yesterday").GetProperty("date").GetString().Should().Be(yesterday);
        State(habit, "yesterday").Should().Be("pending");

        State(await (await user.Put(url, new { count = 1 })).ExpectJson(), "yesterday").Should().Be("partial");
        await (await user.Put(url, new { count = 2 })).ExpectJson();

        var listed = (await (await user.Get("/api/habits")).ExpectJson()).EnumerateArray().Single();
        State(listed, "yesterday").Should().Be("done");
        listed.GetProperty("yesterday").GetProperty("count").GetInt32().Should().Be(2);
        State(listed, "today").Should().Be("pending");
        listed.GetProperty("today").GetProperty("count").GetInt32().Should().Be(0);
    }

    [DockerFact]
    public async Task Yesterday_is_before_the_start_of_a_new_habit_and_missing_on_a_let_go_habit()
    {
        var user = await Host.SignedInAsync();

        var started = await user.CreateHabitAsync();
        var letGo = await (await user.Post("/api/habits", new { name = "Smoking", frequency = "daily", kind = "letGo" }))
            .ExpectJson(HttpStatusCode.Created);

        State(started, "yesterday").Should().Be("beforestart");
        letGo.GetProperty("yesterday").ValueKind.Should().Be(JsonValueKind.Null);
    }

    private static string? State(JsonElement habit, string day) => habit.GetProperty(day).GetProperty("state").GetString();
}
