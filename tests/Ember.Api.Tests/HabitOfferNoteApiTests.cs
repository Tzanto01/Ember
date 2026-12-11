using System.Net;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

/// <summary>A habit's own note offer switch (contract "Per-habit note offer v1.40").</summary>
public class HabitOfferNoteApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static async Task<bool> OfferNoteAsync(HttpResponseMessage response, HttpStatusCode status = HttpStatusCode.OK)
        => (await response.ExpectJson(status)).GetProperty("offerNote").GetBoolean();

    [DockerFact]
    public async Task Create_turns_the_offer_on_unless_the_request_turns_it_off()
    {
        var user = await Host.SignedInAsync();

        (await OfferNoteAsync(await user.Post("/api/habits", new { name = "Walk", frequency = "daily" }), HttpStatusCode.Created)).Should().BeTrue();
        (await OfferNoteAsync(await user.Post("/api/habits", new { name = "Read", frequency = "daily", offerNote = (bool?)null }),
            HttpStatusCode.Created)).Should().BeTrue();
        var off = await (await user.Post("/api/habits", new { name = "Stretch", frequency = "daily", offerNote = false }))
            .ExpectJson(HttpStatusCode.Created);
        off.GetProperty("offerNote").GetBoolean().Should().BeFalse();
        await (await user.Post("/api/habits", new { name = "Run", frequency = "daily", offerNote = "no" })).Expect(HttpStatusCode.BadRequest);

        var listed = (await (await user.Get("/api/habits")).ExpectJson()).EnumerateArray()
            .ToDictionary(h => h.GetProperty("name").GetString()!, h => h.GetProperty("offerNote").GetBoolean());
        listed.Should().Equal(new Dictionary<string, bool> { ["Walk"] = true, ["Read"] = true, ["Stretch"] = false });
    }

    [DockerFact]
    public async Task Patch_sets_the_offer_without_consent_and_other_edits_keep_it()
    {
        var user = await Host.SignedInAsync();
        var userId = await user.IdAsync();
        var id = (await (await user.Post("/api/habits", new { name = "Walk", frequency = "daily" })).ExpectJson(HttpStatusCode.Created))
            .GetProperty("id").GetGuid();
        var url = $"/api/habits/{id}";
        await Host.Db(db => db.Users.Where(u => u.Id == userId).ExecuteUpdateAsync(s => s.SetProperty(u => u.HealthDataConsentAt, (DateTime?)null)));

        (await OfferNoteAsync(await user.Patch(url, new { offerNote = false }))).Should().BeFalse();
        (await OfferNoteAsync(await user.Patch(url, new { timerMinutes = 10 }))).Should().BeFalse();
        (await OfferNoteAsync(await user.Patch(url, new { offerNote = (bool?)null }))).Should().BeFalse();
        (await OfferNoteAsync(await user.Get(url))).Should().BeFalse();
        (await OfferNoteAsync(await user.Patch(url, new { offerNote = true }))).Should().BeTrue();
        (await OfferNoteAsync(await user.Get(url))).Should().BeTrue();
    }
}
