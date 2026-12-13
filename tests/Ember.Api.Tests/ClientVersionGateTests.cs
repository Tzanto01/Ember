using System.Net;
using Ember.Api.Hosting;
using FluentAssertions;
using Microsoft.Extensions.Options;

namespace Ember.Api.Tests;

public class ClientVersionGateTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    protected override Dictionary<string, string?>? Settings => new()
    {
        ["Ember:Android:MinVersion"] = " 0.11.0 ",
        ["Ember:Web:MinVersion"] = "0.10.0-beta.6",
    };

    private Task<HttpResponseMessage> Send(string url, string? client, string? origin = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (client is not null) request.Headers.Add("X-Ember-Client", client);
        if (origin is not null) request.Headers.Add("Origin", origin);
        return Host.NewClient().Http.SendAsync(request);
    }

    [DockerFact]
    public async Task An_android_app_below_the_minimum_is_told_to_update_on_data_routes_in_a_body_the_app_can_read()
    {
        foreach (var url in new[] { "/api/habits", "/api/me/today-order", "/api/no-such-route" })
        {
            var response = await Send(url, "android/0.10.0-beta.5", "https://localhost");

            await response.ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
            response.Headers.GetValues("Access-Control-Allow-Origin").Should().Equal("https://localhost");
            response.Headers.CacheControl!.NoStore.Should().BeTrue();
        }
    }

    [DockerFact]
    public async Task An_old_android_app_still_reaches_sign_in_and_its_account_so_it_can_offer_the_in_app_update()
    {
        await (await Send("/api/me", "android/0.10.0-beta.5")).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
        (await Send("/api/auth/antiforgery", "android/0.10.0-beta.5")).StatusCode.Should().NotBe(HttpStatusCode.UpgradeRequired);

        (await SendOld(HttpMethod.Post, "/api/me/consent")).StatusCode.Should().NotBe(HttpStatusCode.UpgradeRequired);
        await (await SendOld(HttpMethod.Post, "/api/me/consent/decline")).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
        await (await SendOld(HttpMethod.Patch, "/api/me")).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
    }

    private Task<HttpResponseMessage> SendOld(HttpMethod method, string url)
    {
        var request = new HttpRequestMessage(method, url) { Content = new StringContent("{}") };
        request.Headers.Add("X-Ember-Client", "android/0.10.0-beta.5");
        return Host.NewClient().Http.SendAsync(request);
    }

    [DockerFact]
    public async Task A_web_build_below_its_own_minimum_is_told_to_update_while_an_android_app_is_held_to_the_android_minimum()
    {
        await (await Send("/api/habits", "web/0.10.0-beta.5")).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
        await (await Send("/api/me", "web/0.10.0-beta.5")).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
        await (await Send("/api/habits", "android/0.10.0-beta.6")).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
        await (await Send("/api/me", "web/0.10.0-beta.6")).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
    }

    [DockerFact]
    public async Task Clients_at_or_above_their_minimum_discord_and_a_request_without_a_version_pass()
    {
        foreach (var client in new[] { "android/0.11.0", "android/0.11", "android/0.11.0+42", "android/1.0.0-beta.1", "web/0.10.0", "web/0.10.0-beta.10", "discord/0.0.1", "android/not-a-version", "web/not-a-version", null })
            await (await Send("/api/me", client)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
    }

    [DockerFact]
    public async Task Health_stays_open_to_an_old_android_app()
        => (await Send("/health", "android/0.1.0")).StatusCode.Should().Be(HttpStatusCode.OK);
}

public class ClientVersionGateOldMinimumTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    protected override Dictionary<string, string?>? Settings => new() { ["Ember:Android:MinVersion"] = "0.11.0-beta.1" };

    [DockerFact]
    public async Task An_android_app_named_in_the_beta_shape_is_served_above_an_old_shape_minimum()
    {
        foreach (var client in new[] { "android/beta-0.11.1", "android/beta-0.11.1.stg.29412000" })
            await (await GateTests.Send(Host, client)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
        await (await GateTests.Send(Host, "android/0.10.0-beta.6")).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
    }
}

public class ClientVersionGateBetaMinimumTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    protected override Dictionary<string, string?>? Settings => new()
    {
        ["Ember:Android:MinVersion"] = "beta-0.11.2",
        ["Ember:Web:MinVersion"] = " beta-0.11.1 ",
    };

    [DockerFact]
    public async Task A_beta_shape_minimum_gates_older_apps_named_in_either_shape()
    {
        foreach (var client in new[] { "android/beta-0.11.1", "android/beta-0.11.1.stg.29412000", "android/0.11.1", "android/0.11.0-beta.1", "web/0.11.0" })
            await (await GateTests.Send(Host, client)).ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
    }

    [DockerFact]
    public async Task Apps_at_or_above_a_beta_shape_minimum_pass_in_either_shape()
    {
        foreach (var client in new[] { "android/beta-0.11.2", "android/beta-0.11.2.stg.29412000", "android/0.11.2-beta.1", "android/0.11.2", "web/beta-0.11.1", "web/0.11.1-beta.1" })
            await (await GateTests.Send(Host, client)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
    }
}

internal static class GateTests
{
    /// <summary>An unauthenticated GET of a route the gate covers for both platforms.</summary>
    public static Task<HttpResponseMessage> Send(ApiHost host, string client)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/habits");
        request.Headers.Add("X-Ember-Client", client);
        return host.NewClient().Http.SendAsync(request);
    }
}

public class ClientVersionGateUnsetTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    [DockerFact]
    public async Task Without_a_minimum_no_android_app_or_web_build_is_gated()
    {
        foreach (var client in new[] { "android/0.0.1", "web/0.0.1" })
        {
            var request = new HttpRequestMessage(HttpMethod.Get, "/api/me");
            request.Headers.Add("X-Ember-Client", client);

            await (await Host.NewClient().Http.SendAsync(request)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
        }
    }
}

public class ClientVersionGateConfigTests
{
    [Theory]
    [InlineData("Ember:Android:MinVersion", "latest")]
    [InlineData("Ember:Android:MinVersion", "1.2.3.4.5")]
    [InlineData("Ember:Android:MinVersion", "1.2-")]
    [InlineData("Ember:Web:MinVersion", "latest")]
    [InlineData("Ember:Web:MinVersion", "beta-")]
    public async Task Starting_the_api_fails_for_a_minimum_that_is_not_a_version(string key, string value)
    {
        await using var app = ApiApp.Build(ApiApp.CreateBuilder([
            "--environment", "Development", "--urls", "http://127.0.0.1:0",
            "--ConnectionStrings:DefaultConnection", "Host=localhost;Database=unused",
            "--Ember:WebOrigin", ApiHost.WebOrigin,
            $"--{key}", value,
        ]));

        var start = () => app.StartAsync();

        (await start.Should().ThrowAsync<OptionsValidationException>()).Which.Message.Should().Contain(key)
            .And.Contain("beta-1.4.2").And.Contain("1.4.2-beta.1");
    }
}

public class AppVersionTests
{
    [Theory]
    [InlineData("0.10.0-beta.5", "0.10.0")]
    [InlineData("0.10.0-beta.5", "0.10.0-beta.6")]
    [InlineData("0.10.0-beta.9", "0.10.0-beta.10")]
    [InlineData("0.10.0-beta", "0.10.0-beta.1")]
    [InlineData("0.10.0-1", "0.10.0-alpha")]
    [InlineData("0.10.0-alpha", "0.10.0-beta")]
    [InlineData("0.9.9", "0.10.0")]
    [InlineData("0.10.0", "0.11.0-beta.1")]
    [InlineData("0.10.0-beta.6.1", "0.11.0-beta.1")]
    [InlineData("0.10.0-beta.6", "0.10.0-beta.6.1")]
    [InlineData("1.9", "1.10")]
    [InlineData("1.4.2", "1.4.2.1")]
    public void Orders_versions_like_semver(string lower, string higher)
    {
        AppVersion.TryParse(lower, out var low).Should().BeTrue();
        AppVersion.TryParse(higher, out var high).Should().BeTrue();

        low!.CompareTo(high).Should().BeNegative();
        high!.CompareTo(low).Should().BePositive();
    }

