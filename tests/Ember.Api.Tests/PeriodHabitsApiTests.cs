using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace Ember.Api.Tests;

/// <summary>Every-few-weeks and monthly habits with a reminder day (contract "Longer intervals v1.44"). The host's today is Sunday 2026-11-01.</summary>
public class PeriodHabitsApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static async Task ExpectFieldError(HttpResponseMessage response, string field)
    {
        var problem = await response.ExpectProblem(HttpStatusCode.BadRequest, "validation");
        problem.GetProperty("errors").EnumerateObject().Select(e => e.Name).Should().Equal(field);
    }

    private static (int? PeriodWeeks, int? ReminderDay, int? WeeklyTarget) Schedule(JsonElement habit)
    {
        int? Number(string name) => habit.GetProperty(name).ValueKind == JsonValueKind.Null ? null : habit.GetProperty(name).GetInt32();
        return (Number("periodWeeks"), Number("reminderDay"), Number("weeklyTarget"));
    }

    private static string? Period(JsonElement habit)
        => habit.GetProperty("stats").GetProperty("period") is { ValueKind: JsonValueKind.Object } p
            ? $"{p.GetProperty("from").GetString()}..{p.GetProperty("to").GetString()} {p.GetProperty("done").GetInt32()}/{p.GetProperty("target").GetInt32()}"
            : null;

    [DockerFact]
    public async Task Monthly_and_every_few_weeks_habits_read_back_their_schedule_and_the_period_holding_today()
    {
        var user = await Host.SignedInAsync();

        var monthly = await (await user.Post("/api/habits", new { name = "Haircut", frequency = "monthly", reminderDay = 31 }))
            .ExpectJson(HttpStatusCode.Created);
        var sheets = await (await user.Post("/api/habits", new { name = "Sheets", frequency = "weekly", periodWeeks = 2, reminderDay = 3 }))
            .ExpectJson(HttpStatusCode.Created);
        var daily = await (await user.Post("/api/habits", new { name = "Water", frequency = "daily" })).ExpectJson(HttpStatusCode.Created);

        (monthly.GetProperty("frequency").GetString(), Schedule(monthly), Period(monthly))
            .Should().Be(("monthly", ((int?)null, (int?)31, (int?)null), "2026-11-01..2026-11-30 0/1"));
        (Schedule(sheets), Period(sheets)).Should().Be(((2, 3, (int?)null), "2026-10-26..2026-11-08 0/1"));
        foreach (var periodic in new[] { monthly, sheets })
            (periodic.GetProperty("stats").GetProperty("streak").ValueKind, periodic.GetProperty("stats").GetProperty("week").ValueKind)
                .Should().Be((JsonValueKind.Null, JsonValueKind.Null));
        (Schedule(daily), Period(daily)).Should().Be((((int?)null, (int?)null, (int?)null), (string?)null));

        await ExpectFieldError(await user.Post("/api/habits", new { name = "Towels", frequency = "weekly", periodWeeks = 2, weeklyTarget = 3 }), "weeklyTarget");
        await ExpectFieldError(await user.Post("/api/habits", new { name = "Towels", frequency = "monthly", timesPerDay = 2 }), "timesPerDay");
    }

    [DockerFact]
    public async Task A_patch_with_only_period_fields_changes_the_schedule_and_an_older_clients_patch_keeps_it()
    {
        var user = await Host.SignedInAsync();
        var id = (await (await user.Post("/api/habits", new { name = "Gym", frequency = "weekly", weeklyTarget = 3 })).ExpectJson(HttpStatusCode.Created))
            .GetProperty("id").GetGuid();
        async Task<JsonElement> Patch(object body) => await (await user.Patch($"/api/habits/{id}", body)).ExpectJson();

        Schedule(await Patch(new { periodWeeks = 2 })).Should().Be((2, (int?)null, (int?)null));
        Schedule(await Patch(new { reminderDay = 5 })).Should().Be((2, 5, (int?)null));
        Schedule(await Patch(new { name = "Gym class" })).Should().Be((2, 5, (int?)null));
        Schedule(await Patch(new { timesPerDay = 1 })).Should().Be((2, 5, (int?)null));
        Schedule(await Patch(new { periodWeeks = 1 })).Should().Be((1, 5, 3));
        Schedule(await Patch(new { clearReminderDay = true })).Should().Be((1, (int?)null, 3));
        Schedule(await Patch(new { periodWeeks = 3, reminderDay = 7 })).Should().Be((3, 7, (int?)null));

        var monthly = await Patch(new { frequency = "monthly" });
        (Schedule(monthly), Period(monthly)).Should().Be((((int?)null, (int?)null, (int?)null), "2026-11-01..2026-11-30 0/1"));
        await ExpectFieldError(await user.Patch($"/api/habits/{id}", new { reminderDay = 32 }), "reminderDay");
        await ExpectFieldError(await user.Patch($"/api/habits/{id}", new { periodWeeks = 2 }), "periodWeeks");
        Schedule(await Patch(new { reminderDay = 31, reminderTime = "09:00" })).Should().Be(((int?)null, 31, (int?)null));
        Schedule(await Patch(new { clearReminder = true })).Should().Be(((int?)null, (int?)null, (int?)null));

        Schedule(await Patch(new { frequency = "weekly" })).Should().Be((1, (int?)null, 3));
    }

    [DockerFact]
    public async Task The_widget_leaves_out_a_monthly_habit_done_earlier_in_the_month_and_lists_one_that_is_not()
    {
        var bearer = await Host.BearerAsync();
        Guid Id(JsonElement habit) => habit.GetProperty("id").GetGuid();
        var plants = Id(await (await bearer.Post("/api/habits", new { name = "Plants", frequency = "monthly" })).ExpectJson(HttpStatusCode.Created));
        await (await bearer.Post("/api/habits", new { name = "Haircut", frequency = "monthly" })).ExpectJson(HttpStatusCode.Created);
        await (await bearer.Put($"/api/habits/{plants}/days/{Host.Today.Iso()}", new { completed = true })).Expect(HttpStatusCode.OK);
        var key = (await (await bearer.Post("/api/me/widget-key")).ExpectJson()).GetProperty("key").GetString();

        Host.Time.Advance(TimeSpan.FromDays(11));
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/widget/today");
        request.Headers.TryAddWithoutValidation("Authorization", $"Widget {key}");
        var day = await (await Host.NewClient().Http.SendAsync(request)).ExpectJson();

        day.GetProperty("habits").EnumerateArray().Select(h => h.GetProperty("name").GetString()).Should().Equal("Haircut");
    }
}
