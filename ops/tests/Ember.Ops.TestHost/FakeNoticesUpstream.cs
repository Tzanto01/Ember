using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Ember.Ops.TestHost;

/// <summary>
/// In-process stand-in for the published <c>notices.json</c> and the Worker's publish endpoint. Answers <c>GET <see cref="ReadUrl"/></c>
/// with <see cref="Notices"/>, and <c>GET</c> and <c>PUT <see cref="PublishUrl"/></c> like the Worker: 401 without
/// <c>Bearer <see cref="Token"/></c>; every read and accepted write carries <c>ETag: "&lt;sha256 hex of the body&gt;"</c>; a PUT whose
/// <c>If-Match</c> names another tag gets 412 problem+json and writes nothing; 400 problem+json when <see cref="NoticeRules"/> refuses,
/// else 204 and the document is stored. Everything else is 404. Use it as the primary handler of the notices and outbound clients.
/// </summary>
public sealed class FakeNoticesUpstream(string token) : HttpMessageHandler
{
    public const string ReadUrl = "https://notices.test/notices.json";
    public const string PublishUrl = "https://notices.test/_ops/notices";

    private readonly Lock gate = new();
    private IReadOnlyList<Notice> notices = [];

    public string Token { get; } = token;

    /// <summary>The stored document's notices.</summary>
    public IReadOnlyList<Notice> Notices
    {
        get { lock (gate) return notices; }
        set { lock (gate) notices = value; }
    }

    /// <summary>Runs when a PUT arrives, before it is checked: another writer landing between a read and the write.</summary>
    public Action? BeforePut { get; set; }

    /// <summary>Accepted PUTs so far.</summary>
    public int Publishes { get; private set; }

    /// <summary>PUTs refused with 412 so far.</summary>
    public int Refused { get; private set; }

    /// <summary>The body of the last accepted PUT, as sent.</summary>
    public string? LastPublished { get; private set; }

    /// <summary>The <c>If-Match</c> header of the last PUT, as sent; null when it had none.</summary>
    public string? LastIfMatch { get; private set; }

    /// <summary>The ETag the endpoint gives the stored document, quoted.</summary>
    public string ETag => Tag(Body(Notices));

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var url = request.RequestUri?.ToString();
        if (request.Method == HttpMethod.Get && url == ReadUrl) return Read();
        if (url != PublishUrl || (request.Method != HttpMethod.Get && request.Method != HttpMethod.Put)) return new(HttpStatusCode.NotFound);
        if (request.Headers.Authorization is not { Scheme: "Bearer", Parameter: var sent } || sent != Token) return new(HttpStatusCode.Unauthorized);
        if (request.Method == HttpMethod.Get) return Read();

        BeforePut?.Invoke();
        var body = await request.Content!.ReadAsStringAsync(cancellationToken);
        NoticeDocument? doc;
        try
        {
            doc = JsonSerializer.Deserialize<NoticeDocument>(body, JsonSerializerOptions.Web);
        }
        catch (JsonException)
        {
            doc = null;
        }
        if (doc?.Notices is not { } sentNotices) return Problem("The body is not a notices document");
        if (NoticeRules.Validate(sentNotices) is { } error) return Problem(error);
        var ifMatch = request.Headers.TryGetValues("If-Match", out var values) ? string.Join(", ", values) : null;
        lock (gate)
        {
            LastIfMatch = ifMatch;
            var current = Tag(Body(notices));
            if (ifMatch is not null && !ifMatch.Split(',').Any(t => t.Trim() == "*" || t.Trim().Replace("W/", "", StringComparison.Ordinal) == current))
            {
                Refused++;
                var refused = Json(HttpStatusCode.PreconditionFailed,
                    JsonSerializer.Serialize(new { type = "notices-changed", title = "Notices changed since you read them", status = 412 }, JsonSerializerOptions.Web),
                    "application/problem+json");
                refused.Headers.ETag = EntityTagHeaderValue.Parse(current);
                return refused;
            }
            notices = sentNotices.ToArray();
            LastPublished = body;
            Publishes++;
            var written = new HttpResponseMessage(HttpStatusCode.NoContent);
            written.Headers.ETag = EntityTagHeaderValue.Parse(Tag(Body(notices)));
            return written;
        }
    }

    private HttpResponseMessage Read()
    {
        var body = Body(Notices);
        var response = Json(HttpStatusCode.OK, body, "application/json");
        response.Headers.ETag = EntityTagHeaderValue.Parse(Tag(body));
        return response;
    }

    private static string Body(IReadOnlyList<Notice> notices) => JsonSerializer.Serialize(new NoticeDocument(notices), JsonSerializerOptions.Web);

    private static string Tag(string body) => $"\"{Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(body)))}\"";

    private static HttpResponseMessage Problem(string detail) =>
        Json(HttpStatusCode.BadRequest, JsonSerializer.Serialize(new { detail }, JsonSerializerOptions.Web), "application/problem+json");

    private static HttpResponseMessage Json(HttpStatusCode status, string body, string mediaType) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, mediaType) };
}
