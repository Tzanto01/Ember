using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests;

/// <summary>"My day ends at" (<c>dayEndHour</c>, API v1.51, api-v1.md "Day end"): every answer counts the hours after midnight as the day before.</summary>
public class DayEndApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private const string Sunday = "2026-11-01";
    private const string Monday = "2026-11-02";

    /// <summary>A bearer user in Berlin with a daily habit from three days earlier, signed in on Monday 2026-11-02 at 09:50 local time.</summary>
    private async Task<(ApiClient User, Guid Habit)> UserAt0950Async(int dayEndHour)
    {
        GoTo(9, 50);
        var user = await Host.BearerAsync();
        await (await user.Patch("/api/me", new { timezone = "Europe/Berlin", dayEndHour })).Expect(HttpStatusCode.OK);
        var habit = (await (await user.Post("/api/habits", new { name = "Meds", frequency = "daily", startDate = "2026-10-29", reminderTimes = new[] { "09:55" } }))
            .ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetGuid();
        return (user, habit);
    }

    private void GoTo(int hour, int minute = 0) => Host.Time.SetUtcNow(new DateTimeOffset(2026, 11, 2, hour - 1, minute, 0, TimeSpan.Zero));

    private static async Task<JsonElement> MeAsync(ApiClient user) => await (await user.Get("/api/me")).ExpectJson();

    private async Task<HttpResponseMessage> WidgetAsync(HttpMethod method, string path, string key, object? body = null)
    {
        var request = new HttpRequestMessage(method, path) { Content = body is null ? null : JsonContent.Create(body) };
        request.Headers.TryAddWithoutValidation("Authorization", $"Widget {key}");
        return await Host.NewClient().Http.SendAsync(request);
    }

    [DockerFact]
    public async Task The_new_day_starts_at_the_hour_on_every_surface_at_once()
    {
        var (user, habit) = await UserAt0950Async(dayEndHour: 10);
        var key = (await (await user.Post("/api/me/widget-key")).ExpectJson()).GetProperty("key").GetString()!;

        async Task ExpectTodayAsync(string today, string yesterday)
        {
            (await MeAsync(user)).GetProperty("localToday").GetString().Should().Be(today);
            var listed = (await (await user.Get("/api/habits")).ExpectJson()).EnumerateArray().Single();
            listed.GetProperty("today").GetProperty("date").GetString().Should().Be(today);
            listed.GetProperty("yesterday").GetProperty("date").GetString().Should().Be(yesterday);
            (await (await user.Get("/api/stats/days")).ExpectJson()).EnumerateArray().Last().GetProperty("date").GetString().Should().Be(today);
            foreach (var path in new[] { "/api/widget/today", "/api/widget/weekly" })
            {
                var answer = await (await WidgetAsync(HttpMethod.Get, path, key)).ExpectJson();
                answer.GetProperty("date").GetString().Should().Be(today, path);
                answer.GetProperty("dayEndHour").GetInt32().Should().Be(10, path);
            }
        }

        await ExpectTodayAsync(Sunday, "2026-10-31");
        await (await user.Put($"/api/habits/{habit}/days/{Monday}", new { completed = true })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "in_future");
        await (await WidgetAsync(HttpMethod.Post, "/api/widget/check-in", key, new { habitId = habit, date = Monday })).ExpectProblem(HttpStatusCode.BadRequest, "validation");
        await (await WidgetAsync(HttpMethod.Post, "/api/widget/check-in", key, new { habitId = habit, date = Sunday })).ExpectJson();
        await (await user.Put($"/api/day-notes/{Monday}", new { text = "Late" })).ExpectProblem(HttpStatusCode.UnprocessableEntity, "in_future");
        await (await user.Put($"/api/day-notes/{Sunday}", new { text = "Late" })).Expect(HttpStatusCode.OK);

        GoTo(9, 59);
        await ExpectTodayAsync(Sunday, "2026-10-31");
        GoTo(10);
        await ExpectTodayAsync(Monday, Sunday);
        (await (await user.Get("/api/habits")).ExpectJson()).EnumerateArray().Single()
            .GetProperty("yesterday").GetProperty("state").GetString().Should().Be("done", "the widget's check-in at 09:50 is Sunday's");
    }

    [DockerFact]
    public async Task Moving_the_day_end_reschedules_a_reminder_a_skip_had_moved_past_the_old_day()
    {
        var (user, habit) = await UserAt0950Async(dayEndHour: 10);
        Task<DateTime?> NextAsync() => Host.Db(db => db.Habits.Where(h => h.Id == habit).Select(h => h.NextReminderUtc).SingleAsync());
        await (await user.Put($"/api/habits/{habit}/days/{Sunday}", new { completed = false })).Expect(HttpStatusCode.OK);
        (await NextAsync()).Should().Be(new DateTime(2026, 11, 3, 8, 55, 0, DateTimeKind.Utc), "Monday 09:55 is still Sunday");

        await (await user.Patch("/api/me", new { dayEndHour = 0 })).Expect(HttpStatusCode.OK);

        (await NextAsync()).Should().Be(new DateTime(2026, 11, 2, 8, 55, 0, DateTimeKind.Utc), "Monday 09:55 is Monday again");
    }

    [DockerFact]
    public async Task The_setting_starts_at_midnight_keeps_its_value_without_the_key_and_takes_whole_hours_up_to_noon()
    {
        var user = await Host.SignedInAsync();
        (await MeAsync(user)).GetProperty("dayEndHour").GetInt32().Should().Be(0);

        foreach (var hour in new[] { 12, 10 })
            (await (await user.Patch("/api/me", new { dayEndHour = hour })).ExpectJson()).GetProperty("dayEndHour").GetInt32().Should().Be(hour);
        foreach (var hour in new object[] { -1, 13, 9.5, "late" })
            (await (await user.Patch("/api/me", new { dayEndHour = hour })).ExpectProblem(HttpStatusCode.BadRequest, "validation"))
                .GetProperty("errors").Has("dayEndHour").Should().BeTrue($"{hour} is refused");
        await (await user.Patch("/api/me", new { theme = "tidepool", dayEndHour = (int?)null })).Expect(HttpStatusCode.OK);

        (await MeAsync(user)).GetProperty("dayEndHour").GetInt32().Should().Be(10);
    }

    [DockerFact]
    public async Task Asking_for_warmth_lasts_until_the_askers_day_ends_and_friends_never_see_the_hour()
    {
        async Task<ApiClient> PersonAsync(string name, int dayEndHour)
        {
            var client = await Host.SignedInAsync();
            await (await client.Patch("/api/me", new { timezone = "Europe/Berlin", dayEndHour })).Expect(HttpStatusCode.OK);
            await (await client.Put("/api/fireside", new { enabled = true, name, consentVersion = FiresideService.CurrentConsentVersion })).ExpectJson();
            return client;
        }
        var nightOwl = await PersonAsync("Owl", 10);
        var friend = await PersonAsync("Lark", 0);
        var code = (await (await nightOwl.Post("/api/fireside/code")).ExpectJson()).GetProperty("code").GetString();
        await (await friend.Post("/api/fireside/join", new { code })).ExpectJson();
        var link = (await (await nightOwl.Get("/api/fireside")).ExpectJson()).GetProperty("friends")[0].GetProperty("id").GetInt32();
        await (await nightOwl.Patch($"/api/fireside/friends/{link}", new { shareFlame = true })).ExpectJson();
        GoTo(8);
        var habit = (await (await nightOwl.Post("/api/habits", new { name = "Meds", frequency = "daily" })).ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetGuid();
        await (await nightOwl.Put($"/api/habits/{habit}/days/{Sunday}", new { completed = true })).Expect(HttpStatusCode.OK);

        var until = (await (await nightOwl.Put("/api/fireside/ask")).ExpectJson()).GetProperty("askingUntil").GetDateTimeOffset();
        var seen = (await (await friend.Get("/api/fireside")).ExpectJson()).GetProperty("friends")[0];

        until.Should().Be(new DateTimeOffset(2026, 11, 2, 10, 0, 0, TimeSpan.FromHours(1)));
        seen.GetProperty("asking").GetBoolean().Should().BeTrue();
        seen.GetProperty("checkedInToday").GetBoolean().Should().BeTrue("the friend's own day is still Sunday");
        seen.GetRawText().Should().NotContainEquivalentOf("dayEnd");
    }
}
