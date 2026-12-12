using System.Globalization;
using System.Text.RegularExpressions;
using Ember.Api.Feedback;

namespace Ember.Api.Diagnostics;

/// <summary>The body of <c>POST /api/diagnostics</c>: what the Android app collected, or the web app's versions with no launches or exits, plus the platform.</summary>
public sealed record DiagnosticsRequest(string? Installation, string? Platform, string? Version, string? Os, string? Device,
    DiagnosticsLaunch?[]? Launches, DiagnosticsExit?[]? Exits);

/// <summary>One launch event: the minute it happened and one event of the fixed vocabulary.</summary>
public sealed record DiagnosticsLaunch(string? At, string? Event);

/// <summary>One recent process exit: the minute, the exit reason, the signal of a native crash, exception type names and stack frames.</summary>
public sealed record DiagnosticsExit(string? At, string? Reason, string? Signal, string?[]? Exception, string?[]? Frames);

/// <summary>
/// The grammar of a diagnostics upload. Every pattern is ASCII-only and matches the whole value; anything outside the event grammar,
/// the vocabulary's values and key order, the exit reasons and signals or the frame grammars is refused, never cleaned up. A launch
/// event in the event grammar whose name or key this server doesn't know is a newer app's event: valid, and left out of the stored
/// report (<see cref="KnownLaunches"/>). Error messages name the rule, never the value.
/// </summary>
internal static partial class DiagnosticsValidation
{
    public const int MaxLaunches = 50;
    public const int MaxExits = 5;
    public const int MaxExceptions = 10;
    public const int MaxFrames = 40;

    /// <summary>The oldest <c>at</c> accepted: no older than the server's now minus this, plus one minute.</summary>
    public static readonly TimeSpan MaxAge = TimeSpan.FromDays(7);

    /// <summary>The newest <c>at</c> accepted: at most this after the server's now (device clock skew).</summary>
    public static readonly TimeSpan MaxAhead = TimeSpan.FromHours(1);

    private const string AtFormat = "yyyy-MM-dd'T'HH:mm':00Z'";

    private const string Android = "android";
    private const string Web = "web";

    /// <summary>The operating systems a web report may name: coarse names only, never a version.</summary>
    private static readonly string[] WebSystems = ["Windows", "macOS", "iOS", "Android", "ChromeOS", "Linux", "Other"];

    /// <summary>The browsers a web report may name, each optionally followed by a space and its major version.</summary>
    private static readonly string[] WebBrowsers = ["Chrome", "Edge", "Firefox", "Opera", "Safari", "Samsung Internet", "Other"];

    private static readonly HashSet<string> Reasons =
    [
        "UNKNOWN", "EXIT_SELF", "SIGNALED", "LOW_MEMORY", "CRASH", "CRASH_NATIVE", "ANR", "INITIALIZATION_FAILURE", "PERMISSION_CHANGE",
        "EXCESSIVE_RESOURCE_USAGE", "USER_REQUESTED", "USER_STOPPED", "DEPENDENCY_DIED", "OTHER", "FREEZER", "PACKAGE_STATE_CHANGE",
        "PACKAGE_UPDATED",
    ];

    private static readonly HashSet<string> Signals =
    [
        "SIGHUP", "SIGINT", "SIGQUIT", "SIGILL", "SIGTRAP", "SIGABRT", "SIGBUS", "SIGFPE", "SIGKILL", "SIGUSR1", "SIGSEGV", "SIGUSR2",
        "SIGPIPE", "SIGALRM", "SIGTERM", "SIGSTKFLT", "SIGCHLD", "SIGCONT", "SIGSTOP", "SIGTSTP", "SIGTTIN", "SIGTTOU", "SIGURG", "SIGXCPU",
        "SIGXFSZ", "SIGVTALRM", "SIGPROF", "SIGWINCH", "SIGIO", "SIGPWR", "SIGSYS",
    ];

    private static readonly Func<string, bool> Bool = v => v is "true" or "false";
    private static readonly Func<string, bool> Int = v => v.Length is >= 1 and <= 9 && v.All(char.IsAsciiDigit);
    private static readonly Func<string, bool> WebViewVersion
        = v => v.Length is >= 1 and <= 40 && v.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-');
    private static readonly Func<string, bool> Source = OneOf("user", "notification", "system");

