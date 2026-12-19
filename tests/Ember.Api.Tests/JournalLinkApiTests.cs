using System.Net;
using System.Text.Json;
using FluentAssertions;

namespace Ember.Api.Tests;

/// <summary>Linking a new device to the private journal with a QR code (contract "Device link").</summary>
public class JournalLinkApiTests(PostgresFixture postgres) : ApiTestBase(postgres)
{
    private static string B64(int bytes, byte first = 4, byte fill = 7)
    {
        var value = Enumerable.Repeat(fill, bytes).ToArray();
        value[0] = first;
        return Convert.ToBase64String(value);
    }

    private static readonly string OfferKey = B64(65);
    private static readonly string RevealKey = B64(65, fill: 9);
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
        => user.Post($"/api/me/journal-link/{id}/offer", new { publicKey = publicKey ?? OfferKey });

    private static Task<HttpResponseMessage> Reveal(ApiClient user, string id, string? publicKey = null)
        => user.Post($"/api/me/journal-link/{id}/reveal", new { publicKey = publicKey ?? RevealKey });

    private static Task<HttpResponseMessage> PostKey(ApiClient user, string id, object? body = null)
        => user.Post($"/api/me/journal-link/{id}/key", body ?? Key);

    private static async Task<JsonElement> LinkAsync(ApiClient user, string id)
        => await (await user.Get($"/api/me/journal-link/{id}")).ExpectJson();

    private static async Task ExpectFieldError(HttpResponseMessage response, string field)
        => (await response.ExpectProblem(HttpStatusCode.BadRequest, "validation")).GetProperty("errors").Has(field).Should().BeTrue();

