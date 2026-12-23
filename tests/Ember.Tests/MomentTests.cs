using System.Buffers.Binary;
using Discord;
using Ember.Bot;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Modules;
using Ember.Bot.Moment;
using Ember.Core.Data;
using Ember.Core.Models;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace Ember.Tests;

public class MomentTests
{
    private const ulong DiscordId = 940;

    [Theory]
    [InlineData("en")]
    [InlineData("de")]
    public void Every_card_leads_on_to_urgent_help_and_back(string language)
    {
        var cards = new MomentCards(BotTexts.For(language), null, "https://ember.example");
        var open = new Queue<string>([MomentIds.Go(MomentIds.Home)]);
        var seen = new HashSet<string>(open);
        while (open.TryDequeue(out var id))
        {
            var step = id[(id.LastIndexOf(':') + 1)..];
            var isHelp = id == MomentIds.Help(step);
            var card = isHelp ? cards.Help(step) : cards.At(step);

            var ids = card.Components.Flatten().OfType<ButtonComponent>().Select(b => b.CustomId).OfType<string>().ToList();
            ids.Should().Contain(isHelp ? MomentIds.Go(step) : MomentIds.Help(step), id);
            card.Components.Flatten().Should().HaveCountLessThanOrEqualTo(ComponentBuilderV2.MaxChildCount, id);
            foreach (var next in ids.Where(seen.Add)) open.Enqueue(next);
        }

        seen.Should().Contain(MomentIds.Go(MomentIds.Breathe)).And.Contain(MomentIds.Go("5"));
    }

    [Theory]
    [InlineData("Europe/Vienna", "en", "142", "112")]
    [InlineData("America/Chicago", "de", "988", "911")]
    [InlineData("Asia/Tokyo", "en", "112", "Somewhere else")]
    [InlineData(null, "de", "0800 111 0 111", "112")]
    [InlineData(null, "en", "112", "Somewhere else")]
    public void Urgent_help_starts_with_the_accounts_country_and_never_guesses_one_from_English(string? timezone, string language, params string[] shown)
    {
        var settings = timezone is null ? null : new UserSettings { Timezone = timezone };

        var help = new MomentCards(BotTexts.For(language), settings, null).Help(MomentIds.Home);

        var picked = help.Components.Flatten().OfType<SelectMenuComponent>().Single().Options.Single(o => o.IsDefault == true).Label;
        (help.Components.AllText() + "\n" + picked).Should().ContainAll(shown);
    }

    [Fact]
    public void Another_country_can_be_picked_and_an_unknown_one_changes_nothing()
    {
        var cards = new MomentCards(BotTexts.English, new UserSettings { Timezone = "Europe/Berlin" }, null);

        cards.Help("2", "GB").Components.AllText().Should().Contain("Samaritans").And.NotContain("TelefonSeelsorge");
        cards.Help("2", "XX").Components.AllText().Should().Contain("TelefonSeelsorge");
    }

    [Fact]
    public void Calm_mode_breathes_without_the_moving_picture()
    {
        new MomentCards(BotTexts.English, new UserSettings(), null).At(MomentIds.Breathe).Files.Select(f => f.FileName).Should().Equal(BotArt.BreathingFile);

        var calm = new MomentCards(BotTexts.English, new UserSettings { CalmMode = true }, null).At(MomentIds.Breathe);
        calm.Files.Should().BeEmpty();
        calm.Components.Flatten().OfType<MediaGalleryComponent>().Should().BeEmpty();
    }

    [Fact]
    public void The_breathing_picture_loops_at_the_exercises_pace()
    {
        using var picture = new MemoryStream();
        using (var file = BotArt.Open(BotArt.BreathingFile)) file.CopyTo(picture);
        var bytes = picture.ToArray();

        // Each frame's graphic control extension carries its delay in hundredths of a second.
        var delay = 0;
        for (var i = 0; i < bytes.Length - 7; i++)
            if (bytes[i] == 0x21 && bytes[i + 1] == 0xF9 && bytes[i + 2] == 4 && bytes[i + 7] == 0)
                delay += BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(i + 4));

        var pace = MomentContent.Breathing("en");
        delay.Should().Be((pace.Inhale + pace.Exhale) * 100, "run bun run bot:art after changing the exercise's pace");
    }

    [DockerFact]
    public async Task It_works_without_an_account_and_creates_none()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        var cards = await host.WithScopeAsync(async sp =>
        {
            var module = Module(sp, "de");
            await module.MomentAsync();
            await module.OnGoAsync("0");
            await module.OnRegionAsync("0", ["AT"]);
            return module.Cards;
        });

        cards.Select(c => c.Components.AllText()).Should().SatisfyRespectively(
            home => home.Should().Contain("Du bist hier"),
            step => step.Should().Contain("Schritt 1 von 6"),
            help => help.Should().Contain("142"));
        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.CountAsync())).Should().Be(0);
    }

    [DockerFact]
    public async Task It_uses_the_accounts_language_and_theme()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.Users.Add(new User { Id = TestUsers.Id(DiscordId), Settings = new() { Language = "de", Theme = "tidepool" }, Logins = TestUsers.Discord(DiscordId) });
            return await db.SaveChangesAsync();
        });

        var card = await host.WithScopeAsync(async sp =>
        {
            var module = Module(sp, "en-US");
            await module.MomentAsync();
            return module.Cards.Single();
        });

        card.Components.AllText().Should().Contain("Du bist hier");
        card.Components.Components.OfType<ContainerComponent>().Single().AccentColor.Should().Be(CardColors.For("tidepool"));
    }

    [DockerFact]
    public async Task It_still_answers_when_the_database_does_not()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        var card = await host.WithScopeAsync(async sp =>
        {
            var module = Module(sp, "de");
            module.Lookup = Task.FromException<UserSettings?>(new InvalidOperationException("down"));
            await module.OnHelpAsync(MomentIds.Home);
            return module.Cards.Single();
        });

        card.Components.AllText().Should().Contain("TelefonSeelsorge");
    }

    [DockerFact]
    public async Task It_answers_within_Discords_three_seconds_when_the_database_hangs()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);

        await host.WithScopeAsync(async sp =>
        {
            var module = Module(sp, "de");
            module.Lookup = new TaskCompletionSource<UserSettings?>().Task;
            await module.OnHelpAsync(MomentIds.Home).WaitAsync(TimeSpan.FromSeconds(2.5));
            module.Cards.Should().ContainSingle();
            return 0;
        });
    }

    private static RecordingMomentModule Module(IServiceProvider services, string locale)
        => BotHandlers.Attach(new RecordingMomentModule(services.GetRequiredService<IServiceScopeFactory>()), DiscordId, locale);

    private sealed class RecordingMomentModule(IServiceScopeFactory scopes) : MomentModule(scopes, BotHandlers.NoConfig, NullLogger<MomentModule>.Instance)
    {
        public List<Card> Cards { get; } = [];

        /// <summary>Stands in for the account lookup when set.</summary>
        public Task<UserSettings?>? Lookup { get; set; }

        internal override Task<UserSettings?> FindSettingsAsync(ulong discordUserId) => Lookup ?? base.FindSettingsAsync(discordUserId);

        internal override Task SendAsync(Card card)
        {
            Cards.Add(card);
            return Task.CompletedTask;
        }

        internal override Task UpdateAsync(Card card) => SendAsync(card);
    }
}
