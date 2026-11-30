using Ember.Api.Auth;
using Microsoft.Extensions.Options;

namespace Ember.Api.Hosting;

/// <summary>From <c>Ember:Android</c>.</summary>
internal sealed class AndroidClientSettings
{
    /// <summary>
    /// The lowest Android app version (its <c>versionName</c>, see <see cref="AppVersion"/>) the API still answers. Unset or
    /// blank gates nothing; anything else that isn't a version stops the API from starting.
    /// </summary>
    public string? MinVersion { get; set; }
}

/// <summary>
/// Answers every <c>/api</c> request whose <see cref="AuthSessions.ClientHeader"/> names an Android app below
/// <see cref="AndroidClientSettings.MinVersion"/> with 426 <c>update_required</c>, before rate limits and authentication.
/// Web and Discord clients, requests without exactly one readable header or version, everything outside <c>/api</c>, and every
/// request while the minimum is unset pass unchanged.
/// </summary>
internal sealed class ClientVersionGate(RequestDelegate next, IOptions<AndroidClientSettings> settings)
{
    private readonly AppVersion? _minimum = ParseMinimum(settings.Value.MinVersion);

    public static void AddSettings(IServiceCollection services, IConfiguration configuration)
        => services.AddOptions<AndroidClientSettings>()
            .Bind(configuration.GetSection("Ember:Android"))
            .Validate(s => string.IsNullOrWhiteSpace(s.MinVersion) || ParseMinimum(s.MinVersion) is not null,
                "Ember:Android:MinVersion must be an app version such as 1.4.2 or 1.4.2-beta.1.")
            .ValidateOnStart();

    public Task InvokeAsync(HttpContext http)
        => _minimum is not null && http.Request.Path.StartsWithSegments("/api") && IsBelow(http.Request, _minimum)
            ? Problems.UpdateRequired().ExecuteAsync(http)
            : next(http);

    private static AppVersion? ParseMinimum(string? value) => AppVersion.TryParse(value?.Trim(), out var version) ? version : null;

    private static bool IsBelow(HttpRequest request, AppVersion minimum)
        => request.Headers.TryGetValue(AuthSessions.ClientHeader, out var values) && values.Count == 1
            && AuthSessions.ParseClient(values[0]) is { Platform: "android", Version: var version }
            && AppVersion.TryParse(version, out var app) && app.CompareTo(minimum) < 0;
}
