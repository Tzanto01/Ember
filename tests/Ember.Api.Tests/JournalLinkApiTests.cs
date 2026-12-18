using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace Ember.Api.Tests;

/// <summary>Linking a new device to the private journal with a QR code (contract "Device link").</summary>
public class JournalLinkApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static string B64(int bytes, byte first = 4)
    {
        var value = Enumerable.Repeat((byte)7, bytes).ToArray();
        value[0] = first;
        return Convert.ToBase64String(value);
    }

    private static readonly string PublicKey = B64(65);
    private static readonly object Key = new { iv = B64(12), ct = B64(48) };

    private static object KeyBody() => new
    {
        passphrase = new { salt = B64(16), iterations = 600_000, iv = B64(12), wrapped = B64(48) },
        recovery = new { salt = B64(16), iv = B64(12), wrapped = B64(48) },
        password = ApiClient.Passphrase,
    };

    private async Task<ApiClient> WithJournalKeyAsync()
    {
        var user = await Host.SignedInAsync();
        await (await user.Put("/api/me/journal-key", KeyBody())).Expect(HttpStatusCode.OK);
        return user;
    }

    private async Task<ApiClient> OtherSessionAsync(ApiClient user)
    {
        var session = Host.NewClient();
        session.Email = user.Email;
        await session.LoginAsync();
        return session;
    }

    private static async Task<string> CreateAsync(ApiClient user)
        => (await (await user.Post("/api/me/journal-link", new { })).ExpectJson()).GetProperty("id").GetString()!;

    private static Task<HttpResponseMessage> Offer(ApiClient user, string id, string? publicKey = null)
        => user.Post($"/api/me/journal-link/{id}/offer", new { publicKey = publicKey ?? PublicKey });

    private static async Task ExpectFieldError(HttpResponseMessage response, string field)
        => (await response.ExpectProblem(HttpStatusCode.BadRequest, "validation")).GetProperty("errors").Has(field).Should().BeTrue();

    [DockerFact]
    public async Task The_key_travels_from_the_offering_session_to_the_creator_only_and_delete_ends_the_link()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);

        var created = await (await newDevice.Post("/api/me/journal-link", new { })).ExpectJson();
        var id = created.GetProperty("id").GetString()!;
        id.Should().MatchRegex("^[A-Za-z0-9_-]{22}$");
        created.GetProperty("expiresAt").GetDateTimeOffset().Should().Be(Host.Time.GetUtcNow().AddMinutes(5));

        var waiting = await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectJson();
        waiting.GetProperty("offer").ValueKind.Should().Be(JsonValueKind.Null);
        waiting.GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);

        var offered = await (await Offer(phone, id)).ExpectJson();
        offered.GetProperty("offer").GetProperty("publicKey").GetString().Should().Be(PublicKey);
        offered.GetProperty("expiresAt").GetDateTimeOffset().Should().Be(created.GetProperty("expiresAt").GetDateTimeOffset());
        (await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectJson())
            .GetProperty("offer").GetProperty("publicKey").GetString().Should().Be(PublicKey);

        var sent = await (await phone.Post($"/api/me/journal-link/{id}/key", Key)).ExpectJson();
        sent.GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);
        (await (await phone.Get($"/api/me/journal-link/{id}")).ExpectJson()).GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);
        var key = (await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectJson()).GetProperty("key");
        key.GetProperty("iv").GetString().Should().Be(B64(12));
        key.GetProperty("ct").GetString().Should().Be(B64(48));

        await (await newDevice.Delete($"/api/me/journal-link/{id}")).Expect(HttpStatusCode.NoContent);
        await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await phone.Delete($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task Either_session_of_the_user_may_cancel_the_link()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await (await phone.Delete($"/api/me/journal-link/{id}")).Expect(HttpStatusCode.NoContent);

        await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task Create_needs_a_journal_key_that_is_not_turning_off_and_turning_off_ends_a_live_link()
    {
        var plain = await Host.SignedInAsync();
        await (await plain.Post("/api/me/journal-link", new { })).ExpectProblem(HttpStatusCode.NotFound, "not_found");

        var user = await WithJournalKeyAsync();
        var id = await CreateAsync(user);
        await (await user.Post("/api/me/journal-key/turn-off", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.OK);

        await (await user.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await user.Post("/api/me/journal-link", new { })).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task Another_users_link_is_not_found_on_every_endpoint_and_stays_untouched()
    {
        var owner = await WithJournalKeyAsync();
        var stranger = await WithJournalKeyAsync();
        await CreateAsync(stranger);
        var id = await CreateAsync(owner);

        await (await stranger.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Offer(stranger, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await stranger.Post($"/api/me/journal-link/{id}/key", Key)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await stranger.Delete($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");

        (await (await owner.Get($"/api/me/journal-link/{id}")).ExpectJson()).GetProperty("offer").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [DockerFact]
    public async Task Only_one_other_session_may_offer_even_when_two_offer_at_once()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var tablet = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await (await Offer(newDevice, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        var answers = await Task.WhenAll(Offer(phone, id, B64(65, 4)), Offer(tablet, id, PublicKey));
        answers.Select(a => a.StatusCode).Should().BeEquivalentTo([HttpStatusCode.OK, HttpStatusCode.Conflict]);
        await (await Offer(phone, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
    }

    [DockerFact]
    public async Task The_key_needs_an_offer_comes_only_from_the_offering_session_and_only_once()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var tablet = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await (await phone.Post($"/api/me/journal-link/{id}/key", Key)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);
        await (await tablet.Post($"/api/me/journal-link/{id}/key", Key)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await newDevice.Post($"/api/me/journal-link/{id}/key", Key)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectJson()).GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);

        await (await phone.Post($"/api/me/journal-link/{id}/key", Key)).Expect(HttpStatusCode.OK);
        await (await phone.Post($"/api/me/journal-link/{id}/key", new { iv = B64(12, 9), ct = B64(48, 9) }))
            .ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectJson())
            .GetProperty("key").GetProperty("iv").GetString().Should().Be(B64(12));
    }

    [DockerFact]
    public async Task Offer_and_key_sizes_are_checked()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await ExpectFieldError(await Offer(phone, id, B64(64)), "publicKey");
        await ExpectFieldError(await Offer(phone, id, B64(65, first: 2)), "publicKey");
        await ExpectFieldError(await Offer(phone, id, new string('!', 88)), "publicKey");
        await ExpectFieldError(await phone.Post($"/api/me/journal-link/{id}/offer", new { }), "publicKey");
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);

        await ExpectFieldError(await phone.Post($"/api/me/journal-link/{id}/key", new { iv = B64(11), ct = B64(48) }), "iv");
        await ExpectFieldError(await phone.Post($"/api/me/journal-link/{id}/key", new { iv = B64(12), ct = B64(47) }), "ct");
        await ExpectFieldError(await phone.Post($"/api/me/journal-link/{id}/key", new { iv = "not base64!!", ct = B64(48) }), "iv");
        await (await phone.Post($"/api/me/journal-link/{id}/key", Key)).Expect(HttpStatusCode.OK);
    }

    [DockerFact]
    public async Task A_link_ends_five_minutes_after_it_was_made()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        Host.Time.Advance(TimeSpan.FromMinutes(5) - TimeSpan.FromSeconds(1));
        await (await newDevice.Get($"/api/me/journal-link/{id}")).Expect(HttpStatusCode.OK);

        Host.Time.Advance(TimeSpan.FromSeconds(1));
        await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Offer(phone, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task A_new_link_replaces_the_users_previous_one()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var first = await CreateAsync(newDevice);

        var second = await CreateAsync(phone);

        second.Should().NotBe(first);
        await (await newDevice.Get($"/api/me/journal-link/{first}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Offer(newDevice, second)).Expect(HttpStatusCode.OK);
    }
}