    [Theory]
    [InlineData("1.4", "1.4.0")]
    [InlineData("1.4.0+7", "1.4.0")]
    [InlineData("1.4.0-beta.01", "1.4.0-beta.1")]
    public void Treats_missing_numbers_build_suffixes_and_leading_zeros_as_equal(string a, string b)
    {
        AppVersion.TryParse(a, out var left).Should().BeTrue();
        AppVersion.TryParse(b, out var right).Should().BeTrue();

        left!.CompareTo(right).Should().Be(0);
    }

    [Theory]
    [InlineData("")]
    [InlineData("beta")]
    [InlineData("1..2")]
    [InlineData("-1.0")]
    [InlineData("1.0-beta..1")]
    [InlineData("1.0-beta_1")]
    [InlineData("99999999999.0")]
    public void Rejects_what_is_not_a_version(string value)
        => AppVersion.TryParse(value, out _).Should().BeFalse();

    [Theory]
    [InlineData("0.11.0-beta.1", "beta-0.11.1")]
    [InlineData("beta-0.11.1", "0.11.1")]
    [InlineData("0.11.1", "beta-0.11.2")]
    [InlineData("beta-0.11.1", "0.11.1-beta.1")]
    [InlineData("beta-0.9.9", "beta-0.10")]
    [InlineData("0.11.0-beta.1.stg.29412000", "beta-0.11.1.stg.1")]
    [InlineData("beta-0.11.1", "beta-0.11.1.stg.29412000")]
    [InlineData("beta-0.11.1.stg.29412000", "beta-0.11.1.stg.29412060")]
    [InlineData("beta-0.11.1.stg.29412060", "0.11.1")]
    public void Orders_beta_named_versions_as_the_beta_of_their_numbers(string lower, string higher)
    {
        AppVersion.TryParse(lower, out var low).Should().BeTrue();
        AppVersion.TryParse(higher, out var high).Should().BeTrue();

        low!.CompareTo(high).Should().BeNegative();
        high!.CompareTo(low).Should().BePositive();
    }

    [Theory]
    [InlineData("beta-0.11.1", "beta-0.11.1")]
    [InlineData("beta-0.11.1+7", "beta-0.11.1")]
    [InlineData("beta-0.11", "beta-0.11.0")]
    [InlineData("beta-0.11.1", "0.11.1-beta")]
    public void Treats_beta_named_versions_as_equal_where_their_meaning_is(string a, string b)
    {
        AppVersion.TryParse(a, out var left).Should().BeTrue();
        AppVersion.TryParse(b, out var right).Should().BeTrue();

        left!.CompareTo(right).Should().Be(0);
    }

    [Theory]
    [InlineData("beta-")]
    [InlineData("beta-.1")]
    [InlineData("beta-0..1")]
    [InlineData("beta-0.11.1.")]
    [InlineData("beta-x")]
    [InlineData("beta-0.11.1-rc")]
    [InlineData("beta-0.11.1.1rc")]
    [InlineData("beta-1.2.3.4.5")]
    [InlineData("beta-0.11.1.stg_1")]
    [InlineData("Beta-0.11.1")]
    [InlineData("alpha-0.11.1")]
    [InlineData("beta-99999999999.0")]
    public void Rejects_a_beta_name_that_is_not_a_version(string value)
        => AppVersion.TryParse(value, out _).Should().BeFalse();
}