    /// <summary>A link offered by <c>phone</c> and revealed by <c>newDevice</c>, ready for the key.</summary>
    private async Task<(ApiClient NewDevice, ApiClient Phone, string Id)> RevealedAsync()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);
        await (await Reveal(newDevice, id)).Expect(HttpStatusCode.OK);
        return (newDevice, phone, id);
    }

    [DockerFact]
    public async Task The_keys_travel_offer_then_reveal_then_key_which_only_the_two_devices_read_and_delete_ends_the_link()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var bystander = await OtherSessionAsync(newDevice);

        var created = await (await newDevice.Post("/api/me/journal-link", new { })).ExpectJson();
        var id = created.GetProperty("id").GetString()!;
        id.Should().MatchRegex("^[A-Za-z0-9_-]{22}$");
        created.GetProperty("expiresAt").GetDateTimeOffset().Should().Be(Host.Time.GetUtcNow().AddMinutes(5));

        var waiting = await LinkAsync(newDevice, id);
        waiting.GetProperty("offer").ValueKind.Should().Be(JsonValueKind.Null);
        waiting.GetProperty("reveal").ValueKind.Should().Be(JsonValueKind.Null);
        waiting.GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);

        var offered = await (await Offer(phone, id)).ExpectJson();
        offered.GetProperty("offer").GetProperty("publicKey").GetString().Should().Be(OfferKey);
        offered.GetProperty("reveal").ValueKind.Should().Be(JsonValueKind.Null);
        offered.GetProperty("expiresAt").GetDateTimeOffset().Should().Be(created.GetProperty("expiresAt").GetDateTimeOffset());
        (await LinkAsync(newDevice, id)).GetProperty("offer").GetProperty("publicKey").GetString().Should().Be(OfferKey);

        var revealed = await (await Reveal(newDevice, id)).ExpectJson();
        revealed.GetProperty("reveal").GetProperty("publicKey").GetString().Should().Be(RevealKey);
        (await LinkAsync(phone, id)).GetProperty("reveal").GetProperty("publicKey").GetString().Should().Be(RevealKey);

        var sent = await (await PostKey(phone, id)).ExpectJson();
        sent.GetProperty("key").GetProperty("ct").GetString().Should().Be(B64(48));
        (await LinkAsync(phone, id)).GetProperty("key").GetProperty("ct").GetString().Should().Be(B64(48));
        (await LinkAsync(bystander, id)).GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);
        var key = (await LinkAsync(newDevice, id)).GetProperty("key");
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
    public async Task Deleting_the_journal_key_ends_a_live_link()
    {
        var user = await WithJournalKeyAsync();
        var id = await CreateAsync(user);

        await (await user.Send(HttpMethod.Delete, "/api/me/journal-key",
            new { password = ApiClient.Passphrase, discardEncrypted = true })).Expect(HttpStatusCode.NoContent);

        await (await user.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task Another_users_link_is_not_found_on_every_endpoint_and_stays_untouched()
    {
        var owner = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(owner);
        var stranger = await WithJournalKeyAsync();
        await CreateAsync(stranger);
        var id = await CreateAsync(owner);
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);

        await (await stranger.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Offer(stranger, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Reveal(stranger, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await PostKey(stranger, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await stranger.Delete($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");

        (await LinkAsync(owner, id)).GetProperty("reveal").ValueKind.Should().Be(JsonValueKind.Null);
        await (await Reveal(owner, id)).Expect(HttpStatusCode.OK);
    }

    [DockerFact]
    public async Task Only_one_other_session_may_offer_even_when_two_offer_at_once()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var tablet = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await (await Offer(newDevice, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");

        var answers = await Task.WhenAll(Offer(phone, id), Offer(tablet, id));
        answers.Select(a => a.StatusCode).Should().BeEquivalentTo([HttpStatusCode.OK, HttpStatusCode.Conflict]);
        await (await Offer(phone, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
    }

    [DockerFact]
    public async Task Only_the_creator_reveals_once_and_only_after_an_offer()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await (await Reveal(newDevice, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);
        await (await Reveal(phone, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await LinkAsync(newDevice, id)).GetProperty("reveal").ValueKind.Should().Be(JsonValueKind.Null);

        await (await Reveal(newDevice, id)).Expect(HttpStatusCode.OK);
        await (await Reveal(newDevice, id, B64(65, fill: 3))).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await LinkAsync(phone, id)).GetProperty("reveal").GetProperty("publicKey").GetString().Should().Be(RevealKey);
    }

    [DockerFact]
    public async Task The_key_needs_an_offer_and_a_reveal_comes_only_from_the_offering_session_and_only_once()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var tablet = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await (await PostKey(phone, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);
        await (await PostKey(phone, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await Reveal(newDevice, id)).Expect(HttpStatusCode.OK);
        await (await PostKey(tablet, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        await (await PostKey(newDevice, id)).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await LinkAsync(newDevice, id)).GetProperty("key").ValueKind.Should().Be(JsonValueKind.Null);

        await (await PostKey(phone, id)).Expect(HttpStatusCode.OK);
        await (await PostKey(phone, id, new { iv = B64(12, 9), ct = B64(48, 9) })).ExpectProblem(HttpStatusCode.Conflict, "conflict");
        (await LinkAsync(newDevice, id)).GetProperty("key").GetProperty("iv").GetString().Should().Be(B64(12));
    }

    [DockerFact]
    public async Task Public_key_and_key_sizes_are_checked()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);

        await ExpectFieldError(await Offer(phone, id, B64(64)), "publicKey");
        await ExpectFieldError(await Offer(phone, id, B64(65, first: 2)), "publicKey");
        await ExpectFieldError(await Offer(phone, id, new string('!', 88)), "publicKey");
        await ExpectFieldError(await phone.Post($"/api/me/journal-link/{id}/offer", new { }), "publicKey");
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);

        await ExpectFieldError(await Reveal(newDevice, id, B64(66)), "publicKey");
        await ExpectFieldError(await Reveal(newDevice, id, B64(65, first: 3)), "publicKey");
        await (await Reveal(newDevice, id)).Expect(HttpStatusCode.OK);

        await ExpectFieldError(await PostKey(phone, id, new { iv = B64(11), ct = B64(48) }), "iv");
        await ExpectFieldError(await PostKey(phone, id, new { iv = B64(12), ct = B64(47) }), "ct");
        await ExpectFieldError(await PostKey(phone, id, new { iv = "not base64!!", ct = B64(48) }), "iv");
        await (await PostKey(phone, id)).Expect(HttpStatusCode.OK);
    }

    [DockerFact]
    public async Task A_link_ends_five_minutes_after_it_was_made()
    {
        var newDevice = await WithJournalKeyAsync();
        var phone = await OtherSessionAsync(newDevice);
        var id = await CreateAsync(newDevice);
        await (await Offer(phone, id)).Expect(HttpStatusCode.OK);

        Host.Time.Advance(TimeSpan.FromMinutes(5) - TimeSpan.FromSeconds(1));
        await (await newDevice.Get($"/api/me/journal-link/{id}")).Expect(HttpStatusCode.OK);

        Host.Time.Advance(TimeSpan.FromSeconds(1));
        await (await newDevice.Get($"/api/me/journal-link/{id}")).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Reveal(newDevice, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
        await (await Offer(phone, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
    }

    [DockerFact]
    public async Task A_revealed_link_still_takes_no_key_after_it_expired()
    {
        var (_, phone, id) = await RevealedAsync();

        Host.Time.Advance(TimeSpan.FromMinutes(5));

        await (await PostKey(phone, id)).ExpectProblem(HttpStatusCode.NotFound, "not_found");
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
