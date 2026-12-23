using Ember.Api.Auth;
using Microsoft.Extensions.Options;

namespace Ember.Api.Hosting;

/// <summary>One gated platform's settings, from <c>Ember:Android</c> or <c>Ember:Web</c> (named options per platform).</summary>
internal sealed class ClientVersionSettings
{
    /// <summary>
    /// The lowest app version (see <see cref="AppVersion"/>, either shape) the API still answers on this platform: Android's
    /// <c>versionName</c>, or the web build's newest release-notes version. Unset or blank gates nothing; anything else that
    /// isn't a version stops the API from starting.
    /// </summary>
    public string? MinVersion { get; set; }
}

/// <summary>
/// Answers every <c>/api</c> request whose <see cref="AuthSessions.ClientHeader"/> names an Android app or web build below
/// its platform's <see cref="ClientVersionSettings.MinVersion"/> with 426 <c>update_required</c>, before rate limits and
/// authentication. Discord clients, requests without exactly one readable header or version, everything outside <c>/api</c>,
/// and every request from a platform whose minimum is unset pass unchanged. An old Android app still reaches sign-in
/// (<c>/api/auth</c>), <c>GET /api/me</c> and <c>POST /api/me/consent</c> (it sends the server's current policy version):
/// apps before 0.10.0-beta.6 have no update screen and offer their in-app update only inside the signed-in shell, past the
/// consent step, so without these they would show "can't be reached" and never offer the update.
/// </summary>
internal sealed class ClientVersionGate(RequestDelegate next, IOptionsMonitor<ClientVersionSettings> settings)
{
    /// <summary>Each gated platform as <c>X-Ember-Client</c> names it, with its configuration section.</summary>
    private static readonly Dictionary<string, string> Sections = new() { ["android"] = "Ember:Android", ["web"] = "Ember:Web" };

    private readonly Dictionary<string, AppVersion> _minimums = Sections.Keys
        .Select(platform => (platform, minimum: ParseMinimum(settings.Get(platform).MinVersion)))
        .Where(p => p.minimum is not null)
        .ToDictionary(p => p.platform, p => p.minimum!);

    public static void AddSettings(IServiceCollection services, IConfiguration configuration)
    {
        foreach (var (platform, section) in Sections)
            services.AddOptions<ClientVersionSettings>(platform)
                .Bind(configuration.GetSection(section))
                .Validate(s => string.IsNullOrWhiteSpace(s.MinVersion) || ParseMinimum(s.MinVersion) is not null,
                    $"{section}:MinVersion must be an app version such as beta-1.4.2, 1.4.2 or 1.4.2-beta.1.")
                .ValidateOnStart();
    }

    public Task InvokeAsync(HttpContext http)
        => _minimums.Count > 0 && http.Request.Path.StartsWithSegments("/api") && BelowPlatform(http.Request) is { } platform
            && !ReachesUpdateOffer(platform, http.Request)
            ? Problems.UpdateRequired().ExecuteAsync(http)
            : next(http);

    private static AppVersion? ParseMinimum(string? value) => AppVersion.TryParse(value?.Trim(), out var version) ? version : null;

    private static bool ReachesUpdateOffer(string platform, HttpRequest request)
        => platform == "android"
            && (request.Path.StartsWithSegments("/api/auth")
                || (HttpMethods.IsGet(request.Method) && request.Path.Equals("/api/me", StringComparison.OrdinalIgnoreCase))
                || (HttpMethods.IsPost(request.Method) && request.Path.Equals("/api/me/consent", StringComparison.OrdinalIgnoreCase)));

    private string? BelowPlatform(HttpRequest request)
        => request.Headers.TryGetValue(AuthSessions.ClientHeader, out var values) && values.Count == 1
            && AuthSessions.ParseClient(values[0]) is var (platform, version)
            && _minimums.TryGetValue(platform, out var minimum)
            && AppVersion.TryParse(version, out var app) && app.CompareTo(minimum) < 0
                ? platform
                : null;
}
