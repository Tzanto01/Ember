using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;

namespace Ember.Ops;

/// <summary>One notice as published in <c>notices.json</c>; absent times are omitted from the JSON.</summary>
public sealed record Notice(
    string Id, string Kind, string En, string De,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ShowFrom = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ShowUntil = null);

/// <summary>The whole published document, <c>{"notices":[...]}</c>.</summary>
public sealed record NoticeDocument(IReadOnlyList<Notice>? Notices);

/// <summary>A notice to publish.</summary>
public sealed record NoticeInput(string? Id, string? Kind, string? En, string? De, string? ShowFrom, string? ShowUntil);

/// <summary>A notice with its state at the server's clock: <c>scheduled</c>, <c>live</c> or <c>ended</c>.</summary>
public sealed record NoticeView(
    string Id, string Kind, string En, string De,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ShowFrom,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ShowUntil,
    string State);

/// <summary>The notices list, also every write's answer.</summary>
public sealed record NoticesView(bool Publishing, IReadOnlyList<NoticeView> Notices);

/// <summary>The validation rules the publish endpoint applies; the first failing rule's message, or null when valid.</summary>
public static class NoticeRules
{
    public const int MaxNotices = 10;
    public const int MaxIdLength = 64;
    public const int MaxTextLength = 280;
    public const int MaxDocumentBytes = 16 * 1024;

    public static string? Validate(IReadOnlyList<Notice> notices)
    {
        if (notices.Count > MaxNotices) return $"At most {MaxNotices} notices";
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var notice in notices)
        {
            if (string.IsNullOrEmpty(notice.Id)) return "id is empty";
            if (!ids.Add(notice.Id)) return $"id {notice.Id} is used twice";
            if (notice.Kind is not ("info" or "maintenance")) return "kind must be info or maintenance";
            if ((Text(notice.En, "en") ?? Text(notice.De, "de")) is { } text) return text;
            if (notice.ShowFrom is not null && ParseTime(notice.ShowFrom) is null) return "showFrom must be a UTC time ending in Z";
            if (notice.ShowUntil is not null && ParseTime(notice.ShowUntil) is null) return "showUntil must be a UTC time ending in Z";
            if (ParseTime(notice.ShowFrom) >= ParseTime(notice.ShowUntil)) return "showFrom must be before showUntil";
        }
        if (JsonSerializer.SerializeToUtf8Bytes(new NoticeDocument(notices), JsonSerializerOptions.Web).Length > MaxDocumentBytes)
            return "The notices are larger than 16 KiB";
        return null;
    }

    /// <summary>The id rule for a notice the dashboard writes; the message when <paramref name="id"/> breaks it, else null.</summary>
    public static string? CheckNewId(string id) =>
        id.Length > MaxIdLength ? $"id is longer than {MaxIdLength} characters"
        : id.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-') ? null
        : "id may only contain letters, digits, '.', '_' and '-'";

    /// <summary>Parses a <c>showFrom</c>/<c>showUntil</c> value; null when absent, not a UTC ISO time ending in <c>Z</c>, or unparseable.</summary>
    public static DateTimeOffset? ParseTime(string? value) =>
        value is { Length: > 0 } && TimeFormat.IsMatch(value)
        && DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at)
            ? at
            : null;

    /// <summary>Formats a time the way notices carry it, e.g. <c>2026-11-18T19:30:00Z</c>.</summary>
    public static string FormatTime(DateTimeOffset at) => at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    /// <summary>The notice's state at <paramref name="now"/>.</summary>
    public static string State(Notice notice, DateTimeOffset now) =>
        ParseTime(notice.ShowFrom) > now ? "scheduled" : ParseTime(notice.ShowUntil) <= now ? "ended" : "live";

    private static readonly Regex TimeFormat = new(@"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?Z\z", RegexOptions.CultureInvariant);

    private static string? Text(string? text, string name)
    {
        if (string.IsNullOrWhiteSpace(text)) return $"{name} is empty";
        return text.EnumerateRunes().Count() > MaxTextLength ? $"{name} is longer than {MaxTextLength} characters" : null;
    }
}

/// <summary>
/// Reads the live notices document and publishes changes to it, one write at a time, logging each to <c>NoticeLog</c>.
/// With a publish token the document and its <c>ETag</c> come from the uncached publish endpoint, and every write sends that tag
/// as <c>If-Match</c>. When another writer changed the document in between, the endpoint answers 412, nothing is written and the
/// write answers 409 naming the notices live now. Without a token the published <c>notices.json</c> is shown read-only.
/// </summary>
[SuppressMessage("Design", "CA1001:Types that own disposable fields should be disposable", Justification = "The SemaphoreSlim is only awaited, so it never allocates a wait handle and holds nothing to release.")]
public sealed class NoticeStore(IOptions<OpsOptions> options, OpsDatabases db, IHttpClientFactory http, TimeProvider time, ILogger<NoticeStore> logger)
{
    public const string HttpClientName = "notices";
    private const string NotSetUp = "Publishing isn't set up";

    private sealed record Live(IReadOnlyList<Notice> Notices, EntityTagHeaderValue? ETag);

