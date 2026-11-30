using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Ember.Api.TestHost;
using Ember.Core.Models;
using Ember.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace Ember.Api.Tests.Contract;

/// <summary>The account itself: settings, consent, export, import, two-factor sign-in, deletion and merging a bot-only account.</summary>
[ContractArea("account")]
public class AccountContractTests(PostgresFixture postgres) : ContractTestBase(postgres)
{
    private const string Wrong = "wrong-long-passphrase";

    private sealed record CodeLogin(string Email, string Password, string? TwoFactorCode = null, string? TwoFactorRecoveryCode = null);

    private sealed record EnableBody(string? Code, string? Password);

    private sealed record DisableBody(string? Password);

    private sealed record DeleteBody(string? Password, string? Confirm);

    private static string B64(int bytes) => Convert.ToBase64String(Enumerable.Repeat((byte)7, bytes).ToArray());

    [DockerFact]
    public async Task Account_exchanges_match_the_golden()
    {
        await SettingsScenario();
        await Consent();
        await Export();
        await Import();
        await TwoFactor();
        await Merge();
        await Deletion();
        Verify();
    }

    private async Task SettingsScenario()
    {
        var user = await Host.SignedInAsync();
        var habit = (await user.CreateHabitAsync()).GetProperty("id").GetGuid();
        await Rec("me.get.ok", "/api/me", user.Get("/api/me"));
        await Rec("me.patch.ok", "/api/me", user.Patch("/api/me", new
        {
            timezone = "Europe/Berlin",
            graceDaysPerWeek = 2,
            theme = "tidepool",
            secondReminderMinutes = 30,
            showStreaks = false,
            language = "de",
            calmMode = true,
            offerHabitNote = false,
        }));
        await Rec("me.patch.invalid", "/api/me", user.Patch("/api/me", new { timezone = "Mars/Base", graceDaysPerWeek = 9, theme = "neon", secondReminderMinutes = 7, language = "fr" }));
        await Rec("me.patch.wrong-type", "/api/me", user.Patch("/api/me", new { graceDaysPerWeek = "many" }));
        await Rec("me.patch.not-an-object", "/api/me", user.Patch("/api/me", new[] { 1 }));
        await Rec("today-order.ok", "/api/me/today-order", user.Put("/api/me/today-order", new { order = new[] { $"h:{habit}" } }));
        await Rec("me.get.today-order", "/api/me", user.Get("/api/me"));
        await Rec("today-order.clear.ok", "/api/me/today-order", user.Put("/api/me/today-order", new { order = (string[]?)null }));
        await Rec("today-order.too-many", "/api/me/today-order", user.Put("/api/me/today-order", new { order = Enumerable.Range(0, 501).Select(i => $"habit:{i}") }));
        await Rec("tips.ok", "/api/me/tips/{id}", user.Put("/api/me/tips/routines"));
        await Rec("tips.unknown", "/api/me/tips/{id}", user.Put("/api/me/tips/nope"));
        await Rec("me.get.tips-and-order", "/api/me", user.Get("/api/me"));
        await Rec("dm-reminders.resume.no-content", "/api/me/dm-reminders/resume", user.Post("/api/me/dm-reminders/resume"));

        var bearer = await Host.BearerAsync();
        await Rec("widget-key.bearer.ok", "/api/me/widget-key", bearer.Post("/api/me/widget-key"));
        await Rec("widget-key.cookie.not-found", "/api/me/widget-key", user.Post("/api/me/widget-key"));
    }

