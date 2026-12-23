using System.Net;
using System.Text.Json;

namespace Ember.Api.Tests.Contract;

/// <summary>Journal notes, habit notes, moods, the private-journal key (plaintext and encrypted forms), "What helps me" and stats.</summary>
[ContractArea("journal")]
public class JournalContractTests(PostgresFixture postgres) : ContractTestBase(postgres)
{
    private const string DayNotes = "/api/day-notes";
    private const string DayNote = "/api/day-notes/{date}";
    private const string HabitNotes = "/api/habit-notes";
    private const string HabitNote = "/api/habits/{id:guid}/notes/{date}";
    private const string Moods = "/api/moods";
    private const string Mood = "/api/moods/{id:guid}";
    private const string JournalKey = "/api/me/journal-key";
    private const string Helps = "/api/me/helps";
    private const string Wrong = "wrong-long-passphrase";

    private sealed record KeyBody(object Passphrase, object Recovery, string? Password, int? IfVersion);

    private sealed record TurnOffBody(string? Password);

    private sealed record DeleteKeyBody(string? Password, bool DiscardEncrypted);

    private static string B64(int bytes) => Convert.ToBase64String(Enumerable.Repeat((byte)7, bytes).ToArray());

    private static object Blob(int ct = 32) => new { v = 1, iv = B64(12), ct = B64(ct) };

    private static KeyBody Key(string? secret = ApiClient.Passphrase, int? ifVersion = null, int iterations = 600_000) => new(
        new { salt = B64(16), iterations, iv = B64(12), wrapped = B64(48) },
        new { salt = B64(16), iv = B64(12), wrapped = B64(48) },
        secret, ifVersion);

    private string Url(string template, int daysAgo) => template.Replace("{date}", Host.Today.AddDays(-daysAgo).Iso());