    private readonly SemaphoreSlim gate = new(1, 1);

    public async Task<IResult> GetAsync(CancellationToken ct)
    {
        var o = options.Value;
        var token = Configured(o) ? ReadToken(o) : null;
        var (live, error) = token is null ? await ReadAsync(o.NoticesUrl, null, ct) : await ReadAsync(o.NoticesPublishUrl, token, ct);
        return live is null
            ? Results.Problem(detail: error, statusCode: StatusCodes.Status502BadGateway)
            : Results.Ok(View(live.Notices, time.GetUtcNow(), token is not null));
    }

    /// <summary>Adds the notice, or replaces the one with its id.</summary>
    public Task<IResult> PublishAsync(NoticeInput input, string actor, CancellationToken ct)
    {
        if (new[] { input.Id, input.Kind, input.En, input.De, input.ShowFrom, input.ShowUntil }.Any(s => s?.Contains('\0') == true))
            return Task.FromResult(Results.Problem(detail: "Text can't contain NUL characters", statusCode: StatusCodes.Status400BadRequest));
        var notice = new Notice(input.Id ?? string.Empty, input.Kind ?? string.Empty, input.En ?? string.Empty, input.De ?? string.Empty,
            string.IsNullOrEmpty(input.ShowFrom) ? null : input.ShowFrom, string.IsNullOrEmpty(input.ShowUntil) ? null : input.ShowUntil);
        if (NoticeRules.CheckNewId(notice.Id) is { } badId)
            return Task.FromResult(Results.Problem(detail: badId, statusCode: StatusCodes.Status400BadRequest));
        return WriteAsync(actor, "publish", (notices, _) =>
        {
            var index = notices.FindIndex(n => n.Id == notice.Id);
            if (index < 0) notices.Add(notice);
            else notices[index] = notice;
            return (null, notice);
        }, ct);
    }

    /// <summary>Sets <c>showUntil</c> to now, dropping a <c>showFrom</c> that is not yet past.</summary>
    public Task<IResult> EndAsync(string id, string actor, CancellationToken ct) =>
        WriteAsync(actor, "end", (notices, now) =>
        {
            var index = notices.FindIndex(n => n.Id == id);
            if (index < 0) return (NotFound(), null);
            if (NoticeRules.State(notices[index], now) == "ended")
                return (Results.Problem(detail: "That notice has already ended", statusCode: StatusCodes.Status409Conflict), null);
            var until = now.AddTicks(-(now.Ticks % TimeSpan.TicksPerSecond));
            var ended = notices[index] with
            {
                ShowFrom = NoticeRules.ParseTime(notices[index].ShowFrom) >= until ? null : notices[index].ShowFrom,
                ShowUntil = NoticeRules.FormatTime(until),
            };
            notices[index] = ended;
            return (null, ended);
        }, ct);

    public Task<IResult> DeleteAsync(string id, string actor, CancellationToken ct) =>
        WriteAsync(actor, "delete", (notices, _) =>
        {
            var index = notices.FindIndex(n => n.Id == id);
            if (index < 0) return (NotFound(), null);
            var removed = notices[index];
            notices.RemoveAt(index);
            return (null, removed);
        }, ct);

    private async Task<IResult> WriteAsync(string actor, string action, Func<List<Notice>, DateTimeOffset, (IResult? Error, Notice? Logged)> change, CancellationToken ct)
    {
        var o = options.Value;
        if (!Configured(o) || ReadToken(o) is not { } token)
            return Results.Problem(detail: NotSetUp, statusCode: StatusCodes.Status503ServiceUnavailable);

        await gate.WaitAsync(ct);
        try
        {
            var now = time.GetUtcNow();
            var (live, readError) = await ReadAsync(o.NoticesPublishUrl, token, CancellationToken.None);
            if (live is null) return Results.Problem(detail: readError, statusCode: StatusCodes.Status502BadGateway);
            if (live.ETag is null) return BadGateway("The publish endpoint sent no ETag, so a change made meanwhile could be overwritten");

            List<Notice> notices = [.. live.Notices];
            var (error, logged) = change(notices, now);
            if (error is not null) return error;
            if (NoticeRules.Validate(notices) is { } invalid) return Results.Problem(detail: invalid, statusCode: StatusCodes.Status400BadRequest);

            if (await PutAsync(o.NoticesPublishUrl!, token, notices, live.ETag, CancellationToken.None) is { } failed) return failed;
            await LogAsync(actor, action, logged!);
            return Results.Ok(View(notices, now, true));
        }
        finally
        {
            gate.Release();
        }
    }