    private async Task Consent()
    {
        var user = await Host.SignedInAsync(consent: false);
        await Rec("me.get.no-consent", "/api/me", user.Get("/api/me"));
        await Rec("consent.age-not-confirmed", "/api/me/consent", user.Post("/api/me/consent", new { policyVersion = ConsentService.CurrentConsentPolicyVersion, ageConfirmed = false }));
        await Rec("consent.old-policy", "/api/me/consent", user.Post("/api/me/consent", new { policyVersion = "2000-01-01", ageConfirmed = true }));
        await Rec("consent.habits.consent-required", "/api/habits", user.Post("/api/habits", new { name = "Water", frequency = "daily" }));
        await Rec("consent.decline.no-content", "/api/me/consent/decline", user.Post("/api/me/consent/decline"));
        await Rec("me.get.declined", "/api/me", user.Get("/api/me"));
        await Rec("consent.give.no-content", "/api/me/consent", user.Post("/api/me/consent", new { policyVersion = ConsentService.CurrentConsentPolicyVersion, ageConfirmed = true }));

        await user.CreateHabitAsync("Water");
        await Rec("consent.withdraw.no-content", "/api/me/consent/withdraw", user.Post("/api/me/consent/withdraw"));
        await Rec("me.get.consent-withdrawn", "/api/me", user.Get("/api/me"));
    }

    private async Task Export()
    {
        var user = await Host.SignedInAsync();
        await Rec("export.json.empty", "/api/me/export", user.Get("/api/me/export"));
        await Rec("export.bad-format", "/api/me/export", user.Get("/api/me/export?format=xml"));
    }

    private async Task Import()
    {
        const string route = "/api/me/import";
        var today = Host.Today.Iso();
        var source = await Host.SignedInAsync();
        var empty = await ExportJsonAsync(source);
        await (await source.Patch("/api/me", new { graceDaysPerWeek = 2, theme = "tidepool", language = "de", calmMode = true })).ExpectJson();
        var water = await IdOf(await source.Post("/api/habits", new { name = "Water", frequency = "daily", timesPerDay = 2, reminderTimes = new[] { "09:00", "18:00" } }));
        var sugar = await IdOf(await source.Post("/api/habits", new { name = "No sugar", frequency = "daily", kind = "letGo" }));
        await (await source.Post("/api/routines", new { name = "Morning", reminderTime = "08:00", habitIds = new[] { water } })).ExpectJson(HttpStatusCode.Created);
        await (await source.Put($"/api/habits/{water}/days/{today}", new { count = 2 })).ExpectJson();
        await (await source.Post($"/api/habits/{sugar}/slips", new { date = today, reason = "tired" })).ExpectJson();
        await (await source.Put($"/api/low-days/{today}")).Expect(HttpStatusCode.NoContent);
        var proud = await IdOf(await source.Post("/api/moods", new { label = "Proud", emoji = "\U0001F31F" }));
        await (await source.Put($"/api/day-notes/{today}", new { text = "Good day", mood = $"custom:{proud}" })).ExpectJson();
        await (await source.Put($"/api/habits/{water}/notes/{today}", new { text = "Felt easy" })).ExpectJson();
        var document = await ExportJsonAsync(source);
        await (await source.Post("/api/me/delete", new { password = ApiClient.Passphrase })).Expect(HttpStatusCode.NoContent);

        var user = await Host.SignedInAsync();
        await Rec("import.ok", route, user.Post(route, document));
        await Rec("import.retry", route, user.Post(route, document));
        await Rec("import.not-empty", route, user.Post(route, empty));
        await Rec("export.json.ok", "/api/me/export", user.Get("/api/me/export"));
        await Rec("export.csv.ok", "/api/me/export", user.Get("/api/me/export?format=csv"));

        var fresh = await Host.SignedInAsync();
        await Rec("import.foreign-id", route, fresh.Post(route, document));
        await Rec("import.v2", route, fresh.Post(route, new { format_version = 2, habits = new[] { new { id = 1, name = "Water", frequency = "daily" } } }));
        await Rec("import.wrong-version", route, fresh.Post(route, new { formatVersion = 1 }));
        await Rec("import.wrong-type", route, fresh.Post(route, new[] { 1 }));
        await Rec("import.unreadable", route, fresh.Post(route, new { formatVersion = 3, habits = "none" }));
        var invalid = JsonNode.Parse(document.GetRawText())!;
        invalid["settings"]!["theme"] = "neon";
        invalid["habits"]![0]!["name"] = "";
        invalid["dayMarks"]![0]!["date"] = Host.Today.AddDays(1).Iso();
        await Rec("import.invalid", route, fresh.Post(route, invalid));

        var withoutConsent = await Host.SignedInAsync(consent: false);
        await Rec("import.consent-required", route, withoutConsent.Post(route, empty));
    }

