using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.RateLimiting;
using Ember.Api.Hosting;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Api.Tests;

/// <summary><c>POST /api/me/import</c> (contract "Data document v3 v1.35"); the rules of applying a document are in <c>DataApplyTests</c>.</summary>
public class ImportApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static Task<HttpResponseMessage> Import(ApiClient user, string document) => user.Post("/api/me/import", JsonElement.Parse(document));

    private static async Task<string> ExportAsync(ApiClient user) => await (await user.Get("/api/me/export?format=json")).Expect(HttpStatusCode.OK);

    private Task<int> HabitCountAsync(Guid userId) => Host.Db(db => db.Habits.CountAsync(h => h.UserId == userId));

    private static string WithoutAccount(string document)
    {
        var root = JsonNode.Parse(document)!.AsObject();
        root.Remove("account");
        return root.ToJsonString();
    }

    /// <summary>
    /// A user with every setting changed, two habits with logs (one skipped day), a timer, a picture and a pause, a routine, an archived
    /// mood, a day note and a low day.
    /// </summary>
    private async Task<ApiClient> FilledUserAsync()
    {
        var user = await Host.SignedInAsync();
        var userId = await user.IdAsync();
        var today = Host.Today;
        await (await user.Patch("/api/me", new
        {
            graceDaysPerWeek = 2, theme = "tidepool", secondReminderMinutes = 30, showStreaks = true, language = "de", calmMode = true,
            offerHabitNote = true, suggestPictures = false, units = "imperial", discordWeeklySummary = false, dayEndHour = 10
        })).Expect(HttpStatusCode.OK);
        Guid Id(JsonElement e) => e.GetProperty("id").GetGuid();
        var water = Id(await (await user.Post("/api/habits", new
        {
            name = "Water", frequency = "daily", timesPerDay = 3, timerMinutes = 25, reminderTimes = new[] { "20:00", "09:00" },
            picture = "bottle", portionAmount = 500, portionUnit = "ml", pictureOfferAnswered = true
        })).ExpectJson(HttpStatusCode.Created));
        var read = Id(await (await user.Post("/api/habits", new { name = "Read", frequency = "weekly", weeklyTarget = 2 }))
            .ExpectJson(HttpStatusCode.Created));
        await Host.Db(db => db.Habits.Where(h => h.UserId == userId)
            .ExecuteUpdateAsync(s => s.SetProperty(h => h.CreatedAt, h => h.CreatedAt.AddDays(-10))));
        await (await user.Put($"/api/habits/{water}/days/{today.AddDays(-3).Iso()}", new { count = 2 })).Expect(HttpStatusCode.OK);
        await (await user.Put($"/api/habits/{water}/days/{today.AddDays(-2).Iso()}", new { completed = false })).Expect(HttpStatusCode.OK);
        await (await user.Put($"/api/habits/{read}/days/{today.AddDays(-1).Iso()}", new { completed = true })).Expect(HttpStatusCode.OK);
        await (await user.Post($"/api/habits/{read}/pause", new { until = today.AddDays(3).Iso() })).Expect(HttpStatusCode.OK);
        await (await user.Put($"/api/low-days/{today.AddDays(-6).Iso()}")).Expect(HttpStatusCode.NoContent);
        await (await user.Post("/api/routines", new { name = "Morning", reminderTime = "07:30", habitIds = new[] { read, water } }))
            .Expect(HttpStatusCode.Created);
        var proud = Id(await (await user.Post("/api/moods", new { label = "Proud", emoji = "🦁" })).ExpectJson(HttpStatusCode.Created));
        await (await user.Put($"/api/day-notes/{today.AddDays(-2).Iso()}", new { text = "Long day", mood = $"custom:{proud}" }))
            .Expect(HttpStatusCode.OK);
        await (await user.Patch($"/api/moods/{proud}", new { archived = true })).Expect(HttpStatusCode.OK);
        return user;
    }

    [DockerFact]
    public async Task An_export_imported_into_a_fresh_account_after_the_old_one_is_deleted_exports_the_same_records()
    {
        var source = await FilledUserAsync();
        var exported = await ExportAsync(source);
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);

        var target = await Host.SignedInAsync();
        await (await Import(target, exported)).Expect(HttpStatusCode.NoContent);

        WithoutAccount(await ExportAsync(target)).Should().Be(WithoutAccount(exported));
        JsonNode.Parse(exported)!["logs"]!.AsArray().Should().HaveCount(3);
    }

    [DockerFact]
    public async Task A_retried_import_answers_204_again_and_stores_one_copy()
    {
        var source = await FilledUserAsync();
        var exported = await ExportAsync(source);
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);
        var target = await Host.SignedInAsync();

        await (await Import(target, exported)).Expect(HttpStatusCode.NoContent);
        await (await Import(target, exported)).Expect(HttpStatusCode.NoContent);

        (await HabitCountAsync(await target.IdAsync())).Should().Be(2);
    }

    [DockerFact]
    public async Task A_v2_file_is_a_426_update_required_and_writes_nothing()
    {
        var user = await Host.SignedInAsync();
        var v2 = """
            {"format_version":2,"settings":{"grace_days_per_week":1},"habits":[{"id":1,"name":"Water","frequency":"daily"}],"logs":[]}
            """;

        await (await Import(user, v2)).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");

        (await HabitCountAsync(await user.IdAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task A_file_whose_ids_belong_to_another_account_is_a_generic_409_and_writes_nothing()
    {
        var owner = await FilledUserAsync();
        var exported = await ExportAsync(owner);
        var other = await Host.SignedInAsync();

        var problem = await (await Import(other, exported)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        problem.GetProperty("detail").GetString().Should().Be("This file can't be imported into this account.");
        (await HabitCountAsync(await other.IdAsync())).Should().Be(0);
        (await HabitCountAsync(await owner.IdAsync())).Should().Be(2);
    }

    [DockerFact]
    public async Task A_broken_rule_is_a_400_at_its_document_path_and_writes_nothing()
    {
        var source = await FilledUserAsync();
        var document = JsonNode.Parse(await ExportAsync(source))!;
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);
        document["habits"]![1]!["name"] = "   ";
        var target = await Host.SignedInAsync();

        var errors = (await (await Import(target, document.ToJsonString())).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
            .GetProperty("errors");

        errors.EnumerateObject().Select(e => e.Name).Should().Contain("habits[1].name").And.NotContain("habits[0].name");
        (await HabitCountAsync(await target.IdAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task A_habit_created_or_a_day_before_2020_is_a_400_at_its_path_and_writes_nothing()
    {
        var source = await FilledUserAsync();
        var document = JsonNode.Parse(await ExportAsync(source))!;
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);
        document["habits"]![0]!["createdAt"] = "2019-12-30T00:00:00Z";
        document["dayMarks"]![0]!["date"] = "2019-12-31";
        var target = await Host.SignedInAsync();

        var errors = (await (await Import(target, document.ToJsonString())).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
            .GetProperty("errors");

        errors.EnumerateObject().Select(e => (e.Name, e.Value[0].GetString())).Should().BeEquivalentTo(
            [("habits[0].createdAt", "Can't be before 2020-01-01."), ("dayMarks[0].date", "Can't be before 2020-01-01.")]);
        (await HabitCountAsync(await target.IdAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task An_import_while_another_one_of_the_account_runs_is_a_429_and_writes_nothing()
    {
        var source = await FilledUserAsync();
        var exported = await ExportAsync(source);
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);
        var target = await Host.SignedInAsync();
        var running = Host.Services.GetRequiredService<PartitionedRateLimiter<string>>().AttemptAcquire(RateLimits.ImportKey(await target.IdAsync()));
        running.IsAcquired.Should().BeTrue();

        var concurrent = await Import(target, exported);

        await concurrent.ExpectProblem((HttpStatusCode)429, "rate_limited");
        concurrent.Headers.RetryAfter!.Delta.Should().Be(TimeSpan.FromMinutes(1));
        (await HabitCountAsync(await target.IdAsync())).Should().Be(0);
        running.Dispose();
        await (await Import(target, exported)).Expect(HttpStatusCode.NoContent);
    }

    [DockerTheory]
    [InlineData("13", "settings.dayEndHour")]
    [InlineData("-1", "settings.dayEndHour")]
    [InlineData("4.5", "settings.dayEndHour")]
    public async Task A_day_end_outside_whole_hours_up_to_noon_is_a_400_at_its_path(string hour, string path)
    {
        var user = await Host.SignedInAsync();
        var document = JsonNode.Parse(await ExportAsync(user))!;
        document["settings"]!.AsObject().ContainsKey("dayEndHour").Should().BeFalse("an account without a day end exports as before v1.51");
        document["settings"]!["dayEndHour"] = JsonNode.Parse(hour);

        var errors = (await (await Import(user, document.ToJsonString())).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
            .GetProperty("errors");

        errors.EnumerateObject().Select(e => e.Name).Should().Equal(path);
    }

    [DockerFact]
    public async Task An_unreadable_v3_file_is_a_400_at_the_first_wrong_member()
    {
        var user = await Host.SignedInAsync();
        var document = JsonNode.Parse(await ExportAsync(user))!;
        document["habits"] = 1;

        var errors = (await (await Import(user, document.ToJsonString())).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
            .GetProperty("errors");

        errors.EnumerateObject().Select(e => e.Name).Should().Equal("habits");
    }

    [DockerFact]
    public async Task An_account_holding_a_record_the_file_does_not_is_a_409_and_keeps_its_data()
    {
        var user = await Host.SignedInAsync();
        var empty = await ExportAsync(user);
        await user.CreateHabitAsync("Existing");

        await (await Import(user, empty)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        (await (await user.Get("/api/habits")).ExpectJson()).EnumerateArray().Select(h => h.GetProperty("name").GetString())
            .Should().Equal("Existing");
    }

    [DockerFact]
    public async Task Import_needs_consent()
    {
        var source = await FilledUserAsync();
        var exported = await ExportAsync(source);
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);
        var user = await Host.SignedInAsync(consent: false);

        await (await Import(user, exported)).ExpectProblem(HttpStatusCode.Forbidden, "consent_required");

        (await HabitCountAsync(await user.IdAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task Import_bodies_may_be_up_to_5_mib_while_other_endpoints_keep_64_kib()
    {
        Host.UseKestrel(0);
        var user = await KestrelUserAsync();
        static StringContent Padded(int bytes)
            => new(JsonSerializer.Serialize(new { formatVersion = 3, padding = new string('x', bytes) }), Encoding.UTF8, "application/json");

        (await user.PostAsync("/api/me/import", Padded(70 * 1024))).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await user.PutAsJsonAsync("/api/day-notes/2026-10-25", new { text = "x", padding = new string('x', 70 * 1024) }))
            .StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);

        var huge = new HttpRequestMessage(HttpMethod.Post, "/api/me/import") { Content = Padded(5 * 1024 * 1024) };
        huge.Headers.ExpectContinue = true;
        (await user.SendAsync(huge)).StatusCode.Should().Be(HttpStatusCode.RequestEntityTooLarge);
    }

    /// <summary>A confirmed, consented user signed in with a bearer token on a client of the Kestrel server (the test server has no body size limit).</summary>
    private async Task<HttpClient> KestrelUserAsync()
    {
        var http = Host.CreateClient();
        var email = ApiHost.NewEmail();
        await (await http.PostAsJsonAsync("/api/auth/register", new Credentials(email, ApiClient.Passphrase))).Expect(HttpStatusCode.OK);
        var link = await Host.OldConfirmLinkAsync((await Host.Mail.WaitForAsync(email, 1)).Single());
        await (await http.PostAsJsonAsync("/api/auth/confirmEmail",
            new ConfirmRequest(link.UserId, link.Code, ApiClient.Passphrase))).Expect(HttpStatusCode.OK);
        var tokens = await (await http.PostAsJsonAsync("/api/auth/login", new Credentials(email, ApiClient.Passphrase))).ExpectJson();
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.GetProperty("accessToken").GetString());
        await (await http.PostAsJsonAsync("/api/me/consent", new { policyVersion = Ember.Core.Services.ConsentService.CurrentConsentPolicyVersion, ageConfirmed = true })).Expect(HttpStatusCode.NoContent);
        return http;
    }
}
