using System.Net;
using System.Text.Json;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

public class WeeklyCheerApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private const string Weekly = "/api/widget/weekly";

    private static async Task<Guid> HabitAsync(ApiClient user, string name)
        => (await (await user.Post("/api/habits", new { name, frequency = "daily" })).ExpectJson(HttpStatusCode.Created))
            .GetProperty("id").GetGuid();

    private static async Task<string> IssueAsync(ApiClient bearer)
        => (await (await bearer.Post("/api/me/widget-key")).ExpectJson()).GetProperty("key").GetString()!;

    private Task<HttpResponseMessage> Get(string? authorization)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, Weekly);
        if (authorization is not null) request.Headers.TryAddWithoutValidation("Authorization", authorization);
        return Host.NewClient().Http.SendAsync(request);
    }

    private Task Backdate(Guid habitId, int days) => Host.Db(db => db.Habits.Where(h => h.Id == habitId)
        .ExecuteUpdateAsync(s => s.SetProperty(h => h.CreatedAt, h => h.CreatedAt.AddDays(-days))));

    [DockerFact]
    public async Task Me_sends_the_discord_weekly_summary_by_default_and_a_patch_turns_it_off_until_turned_back_on()
    {
        var user = await Host.SignedInAsync();
        static bool On(JsonElement me) => me.GetProperty("discordWeeklySummary").GetBoolean();

        On(await (await user.Get("/api/me")).ExpectJson()).Should().BeTrue();
        On(await (await user.Patch("/api/me", new { discordWeeklySummary = false })).ExpectJson()).Should().BeFalse();
        On(await (await user.Patch("/api/me", new { theme = "tidepool" })).ExpectJson()).Should().BeFalse();
        On(await (await user.Get("/api/me")).ExpectJson()).Should().BeFalse();
        On(await (await user.Patch("/api/me", new { discordWeeklySummary = true })).ExpectJson()).Should().BeTrue();
    }

    [DockerFact]
    public async Task A_key_gets_the_cards_numbers_and_lines_for_its_local_day_without_habit_names()
    {
        var bearer = await Host.BearerAsync();
        var walk = await HabitAsync(bearer, "Walk");
        await Backdate(walk, 10);
        var yesterday = Host.Today.AddDays(-1).Iso();
        await (await bearer.Put($"/api/habits/{walk}/days/{yesterday}", new { completed = true })).Expect(HttpStatusCode.OK);
        var stats = await (await bearer.Get("/api/stats/weekly")).ExpectJson();
        var key = await IssueAsync(bearer);

        var response = await Get($"Widget {key}");
        var cheer = await response.ExpectJson();

        cheer.EnumerateObject().Select(p => p.Name).Should()
            .BeEquivalentTo("date", "timeZone", "show", "totalDone", "totalPossible", "headline", "footer", "dayEndHour");
        cheer.GetProperty("date").GetString().Should().Be(Host.Today.Iso());
        cheer.GetProperty("timeZone").GetString().Should().Be((await (await bearer.Get("/api/me")).ExpectJson()).GetProperty("timezone").GetString());
        cheer.GetProperty("show").GetBoolean().Should().BeTrue();
        (cheer.GetProperty("totalDone").GetInt32(), cheer.GetProperty("totalPossible").GetInt32()).Should().Be((1, 7));
        foreach (var field in new[] { "totalDone", "totalPossible", "headline", "footer" })
            cheer.GetProperty(field).ToString().Should().Be(stats.GetProperty(field).ToString());
        (await response.Content.ReadAsStringAsync()).Should().NotContain("Walk");
    }

    [DockerFact]
    public async Task Habits_younger_than_a_week_show_nothing_and_a_missing_or_bearer_key_is_refused()
    {
        var bearer = await Host.BearerAsync();
        var young = await HabitAsync(bearer, "Read");
        await Backdate(young, 3);
        var key = await IssueAsync(bearer);

        var cheer = await (await Get($"Widget {key}")).ExpectJson();

        cheer.GetProperty("show").GetBoolean().Should().BeFalse();
        cheer.GetProperty("totalPossible").GetInt32().Should().BeGreaterThan(0);
        await (await Get(null)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
        await (await Get($"Bearer {key}")).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
    }
}