    private static async Task<Guid> IdOf(HttpResponseMessage response)
        => (await response.ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetGuid();

    [DockerFact]
    public async Task Journal_exchanges_match_the_golden()
    {
        var user = await Host.SignedInAsync();
        var habit = (await user.CreateHabitAsync("Water")).GetProperty("id").GetGuid();
        Host.Time.Advance(TimeSpan.FromDays(3));

        await Stats(user, habit);
        var mood = await Plaintext(user, habit);
        await Encrypted(user, habit, mood);
        await Helps_(user);
        await DeviceLink();
        await PillSlotText();
        await ImportEncrypted();
        Verify();
    }

    private async Task Stats(ApiClient user, Guid habit)
    {
        await Rec("stats.weekly.no-checkins", "/api/stats/weekly", user.Get("/api/stats/weekly"));
        await user.Put($"/api/habits/{habit}/days/{Host.Today.AddDays(-1).Iso()}", new { completed = true });
        await Rec("stats.weekly.ok", "/api/stats/weekly", user.Get("/api/stats/weekly"));
        await Rec("stats.weekly.unauthenticated", "/api/stats/weekly", Host.NewClient().Get("/api/stats/weekly"));
        await Rec("stats.days.ok", "/api/stats/days", user.Get("/api/stats/days"));
        await Rec("stats.days.range", "/api/stats/days", user.Get($"/api/stats/days?from={Host.Today.AddDays(-2).Iso()}&to={Host.Today.Iso()}"));
        await Rec("stats.days.bad-date", "/api/stats/days", user.Get("/api/stats/days?from=lately"));
        await Rec("stats.days.future", "/api/stats/days", user.Get($"/api/stats/days?to={Host.Today.AddDays(1).Iso()}"));
        await Rec("stats.days.inverted", "/api/stats/days", user.Get($"/api/stats/days?from={Host.Today.Iso()}&to={Host.Today.AddDays(-1).Iso()}"));
        await Rec("stats.days.too-long", "/api/stats/days", user.Get($"/api/stats/days?from={Host.Today.AddDays(-500).Iso()}"));
    }

    private async Task<Guid> Plaintext(ApiClient user, Guid habit)
    {
        await Rec("day-notes.get.empty", DayNotes, user.Get(DayNotes));
        await Rec("moods.get.empty", Moods, user.Get(Moods));
        var mood = await IdOf(await Rec("mood.post.ok", Moods, user.Post(Moods, new { label = "Proud", emoji = "\U0001F31F" })));
        await Rec("mood.post.label-only", Moods, user.Post(Moods, new { label = "Calm" }));
        await Rec("mood.post.archived", Moods, user.Post(Moods, new { label = "Old", archived = true }));
        await Rec("mood.post.invalid", Moods, user.Post(Moods, new { label = "", emoji = "abc" }));
        await Rec("mood.post.encrypted-without-key", Moods, user.Post(Moods, new { encrypted = Blob() }));

        await Rec("day-note.put.text-and-mood", DayNote, user.Put(Url(DayNote, 1), new { text = "  Good walk  ", mood = "good" }));
        await Rec("day-note.put.custom-mood", DayNote, user.Put(Url(DayNote, 2), new { mood = $"custom:{mood}" }));
        await Rec("day-note.put.today", DayNote, user.Put(Url(DayNote, 0), new { text = "Today" }));
        await Rec("day-note.put.empty", DayNote, user.Put(Url(DayNote, 3), new { }));
        await Rec("day-note.put.invalid", DayNote, user.Put(Url(DayNote, 1), new { text = new string('a', 2001), mood = "ecstatic" }));
        await Rec("day-note.put.encrypted-without-key", DayNote, user.Put(Url(DayNote, 1), new { encrypted = Blob() }));
        await Rec("day-note.put.bad-date", DayNote, user.Put("/api/day-notes/yesterday", new { text = "x" }));
        await Rec("day-note.put.in-future", DayNote, user.Put($"{DayNotes}/{Host.Today.AddDays(1).Iso()}", new { text = "x" }));
        await Rec("day-note.put.before-start", DayNote, user.Put(Url(DayNote, 30), new { text = "x" }));
        await Rec("day-notes.get.ok", DayNotes, user.Get(DayNotes));
        await Rec("day-notes.get.range", DayNotes, user.Get($"{DayNotes}?from={Host.Today.AddDays(-1).Iso()}&to={Host.Today.AddDays(-1).Iso()}"));
        await Rec("day-notes.get.bad-date", DayNotes, user.Get($"{DayNotes}?from=soon"));
        await Rec("day-notes.get.inverted", DayNotes, user.Get($"{DayNotes}?from={Host.Today.Iso()}&to={Host.Today.AddDays(-1).Iso()}"));
        await Rec("day-notes.get.too-long", DayNotes, user.Get($"{DayNotes}?from={Host.Today.AddDays(-400).Iso()}"));
        await Rec("day-note.delete.ok", DayNote, user.Delete(Url(DayNote, 3)));
        await Rec("day-note.delete.bad-date", DayNote, user.Delete("/api/day-notes/yesterday"));

        await Rec("habit-notes.get.empty", HabitNotes, user.Get(HabitNotes));
        await Rec("habit-note.put.ok", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.AddDays(-1).Iso()}", new { text = "  Felt easy  " }));
        await Rec("habit-note.put.missing-text", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.Iso()}", new { }));
        await Rec("habit-note.put.too-long", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.Iso()}", new { text = new string('a', 281) }));
        await Rec("habit-note.put.not-found", HabitNote, user.Put($"/api/habits/{Missing}/notes/{Host.Today.Iso()}", new { text = "x" }));
        await Rec("habit-note.put.bad-date", HabitNote, user.Put($"/api/habits/{habit}/notes/yesterday", new { text = "x" }));
        await Rec("habit-note.put.in-future", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.AddDays(1).Iso()}", new { text = "x" }));
        await Rec("habit-note.put.before-start", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.AddDays(-30).Iso()}", new { text = "x" }));
        await Rec("habit-notes.get.ok", HabitNotes, user.Get(HabitNotes));
        await Rec("habit-notes.get.filtered", HabitNotes, user.Get($"{HabitNotes}?habitId={habit}"));
        await Rec("habit-notes.get.bad-date", HabitNotes, user.Get($"{HabitNotes}?to=soon"));
        await Rec("habit-note.delete.ok", HabitNote, user.Delete($"/api/habits/{habit}/notes/{Host.Today.AddDays(-1).Iso()}"));
        await Rec("habit-note.delete.again", HabitNote, user.Delete($"/api/habits/{habit}/notes/{Host.Today.AddDays(-1).Iso()}"));
        await Rec("habit-note.put.again", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.AddDays(-1).Iso()}", new { text = "Back again" }));

        await Rec("moods.get.ok", Moods, user.Get(Moods));
        await Rec("mood.patch.label", Mood, user.Patch($"{Moods}/{mood}", new { label = "Very proud" }));
        await Rec("mood.patch.clear-emoji", Mood, user.Patch($"{Moods}/{mood}", new { emoji = (string?)null }));
        await Rec("mood.patch.archive", Mood, user.Patch($"{Moods}/{mood}", new { archived = true }));
        await Rec("mood.patch.invalid", Mood, user.Patch($"{Moods}/{mood}", new { label = new string('x', 25), emoji = "no" }));
        await Rec("mood.patch.not-an-object", Mood, user.Patch($"{Moods}/{mood}", new[] { 1 }));
        await Rec("mood.patch.not-found", Mood, user.Patch($"{Moods}/{Missing}", new { label = "x" }));
        await Rec("mood.patch.restore", Mood, user.Patch($"{Moods}/{mood}", new { archived = false }));

        var full = await Host.SignedInAsync();
        for (var i = 0; i < 20; i++) await full.Post(Moods, new { label = $"Mood {i}" });
        await Rec("mood.post.limit", Moods, full.Post(Moods, new { label = "One too many" }));
        await Rec("mood.patch.limit", Mood, full.Patch($"{Moods}/{await IdOf(await full.Post(Moods, new { label = "Archived", archived = true }))}", new { archived = false }));

        var withdrawn = await Host.SignedInAsync();
        await withdrawn.CreateHabitAsync("Water");
        Host.Time.Advance(TimeSpan.FromDays(1));
        await withdrawn.Post("/api/me/consent/withdraw");
        await Rec("day-note.put.consent-required", DayNote, withdrawn.Put(Url(DayNote, 0), new { text = "x" }));
        await Rec("habit-note.put.consent-required", HabitNote, withdrawn.Put($"/api/habits/{Missing}/notes/{Host.Today.Iso()}", new { text = "x" }));
        await Rec("mood.post.consent-required", Moods, withdrawn.Post(Moods, new { label = "x" }));
        await Rec("mood.patch.consent-required", Mood, withdrawn.Patch($"{Moods}/{Missing}", new { label = "x" }));
        await Rec("day-notes.get.no-consent", DayNotes, withdrawn.Get(DayNotes));
        await Rec("unauthenticated.day-notes", DayNotes, Host.NewClient().Get(DayNotes));
        await Rec("unauthenticated.moods", Moods, Host.NewClient().Get(Moods));
        return mood;
    }

    private async Task Encrypted(ApiClient user, Guid habit, Guid plainMood)
    {
        await Rec("journal-key.get.none", JournalKey, user.Get(JournalKey));
        await Rec("journal-key.put.invalid", JournalKey, user.Put(JournalKey, Key(iterations: 1000)));
        await Rec("journal-key.put.wrong-password", JournalKey, user.Put(JournalKey, Key(Wrong)));
        await Rec("journal-key.turn-off.none", JournalKey + "/turn-off", user.Post($"{JournalKey}/turn-off", new TurnOffBody(ApiClient.Passphrase)));
        await Rec("journal-key.put.ok", JournalKey, user.Put(JournalKey, Key()));
        await Rec("journal-key.put.stale", JournalKey, user.Put(JournalKey, Key(ifVersion: 7)));
        await Rec("journal-key.put.replace", JournalKey, user.Put(JournalKey, Key(ifVersion: 1)));
        await Rec("journal-key.get.ok", JournalKey, user.Get(JournalKey));
        await Rec("me.journal-on", "/api/me", user.Get("/api/me"));

        await Rec("day-note.put.plaintext-while-on", DayNote, user.Put(Url(DayNote, 1), new { text = "plain" }));
        await Rec("day-note.put.mixed", DayNote, user.Put(Url(DayNote, 1), new { text = "plain", encrypted = Blob() }));
        await Rec("day-note.put.bad-blob", DayNote, user.Put(Url(DayNote, 1), new { encrypted = new { v = 2, iv = "x", ct = "y" } }));
        await Rec("day-note.put.encrypted", DayNote, user.Put(Url(DayNote, 1), new { encrypted = Blob() }));
        await Rec("day-notes.get.mixed", DayNotes, user.Get(DayNotes));
        await Rec("habit-note.put.plaintext-while-on", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.Iso()}", new { text = "plain" }));
        await Rec("habit-note.put.bad-blob", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.Iso()}", new { encrypted = new { v = 1, iv = B64(12), ct = B64(3075) } }));
        await Rec("habit-note.put.encrypted", HabitNote, user.Put($"/api/habits/{habit}/notes/{Host.Today.Iso()}", new { encrypted = Blob() }));
        await Rec("habit-notes.get.mixed", HabitNotes, user.Get(HabitNotes));
        await Rec("mood.post.plaintext-while-on", Moods, user.Post(Moods, new { label = "plain" }));
        var secret = await IdOf(await Rec("mood.post.encrypted", Moods, user.Post(Moods, new { encrypted = Blob() })));
        await Rec("mood.patch.encrypted", Mood, user.Patch($"{Moods}/{secret}", new { encrypted = Blob(), archived = true }));
        await Rec("mood.patch.plaintext-on-encrypted", Mood, user.Patch($"{Moods}/{secret}", new { label = "plain" }));
        await Rec("moods.get.mixed", Moods, user.Get(Moods));

        await Rec("journal-key.turn-off.no-body", JournalKey + "/turn-off", user.Post($"{JournalKey}/turn-off"));
        await Rec("journal-key.turn-off.wrong-password", JournalKey + "/turn-off", user.Post($"{JournalKey}/turn-off", new TurnOffBody(Wrong)));
        await Rec("journal-key.turn-off.ok", JournalKey + "/turn-off", user.Post($"{JournalKey}/turn-off", new TurnOffBody(ApiClient.Passphrase)));
        await Rec("me.journal-turning-off", "/api/me", user.Get("/api/me"));
        await Rec("day-note.put.plaintext-while-turning-off", DayNote, user.Put(Url(DayNote, 2), new { text = "plain again" }));
        await Rec("journal-key.delete.wrong-password", JournalKey, user.Send(HttpMethod.Delete, JournalKey, new DeleteKeyBody(Wrong, false)));
        await Rec("journal-key.delete.no-body", JournalKey, user.Delete(JournalKey));
        await Rec("journal-key.delete.encrypted-left", JournalKey, user.Send(HttpMethod.Delete, JournalKey, new DeleteKeyBody(ApiClient.Passphrase, false)));
        await Rec("journal-key.delete.discard", JournalKey, user.Send(HttpMethod.Delete, JournalKey, new DeleteKeyBody(ApiClient.Passphrase, true)));
        await Rec("journal-key.get.gone", JournalKey, user.Get(JournalKey));
        await Rec("journal-key.turn-off.again", JournalKey + "/turn-off", user.Post($"{JournalKey}/turn-off", new TurnOffBody(ApiClient.Passphrase)));
        await Rec("mood.patch.after-discard", Mood, user.Patch($"{Moods}/{plainMood}", new { label = "Plain again" }));
    }

    private async Task Helps_(ApiClient user)
    {
        await Rec("helps.get.none", Helps, user.Get(Helps));
        await Rec("helps.put.journal-off", Helps, user.Put(Helps, new { encrypted = "ciphertext", version = 0 }));
        var items = new object[]
        {
            new { id = "a1", text = "  A walk outside  ", practiceId = "breathing", addedAt = "2026-12-01T10:00:00Z" },
            new { id = "b2", text = "Tea", addedAt = "2026-12-02T08:30:00Z" },
        };
        await Rec("helps.put.items.ok", Helps, user.Put(Helps, new { items, version = 0 }));
        await Rec("helps.get.items", Helps, user.Get(Helps));
        await Rec("helps.put.items.invalid", Helps, user.Put(Helps, new
        {
            items = new object[] { new { id = "a1", text = "", addedAt = "2026-12-01T10:00:00" }, new { id = "a1", text = "Tea", practiceId = "" } },
            version = 1,
        }));
        await Rec("helps.put.both-forms", Helps, user.Put(Helps, new { encrypted = "ciphertext", items, version = 1 }));
        await (await user.Delete(Helps)).Expect(HttpStatusCode.NoContent);
        await (await user.Put(JournalKey, Key())).Expect(HttpStatusCode.OK);
        await Rec("helps.put.items.journal-on", Helps, user.Put(Helps, new { items, version = 0 }));
        await Rec("helps.put.ok", Helps, user.Put(Helps, new { encrypted = "ciphertext", version = 0 }));
        await Rec("helps.put.stale", Helps, user.Put(Helps, new { encrypted = "newer", version = 0 }));
        await Rec("helps.put.invalid", Helps, user.Put(Helps, new { encrypted = "", version = -1 }));
        await Rec("helps.put.missing-fields", Helps, user.Put(Helps, new { }));
        await Rec("helps.get.ok", Helps, user.Get(Helps));
        await Rec("helps.delete.ok", Helps, user.Delete(Helps));
        await Rec("helps.delete.again", Helps, user.Delete(Helps));
        await Rec("helps.unauthenticated", Helps, Host.NewClient().Get(Helps));

        var withoutConsent = await Host.SignedInAsync(consent: false);
        await Rec("helps.put.consent-required", Helps, withoutConsent.Put(Helps, new { encrypted = "x", version = 0 }));
    }

    private const string JournalLinks = "/api/me/journal-link";
    private const string JournalLink = "/api/me/journal-link/{id}";
    private const string JournalLinkOffer = "/api/me/journal-link/{id}/offer";
    private const string JournalLinkReveal = "/api/me/journal-link/{id}/reveal";
    private const string JournalLinkKey = "/api/me/journal-link/{id}/key";

    private async Task DeviceLink()
    {
        var newDevice = await Host.SignedInAsync();
        await Rec("journal-link.post.journal-off", JournalLinks, newDevice.Post(JournalLinks, new { }));
        await (await newDevice.Put(JournalKey, Key())).Expect(HttpStatusCode.OK);
        var phone = Host.NewClient();
        phone.Email = newDevice.Email;
        await phone.LoginAsync();
        var publicKey = Convert.ToBase64String([4, .. Enumerable.Repeat((byte)7, 64)]);

        var created = await Rec("journal-link.post.ok", JournalLinks, newDevice.Post(JournalLinks, new { }));
        var url = $"{JournalLinks}/{(await created.ExpectJson()).GetProperty("id").GetString()}";
        await Rec("journal-link.get.waiting", JournalLink, newDevice.Get(url));
        await Rec("journal-link.key.no-offer", JournalLinkKey, phone.Post($"{url}/key", new { iv = B64(12), ct = B64(48) }));
        await Rec("journal-link.reveal.no-offer", JournalLinkReveal, newDevice.Post($"{url}/reveal", new { publicKey }));
        await Rec("journal-link.offer.invalid", JournalLinkOffer, phone.Post($"{url}/offer", new { publicKey = B64(64) }));
        await Rec("journal-link.offer.own-link", JournalLinkOffer, newDevice.Post($"{url}/offer", new { publicKey }));
        await Rec("journal-link.offer.ok", JournalLinkOffer, phone.Post($"{url}/offer", new { publicKey }));
        await Rec("journal-link.offer.again", JournalLinkOffer, phone.Post($"{url}/offer", new { publicKey }));
        await Rec("journal-link.key.not-revealed", JournalLinkKey, phone.Post($"{url}/key", new { iv = B64(12), ct = B64(48) }));
        await Rec("journal-link.reveal.invalid", JournalLinkReveal, newDevice.Post($"{url}/reveal", new { publicKey = B64(64) }));
        await Rec("journal-link.reveal.not-creator", JournalLinkReveal, phone.Post($"{url}/reveal", new { publicKey }));
        await Rec("journal-link.reveal.ok", JournalLinkReveal, newDevice.Post($"{url}/reveal", new { publicKey }));
        await Rec("journal-link.reveal.again", JournalLinkReveal, newDevice.Post($"{url}/reveal", new { publicKey }));
        await Rec("journal-link.key.invalid", JournalLinkKey, phone.Post($"{url}/key", new { iv = B64(11), ct = "" }));
        await Rec("journal-link.key.not-offerer", JournalLinkKey, newDevice.Post($"{url}/key", new { iv = B64(12), ct = B64(48) }));
        await Rec("journal-link.key.ok", JournalLinkKey, phone.Post($"{url}/key", new { iv = B64(12), ct = B64(48) }));
        await Rec("journal-link.key.again", JournalLinkKey, phone.Post($"{url}/key", new { iv = B64(12), ct = B64(48) }));
        await Rec("journal-link.get.offerer", JournalLink, phone.Get(url));
        await Rec("journal-link.get.creator", JournalLink, newDevice.Get(url));
        await Rec("journal-link.delete.ok", JournalLink, newDevice.Delete(url));
        await Rec("journal-link.delete.gone", JournalLink, newDevice.Delete(url));
        await Rec("journal-link.get.gone", JournalLink, phone.Get(url));
        await Rec("journal-link.offer.gone", JournalLinkOffer, phone.Post($"{url}/offer", new { publicKey }));
        await Rec("journal-link.key.gone", JournalLinkKey, phone.Post($"{url}/key", new { iv = B64(12), ct = B64(48) }));
    }

    private const string PillsHabit = "/api/habits/{id:guid}";
    private const string PillSlotTextRoute = "/api/habits/{id:guid}/pill-slot-text";

    private async Task PillSlotText()
    {
        var user = await Host.SignedInAsync();
        var habit = await IdOf(await user.Post("/api/habits", new
        {
            name = "Vitamins", frequency = "daily", picture = "pills", timesPerDay = 2,
            pillSlots = new object[] { new { name = "Morning", note = "Vitamin D", time = "08:00" }, new { name = "Evening", time = "20:00" } },
        }));
        var url = $"/api/habits/{habit}";
        var was = new[] { new { name = "Morning", note = "Vitamin D" }, new { name = "Evening", note = "" } };

        await Rec("pill-slot-text.post.journal-off", PillSlotTextRoute, user.Post($"{url}/pill-slot-text", new { pillSlotText = Blob(), pillSlotsWas = was }));
        await Rec("journal-key.put.no-passphrase", JournalKey, user.Put(JournalKey, new
        {
            recovery = new { salt = B64(16), iv = B64(12), wrapped = B64(48) }, password = ApiClient.Passphrase,
        }));
        await Rec("journal-key.get.no-passphrase", JournalKey, user.Get(JournalKey));
        await Rec("me.pill-slot-text-unsealed", "/api/me", user.Get("/api/me"));
        await Rec("habit.patch.plaintext-slot-text-while-on", PillsHabit, user.Patch(url, new { pillSlots = new[] { new { name = "Breakfast" } } }));
        await Rec("habit.patch.times-only-keeps-slot-text", PillsHabit, user.Patch(url, new { pillSlots = new[] { new { time = "07:00" }, new { time = "21:00" } } }));
        await Rec("pill-slot-text.post.stale", PillSlotTextRoute, user.Post($"{url}/pill-slot-text", new { pillSlotText = Blob(), pillSlotsWas = new[] { new { name = "Morning" } } }));
        await Rec("pill-slot-text.post.missing-fields", PillSlotTextRoute, user.Post($"{url}/pill-slot-text", new { }));
        await Rec("pill-slot-text.post.not-found", PillSlotTextRoute, user.Post($"/api/habits/{Missing}/pill-slot-text", new { pillSlotText = Blob(), pillSlotsWas = was }));
        await Rec("pill-slot-text.post.ok", PillSlotTextRoute, user.Post($"{url}/pill-slot-text", new { pillSlotText = Blob(), pillSlotsWas = was }));
        await Rec("pill-slot-text.post.again", PillSlotTextRoute, user.Post($"{url}/pill-slot-text", new { pillSlotText = Blob(), pillSlotsWas = was }));
        await Rec("me.pill-slot-text-sealed", "/api/me", user.Get("/api/me"));
        await Rec("habit.patch.slot-text-sealed", PillsHabit, user.Patch(url, new { pillSlots = new[] { new { time = "08:00" }, new { time = "20:00" } }, pillSlotText = Blob(48) }));
        await Rec("habit.patch.slot-text-and-plaintext", PillsHabit, user.Patch(url, new { pillSlots = new[] { new { name = "Morning" } }, pillSlotText = Blob() }));
        await Rec("habit.patch.slot-text-removed", PillsHabit, user.Patch(url, new { pillSlotText = (object?)null }));
        await Rec("habit.post.slot-text-sealed", "/api/habits", user.Post("/api/habits", new
        {
            name = "Evening pills", frequency = "daily", picture = "pills", pillSlots = new[] { new { time = "21:00" } }, pillSlotText = Blob(),
        }));
    }

    private async Task ImportEncrypted()
    {
        var source = await Host.SignedInAsync();
        await (await source.Put(JournalKey, Key())).Expect(HttpStatusCode.OK);
        var habit = await IdOf(await source.Post("/api/habits", new { name = "Water", frequency = "daily" }));
        await IdOf(await source.Post(Moods, new { encrypted = Blob() }));
        await (await source.Put(Url(DayNote, 0), new { encrypted = Blob() })).Expect(HttpStatusCode.OK);
        await (await source.Put($"/api/habits/{habit}/notes/{Host.Today.Iso()}", new { encrypted = Blob() })).Expect(HttpStatusCode.OK);
        var document = JsonElement.Parse(await (await source.Get("/api/me/export")).Expect(HttpStatusCode.OK));
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);

        var user = await Host.SignedInAsync();
        await (await user.Put(JournalKey, Key())).Expect(HttpStatusCode.OK);
        await Rec("import.encrypted.ok", "/api/me/import", user.Post("/api/me/import", document));
        await Rec("export.encrypted.ok", "/api/me/export", user.Get("/api/me/export"));
    }
}
