using System.Net;
using Ember.Api.Hosting;
using FluentAssertions;
using Microsoft.Extensions.Options;

namespace Ember.Api.Tests;

public class ClientVersionGateTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    protected override Dictionary<string, string?>? Settings => new() { ["Ember:Android:MinVersion"] = " 0.11.0 " };

    private Task<HttpResponseMessage> Send(string url, string? client, string? origin = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (client is not null) request.Headers.Add("X-Ember-Client", client);
        if (origin is not null) request.Headers.Add("Origin", origin);
        return Host.NewClient().Http.SendAsync(request);
    }

    [DockerFact]
    public async Task An_android_app_below_the_minimum_is_told_to_update_on_every_api_route_in_a_body_the_app_can_read()
    {
        foreach (var url in new[] { "/api/me", "/api/habits", "/api/auth/antiforgery", "/api/no-such-route" })
        {
            var response = await Send(url, "android/0.10.0-beta.5", "https://localhost");

            await response.ExpectProblem(HttpStatusCode.UpgradeRequired, "update_required");
            response.Headers.GetValues("Access-Control-Allow-Origin").Should().Equal("https://localhost");
            response.Headers.CacheControl!.NoStore.Should().BeTrue();
        }
    }

    [DockerFact]
    public async Task An_android_app_at_or_above_the_minimum_a_web_client_and_a_request_without_a_version_pass()
    {
        foreach (var client in new[] { "android/0.11.0", "android/0.11", "android/0.11.0+42", "android/1.0.0-beta.1", "web/0.0.1", "discord/0.0.1", "android/not-a-version", null })
            await (await Send("/api/me", client)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
    }

    [DockerFact]
    public async Task Health_stays_open_to_an_old_android_app()
        => (await Send("/health", "android/0.1.0")).StatusCode.Should().Be(HttpStatusCode.OK);
}

public class ClientVersionGateUnsetTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    [DockerFact]
    public async Task Without_a_minimum_no_android_app_is_gated()
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/me");
        request.Headers.Add("X-Ember-Client", "android/0.0.1");

        await (await Host.NewClient().Http.SendAsync(request)).ExpectProblem(HttpStatusCode.Unauthorized, "unauthenticated");
    }
}

public class ClientVersionGateConfigTests
{
    [Theory]
    [InlineData("latest")]
    [InlineData("1.2.3.4.5")]
    [InlineData("1.2-")]
    public async Task Starting_the_api_fails_for_a_minimum_that_is_not_a_version(string value)
    {
        await using var app = ApiApp.Build(ApiApp.CreateBuilder([
            "--environment", "Development", "--urls", "http://127.0.0.1:0",
            "--ConnectionStrings:DefaultConnection", "Host=localhost;Database=unused",
            "--Ember:WebOrigin", ApiHost.WebOrigin,
            "--Ember:Android:MinVersion", value,
        ]));

        var start = () => app.StartAsync();

        (await start.Should().ThrowAsync<OptionsValidationException>()).Which.Message.Should().Contain("Ember:Android:MinVersion");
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
}