    /// <summary>The launch event vocabulary: each name with its keys in the order they must appear; any key may be left out.</summary>
    private static readonly Dictionary<string, (string Key, Func<string, bool> IsValue)[]> Events = new(StringComparer.Ordinal)
    {
        ["launch"] = [("cold", Bool), ("saved", Bool), ("source", Source), ("history", Bool), ("webview", WebViewVersion)],
        ["new_intent"] = [("source", Source)],
        ["page_loaded"] = [("ms", Int)],
        ["visual_state"] = [("ms", Int)],
        ["first_draw"] = [("ms", Int)],
        ["first_touch"] = [("ms", Int)],
        ["resume_visual"] = [("ms", Int)],
        ["resume_focus"] = [("ms", Int)],
        ["resume_touch"] = [("ms", Int)],
        ["resume_stop"] = [("ms", Int)],
        ["resume_stuck"] = [("then", OneOf("recreate", "none"))],
        ["resume_recovered"] = [("ms", Int)],
        ["resume_web"] = [("ms", Int), ("frame", Bool), ("main", OneOf("filled", "empty", "none")), ("visible", Bool)],
        ["renderer_gone"] = [("crashed", Bool), ("priority", Int), ("then", OneOf("recreate", "finish", "none"))],
        ["route_ignored"] = [("reason", OneOf("restoring", "no_bridge", "from_history", "rejected"))],
        ["destroy"] = [("finishing", Bool), ("config_change", Bool)],
    };

    /// <summary>Lookout's launch event grammar (<c>TicketIngest.Diagnostics.cs</c>), the shape every app version's events share.</summary>
    [GeneratedRegex(@"\A[a-z_]{1,40}( [a-z_]{1,20}=[A-Za-z0-9_.:-]{1,40}){0,8}\z")]
    private static partial Regex EventGrammar();

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{16,64}\z")]
    private static partial Regex InstallationPattern();

    [GeneratedRegex(@"\AAndroid [A-Za-z0-9._]{1,20} \(API [0-9]{1,3}\)\z")]
    private static partial Regex OsPattern();

    [GeneratedRegex(@"\A[A-Za-z0-9 ._+()-]{1,64}\z")]
    private static partial Regex DevicePattern();

    [GeneratedRegex(@"\A[A-Za-z0-9_$.]{1,200}\z")]
    private static partial Regex ExceptionPattern();

    [GeneratedRegex(@"\A[A-Za-z0-9_$.<>/-]{1,300}\([A-Za-z0-9_$.: -]{0,200}\)\z")]
    private static partial Regex JavaFramePattern();

    [GeneratedRegex(@"\A#[0-9]+ pc [0-9a-f]+ [A-Za-z0-9_./-]+( \([A-Za-z0-9_:~<>,. -]+\))?\z")]
    private static partial Regex NativeFramePattern();

    /// <summary>
    /// The field-named errors of <paramref name="request"/> received at <paramref name="now"/>, empty when it is valid. A launch or
    /// exit whose <c>at</c> is before <c>now - 7 days + 1 minute</c> or after <c>now + 1 hour</c> is a <c>clock</c> error: the
    /// device clock is off, and dropping the entry would store something other than the preview the user saw.
    /// </summary>
    public static Dictionary<string, string[]> Errors(DiagnosticsRequest request, DateTime now)
    {
        var errors = new Dictionary<string, string[]>();
        if (request.Installation is not { } installation || !InstallationPattern().IsMatch(installation))
            errors["installation"] = ["16 to 64 letters, digits, _ or -."];
        if (request.Version is { } version && !FeedbackEndpoints.IsVersion(version))
            errors["version"] = [$"1 to {FeedbackEndpoints.MaxVersionLength} letters, digits or . + _ -, or null."];
        switch (request.Platform)
        {
            case Android:
                if (request.Os is not { } os || !OsPattern().IsMatch(os)) errors["os"] = ["Android {release} (API {level})."];
                if (request.Device is { } device && !DevicePattern().IsMatch(device))
                    errors["device"] = ["1 to 64 letters, digits, spaces or . _ + ( ) -, or null."];
                break;
            case Web:
                if (request.Os is not { } system || !WebSystems.Contains(system)) errors["os"] = [$"One of {string.Join(", ", WebSystems)}."];
                if (request.Device is { } browser && !IsWebBrowser(browser))
                    errors["device"] = [$"One of {string.Join(", ", WebBrowsers)}, optionally with a major version, or null."];
                break;
            default:
                errors["platform"] = [$"{Android} or {Web}."];
                break;
        }

        if (request.Launches is not { } launches) errors["launches"] = ["Required."];
        else if (launches.Length > MaxLaunches) errors["launches"] = [$"At most {MaxLaunches}."];
        else
        {
            for (var i = 0; i < launches.Length; i++)
            {
                if (launches[i] is not { } launch) errors[$"launches[{i}]"] = ["Required."];
                else
                {
                    if (!TryParseAt(launch.At, out _)) errors[$"launches[{i}].at"] = ["A UTC minute, yyyy-MM-ddTHH:mm:00Z."];
                    if (launch.Event is not { } name || Classify(name) is EventClass.Invalid)
                        errors[$"launches[{i}].event"] = ["Not a known launch event."];
                }
            }
            if (!NewestFirst(launches.Select(l => l?.At))) errors["launches"] = ["Newest first."];
        }

        if (request.Exits is not { } exits) errors["exits"] = ["Required."];
        else if (exits.Length > MaxExits) errors["exits"] = [$"At most {MaxExits}."];
        else
        {
            for (var i = 0; i < exits.Length; i++)
            {
                if (exits[i] is not { } exit)
                {
                    errors[$"exits[{i}]"] = ["Required."];
                    continue;
                }
                if (!TryParseAt(exit.At, out _)) errors[$"exits[{i}].at"] = ["A UTC minute, yyyy-MM-ddTHH:mm:00Z."];
                if (exit.Reason is not { } reason || !Reasons.Contains(reason)) errors[$"exits[{i}].reason"] = ["Not a known exit reason."];
                if (exit.Signal is { } signal && !Signals.Contains(signal))
                    errors[$"exits[{i}].signal"] = ["Not a known signal, or null."];
                if (exit.Exception is not { } exception || exception.Length > MaxExceptions
                    || !exception.All(e => e is not null && ExceptionPattern().IsMatch(e)))
                    errors[$"exits[{i}].exception"] = [$"At most {MaxExceptions} exception type names."];
                if (exit.Frames is not { } frames || frames.Length > MaxFrames
                    || !frames.All(f => f is not null && (JavaFramePattern().IsMatch(f) || NativeFramePattern().IsMatch(f))))
                    errors[$"exits[{i}].frames"] = [$"At most {MaxFrames} Java or native stack frames."];
            }
            if (!NewestFirst(exits.Select(e => e?.At))) errors["exits"] = ["Newest first."];
        }

        if (request.Platform is Web)
        {
            if (request.Launches is { Length: > 0 }) errors["launches"] = ["Empty for web."];
            if (request.Exits is { Length: > 0 }) errors["exits"] = ["Empty for web."];
        }

        var times = (request.Launches ?? []).Select(l => l?.At).Concat((request.Exits ?? []).Select(e => e?.At));
        if (!WithinWindow(times, now)) errors["clock"] = ["Every at within 7 days before and 1 hour after the server's time."];
        return errors;
    }