    private static async Task<Guid> IdOf(HttpResponseMessage response)
        => (await response.ExpectJson(HttpStatusCode.Created)).GetProperty("id").GetGuid();

    private static async Task<JsonElement> ExportJsonAsync(ApiClient user)
        => JsonElement.Parse(await (await user.Get("/api/me/export")).Expect(HttpStatusCode.OK));

    private async Task TwoFactor()
    {
        var user = await Host.SignedInAsync(consent: false);
        await Rec("2fa.get.off", "/api/me/2fa", user.Get("/api/me/2fa"));
        await Rec("2fa.enable.before-setup", "/api/me/2fa/enable", user.Post("/api/me/2fa/enable", new EnableBody("123456", ApiClient.Passphrase)));
        var setup = await Rec("2fa.setup.ok", "/api/me/2fa/setup", user.Post("/api/me/2fa/setup"));
        var key = (await setup.ExpectJson()).GetProperty("sharedKey").GetString()!;
        await Rec("2fa.enable.wrong-password", "/api/me/2fa/enable", user.Post("/api/me/2fa/enable", new EnableBody(Totp.Code(key), Wrong)));
        await Rec("2fa.enable.wrong-code", "/api/me/2fa/enable", user.Post("/api/me/2fa/enable", new EnableBody(Totp.Code(key, 10), ApiClient.Passphrase)));
        await Rec("2fa.enable.ok", "/api/me/2fa/enable", user.Post("/api/me/2fa/enable", new EnableBody(Totp.Code(key), ApiClient.Passphrase)));
        await Rec("2fa.get.on", "/api/me/2fa", user.Get("/api/me/2fa"));
        await Rec("2fa.setup.already-on", "/api/me/2fa/setup", user.Post("/api/me/2fa/setup"));
        await Rec("2fa.enable.already-on", "/api/me/2fa/enable", user.Post("/api/me/2fa/enable", new EnableBody(Totp.Code(key), ApiClient.Passphrase)));
        await Rec("2fa.recovery-codes.wrong-code", "/api/me/2fa/recovery-codes", user.Post("/api/me/2fa/recovery-codes", new { code = "000000" }));
        var renewed = await Rec("2fa.recovery-codes.ok", "/api/me/2fa/recovery-codes", user.Post("/api/me/2fa/recovery-codes", new { code = Totp.Code(key) }));
        var recovery = (await renewed.ExpectJson()).GetProperty("recoveryCodes")[0].GetString()!;

        var login = "/api/auth/login?useCookies=true";
        await Rec("login.2fa.required", "/api/auth/login", Host.NewClient().Post(login, new CodeLogin(user.Email, ApiClient.Passphrase)));
        await Rec("login.2fa.wrong-code", "/api/auth/login", Host.NewClient().Post(login, new CodeLogin(user.Email, ApiClient.Passphrase, "000000")));
        await Rec("login.2fa.code.ok", "/api/auth/login", Host.NewClient().Post(login, new CodeLogin(user.Email, ApiClient.Passphrase, Totp.Code(key))));
        await Rec("login.2fa.bearer.ok", "/api/auth/login", Host.NewClient().Post("/api/auth/login", new CodeLogin(user.Email, ApiClient.Passphrase, Totp.Code(key))));
        await Rec("login.2fa.recovery.ok", "/api/auth/login", Host.NewClient().Post(login, new CodeLogin(user.Email, ApiClient.Passphrase, null, recovery)));

        await Rec("2fa.disable.wrong-password", "/api/me/2fa/disable", user.Post("/api/me/2fa/disable", new DisableBody(Wrong)));
        await Rec("2fa.disable.ok", "/api/me/2fa/disable", user.Post("/api/me/2fa/disable", new DisableBody(ApiClient.Passphrase)));
        await Rec("2fa.disable.already-off", "/api/me/2fa/disable", user.Post("/api/me/2fa/disable", new DisableBody(ApiClient.Passphrase)));
        await Rec("2fa.recovery-codes.off", "/api/me/2fa/recovery-codes", user.Post("/api/me/2fa/recovery-codes", new { code = "000000" }));
    }