    private async Task<IResult?> PutAsync(string url, string token, List<Notice> notices, EntityTagHeaderValue etag, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, url)
        {
            Content = new StringContent(JsonSerializer.Serialize(new NoticeDocument(notices), JsonSerializerOptions.Web), Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.IfMatch.Add(etag);
        try
        {
            using var response = await http.CreateClient(HttpClientName).SendAsync(request, ct);
            if (response.IsSuccessStatusCode) return null;
            if (response.StatusCode == HttpStatusCode.PreconditionFailed) return await ChangedAsync(url, token);
            if (response.StatusCode == HttpStatusCode.Unauthorized) return BadGateway("The publish token was refused");
            if (response.StatusCode != HttpStatusCode.BadRequest) return BadGateway($"The publish endpoint answered HTTP {(int)response.StatusCode}");
            return Results.Problem(detail: await DetailAsync(response, ct) ?? "The publish endpoint refused the notices", statusCode: StatusCodes.Status400BadRequest);
        }
        catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            logger.LogWarning("Notices: publish failed ({Error})", e.GetType().Name);
            return BadGateway(e is TaskCanceledException ? "The publish endpoint timed out" : "Couldn't reach the publish endpoint");
        }
    }

    /// <summary>The 409 for a write the endpoint refused because the notices changed since they were read; it names the notices live now.</summary>
    private async Task<IResult> ChangedAsync(string url, string token)
    {
        logger.LogInformation("Notices: another writer changed the notices first; nothing was published");
        var (live, _) = await ReadAsync(url, token, CancellationToken.None);
        var now = live switch
        {
            null => "Reload the page to see them.",
            { Notices.Count: 0 } => "No notice is published now.",
            _ => $"Published now: {string.Join(", ", live.Notices.Select(n => n.Id))}.",
        };
        return Results.Problem(
            title: "Notices changed",
            detail: $"Someone else changed the notices at the same time, so nothing was saved. {now} Check them, then try again.",
            statusCode: StatusCodes.Status409Conflict);
    }

    private static async Task<string?> DetailAsync(HttpResponseMessage response, CancellationToken ct)
    {
        try
        {
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("detail", out var detail)
                && detail.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(detail.GetString())
                    ? detail.GetString()
                    : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private async Task LogAsync(string actor, string action, Notice notice)
    {
        try
        {
            await using var command = db.Ops.CreateCommand("INSERT INTO NoticeLog (actor, action, notice) VALUES ($1, $2, $3)");
            command.Parameters.Add(new NpgsqlParameter { Value = actor });
            command.Parameters.Add(new NpgsqlParameter { Value = action });
            command.Parameters.Add(new NpgsqlParameter { Value = JsonSerializer.Serialize(notice, JsonSerializerOptions.Web), NpgsqlDbType = NpgsqlDbType.Jsonb });
            await command.ExecuteNonQueryAsync(CancellationToken.None);
        }
        catch (Exception e)
        {
            logger.LogError(e, "Notices: writing the {Action} log row failed; the change is live", action);
        }
    }

    /// <summary>
    /// Reads the notices at <paramref name="url"/>: with a <paramref name="token"/> from the publish endpoint, which never caches and
    /// sends the <c>ETag</c> a write must match; without one from the published <c>notices.json</c>, where 404 means no notices.
    /// </summary>
    private async Task<(Live? Live, string? Error)> ReadAsync(string? url, string? token, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(url)) return (new([], null), null);
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        try
        {
            using var response = await http.CreateClient(HttpClientName).SendAsync(request, ct);
            if (response.StatusCode == HttpStatusCode.NotFound && token is null) return (new([], null), null);
            if (response.StatusCode == HttpStatusCode.Unauthorized && token is not null) return (null, "The publish token was refused");
            if (!response.IsSuccessStatusCode) return (null, $"Reading the live notices failed (HTTP {(int)response.StatusCode})");
            var doc = JsonSerializer.Deserialize<NoticeDocument>(await response.Content.ReadAsStringAsync(ct), JsonSerializerOptions.Web);
            return (new((doc?.Notices ?? []).OfType<Notice>().ToList(), response.Headers.ETag), null);
        }
        catch (Exception e) when (e is HttpRequestException or JsonException || e is TaskCanceledException && !ct.IsCancellationRequested)
        {
            logger.LogWarning(e, "Notices: reading the live document failed");
            return (null, e switch
            {
                TaskCanceledException => "Reading the live notices timed out",
                JsonException => "The live notices are unreadable",
                _ => "Couldn't read the live notices",
            });
        }
    }

    private static string? ReadToken(OpsOptions o)
    {
        if (string.IsNullOrWhiteSpace(o.NoticesTokenFile)) return null;
        try
        {
            var token = File.ReadAllText(o.NoticesTokenFile).Trim();
            return token.Length > 0 ? token : null;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return null;
        }
    }

    private static bool Configured(OpsOptions o) =>
        Https(o.NoticesUrl) && Https(o.NoticesPublishUrl);

    private static bool Https(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps;

    private static NoticesView View(IReadOnlyList<Notice> notices, DateTimeOffset now, bool publishing) =>
        new(publishing, notices.Select(n => new NoticeView(n.Id, n.Kind, n.En, n.De, n.ShowFrom, n.ShowUntil, NoticeRules.State(n, now))).ToList());

    private static IResult NotFound() => Results.Problem(detail: "No notice with that id", statusCode: StatusCodes.Status404NotFound);

    private static IResult BadGateway(string detail) => Results.Problem(detail: detail, statusCode: StatusCodes.Status502BadGateway);
}