    /// <summary>Parses an <c>at</c> time: UTC, cut to the minute, exactly <c>yyyy-MM-ddTHH:mm:00Z</c>.</summary>
    public static bool TryParseAt(string? at, out DateTime time)
    {
        time = default;
        return at is { Length: 20 }
            && DateTime.TryParseExact(at, AtFormat, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out time);
    }

    private static bool WithinWindow(IEnumerable<string?> times, DateTime now)
    {
        var oldest = now - MaxAge + TimeSpan.FromMinutes(1);
        var newest = now + MaxAhead;
        return times.All(at => !TryParseAt(at, out var time) || (time >= oldest && time <= newest));
    }

    private static bool NewestFirst(IEnumerable<string?> times)
    {
        DateTime? previous = null;
        foreach (var at in times)
        {
            if (!TryParseAt(at, out var time)) continue;
            if (time > previous) return false;
            previous = time;
        }
        return true;
    }

    /// <summary>
    /// The launches of a request <see cref="Errors"/> found valid without the events this server doesn't know, in their order, and how
    /// many were left out.
    /// </summary>
    public static (DiagnosticsLaunch[] Known, int Dropped) KnownLaunches(DiagnosticsLaunch?[] launches)
    {
        DiagnosticsLaunch[] known = [.. launches.Where(l => Classify(l!.Event!) is EventClass.Known).Select(l => l!)];
        return (known, launches.Length - known.Length);
    }

    private enum EventClass { Known, Unknown, Invalid }

    /// <summary>
    /// <see cref="EventClass.Invalid"/> outside the event grammar, <see cref="EventClass.Unknown"/> for a name or a key this server
    /// doesn't have (whatever else the event carries: it only leaves data out), <see cref="EventClass.Invalid"/> for a bad value, a
    /// repeated key or keys out of order, else <see cref="EventClass.Known"/>.
    /// </summary>
    private static EventClass Classify(string text)
    {
        if (!EventGrammar().IsMatch(text)) return EventClass.Invalid;
        var parts = text.Split(' ');
        if (!Events.TryGetValue(parts[0], out var keys)) return EventClass.Unknown;
        var pairs = parts.Skip(1).Select(part => part.Split('=', 2)).ToList();
        if (pairs.Any(pair => !keys.Any(k => k.Key == pair[0]))) return EventClass.Unknown;
        var next = 0;
        foreach (var pair in pairs)
        {
            var index = Array.FindIndex(keys, next, k => k.Key == pair[0]);
            if (index < 0 || !keys[index].IsValue(pair[1])) return EventClass.Invalid;
            next = index + 1;
        }
        return EventClass.Known;
    }

    private static Func<string, bool> OneOf(params string[] values) => values.Contains;

    /// <summary>One of <see cref="WebBrowsers"/>, alone or with a space and a major version of 1 to 4 digits.</summary>
    private static bool IsWebBrowser(string value) => WebBrowsers.Any(name => value == name
        || (value.StartsWith(name + ' ', StringComparison.Ordinal) && value[(name.Length + 1)..] is { Length: >= 1 and <= 4 } major
            && major.All(char.IsAsciiDigit)));
}