    private async Task Merge()
    {
        const string route = "/api/account/merge";
        var user = await Host.SignedInAsync();
        await Rec("merge.get.nothing-pending", route, user.Get(route));
        await Rec("merge.post.nothing-pending", route, user.Post(route));
        await Rec("merge.delete.no-content", route, user.Delete(route));

        var discordId = ApiHost.NewDiscordId();
        var botId = await Host.Service(s => s.ResolveOrCreateDiscordUserAsync(discordId));
        await Host.Run<ConsentService>(s => s.GiveHealthDataConsentAsync(botId));
        var habit = (await Host.Service(s => s.AddHabitAsync(botId, "Stretch", null))).Habit!;
        await Host.Run(s => s.CheckInAsync(botId, habit.Id, Host.Today, true));
        await Host.DiscordAsync(user, "/api/auth/discord/link", discordId);
        await Rec("merge.get.ok", route, user.Get(route));
        await Rec("merge.post.ok", route, user.Post(route));
        await Rec("merge.post.after", route, user.Post(route));

        var cancelling = await Host.SignedInAsync();
        var cancelledBot = ApiHost.NewDiscordId();
        await Host.Service(s => s.ResolveOrCreateDiscordUserAsync(cancelledBot));
        await Host.DiscordAsync(cancelling, "/api/auth/discord/link", cancelledBot);
        await Rec("merge.delete.pending.no-content", route, cancelling.Delete(route));
        await Rec("merge.get.cancelled", route, cancelling.Get(route));

        var withoutConsent = await Host.SignedInAsync(consent: false);
        var otherBot = ApiHost.NewDiscordId();
        await Host.Service(s => s.ResolveOrCreateDiscordUserAsync(otherBot));
        await Host.DiscordAsync(withoutConsent, "/api/auth/discord/link", otherBot);
        await Rec("merge.post.consent-required", route, withoutConsent.Post(route));

        var journalUser = await Host.SignedInAsync();
        await (await journalUser.Put("/api/me/journal-key", new
        {
            passphrase = new { salt = B64(16), iterations = 600_000, iv = B64(12), wrapped = B64(48) },
            recovery = new { salt = B64(16), iv = B64(12), wrapped = B64(48) },
            password = ApiClient.Passphrase,
        })).Expect(HttpStatusCode.OK);
        var journalBotDiscord = ApiHost.NewDiscordId();
        var journalBot = await Host.Service(s => s.ResolveOrCreateDiscordUserAsync(journalBotDiscord));
        await Host.Db(async db =>
        {
            db.JournalKeys.Add(new JournalKey
            {
                UserId = journalBot,
                Version = 1,
                PassphraseSalt = "c2FsdA==",
                PassphraseIterations = 600000,
                PassphraseIv = "aXY=",
                PassphraseWrapped = "d3JhcA==",
                RecoverySalt = "cnNhbHQ=",
                RecoveryIv = "cml2",
                RecoveryWrapped = "cndyYXA=",
            });
            return await db.SaveChangesAsync();
        });
        await Host.DiscordAsync(journalUser, "/api/auth/discord/link", journalBotDiscord);
        await Rec("merge.post.journal-conflict", route, journalUser.Post(route));
    }

    private async Task Deletion()
    {
        var user = await Host.SignedInAsync();
        await Rec("delete.wrong-password", "/api/me/delete", user.Post("/api/me/delete", new DeleteBody(Wrong, null)));
        await Rec("delete.missing-password", "/api/me/delete", user.Post("/api/me/delete", new DeleteBody(null, null)));
        await Rec("delete.ok", "/api/me/delete", user.Post("/api/me/delete", new DeleteBody(ApiClient.Passphrase, null)));
        await Rec("me.get.deleted", "/api/me", user.Get("/api/me"));
    }
}
