using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace Ember.Api.Tests;

/// <summary>The slots a day's check-ins ticked (API v1.42, api-v1.md "Pill box slots").</summary>
public class PillSlotTicksApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private async Task<(ApiClient User, string Url)> PillBoxAsync(int slots = 3)
    {
        var user = await Host.SignedInAsync();
        var habit = await (await user.Post("/api/habits", new { name = "Vitamins", frequency = "daily", picture = "pills", timesPerDay = slots }))
            .ExpectJson(HttpStatusCode.Created);
        return (user, $"/api/habits/{habit.GetProperty("id").GetGuid()}/days/{Host.Today.Iso()}");
    }

    private static int[] Slots(JsonElement habit) => habit.GetProperty("today").GetProperty("slots").EnumerateArray().Select(s => s.GetInt32()).ToArray();

    [DockerFact]
    public async Task Evening_alone_ticks_only_evening_and_a_count_change_fills_or_empties_by_the_rule_the_bot_uses()
    {
        var (user, url) = await PillBoxAsync();

        var evening = await (await user.Put(url, new { slots = new[] { 2 } })).ExpectJson();
        Slots(evening).Should().Equal(2);
        evening.GetProperty("today").GetProperty("count").GetInt32().Should().Be(1);
        evening.GetProperty("today").GetProperty("state").GetString().Should().Be("partial");

        Slots(await (await user.Put(url, new { count = 2 })).ExpectJson()).Should().Equal([0, 2], "a count-only change fills the lowest open slot");
        Slots(await (await user.Put(url, new { count = 1 })).ExpectJson()).Should().Equal([0], "and takes back the highest ticked one");
        Slots(await (await user.Put(url, new { slots = Array.Empty<int>() })).ExpectJson()).Should().BeEmpty();
        Slots(await (await user.Put(url, new { completed = true })).ExpectJson()).Should().Equal(0, 1, 2);
    }

    [DockerFact]
    public async Task Slots_must_be_distinct_inside_the_habits_slots_and_alone()
    {
        var (user, url) = await PillBoxAsync(2);

        await (await user.Put(url, new { slots = new[] { 2 } })).ExpectErrors("""{"slots":["Must be different slots from 0 to 1."]}""");
        await (await user.Put(url, new { slots = new[] { 0, 0 } })).ExpectErrors("""{"slots":["Must be different slots from 0 to 1."]}""");
        await (await user.Put(url, new { slots = new[] { -1 } })).ExpectErrors("""{"slots":["Must be different slots from 0 to 1."]}""");
        await (await user.Put(url, new { slots = new[] { 0 }, count = 1 })).ExpectErrors("""{"slots":["Can't be combined with completed or count."]}""");
        await (await user.Put(url, new { })).ExpectErrors("""{"completed":["Send completed, count or slots."]}""");
    }

    [DockerFact]
    public async Task The_export_lists_the_slots_a_day_ticked()
    {
        var (user, url) = await PillBoxAsync();
        await (await user.Put(url, new { slots = new[] { 1 } })).ExpectJson();

        var export = await (await user.Get("/api/me/export?format=json")).ExpectJson();

        var log = export.GetProperty("logs").EnumerateArray().Single();
        log.GetProperty("count").GetInt32().Should().Be(1);
        log.GetProperty("slots").EnumerateArray().Select(s => s.GetInt32()).Should().Equal([1]);
    }
}
