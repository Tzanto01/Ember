using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;

namespace Ember.Bot.Modules;

/// <summary><c>/help</c>: every command in short sections.</summary>
public class HelpModule(HabitService habits, IConfiguration config) : CardModule
{
    private const string PrivacyPath = "/legal/privacy";

    /// <summary>The sections in their order: <c>help.{section}.title</c> and <c>help.{section}.body</c>.</summary>
    internal static readonly string[] Sections = ["moment", "day", "habits", "settings", "fireside", "app", "privacy"];

    [SlashCommand("help", "See everything Ember can do")]
    public async Task HelpAsync()
        => await SendAsync(Help(await BotTexts.ForAsync(habits, Context.Interaction), await CardColors.ForAsync(habits, Context.User.Id), config));

    /// <summary>The command guide with a way to <c>/moment</c>, to the app and, when a privacy policy is configured, to the legal pages.</summary>
    internal static Card Help(Texts t, Color edge, IConfiguration config)
    {
        var card = new EmberCard(edge).Heading(t.Get("help.title"), t.Get("help.description")).Divider();
        foreach (var section in Sections) card.Text($"**{t.Get($"help.{section}.title")}**\n{t.Get($"help.{section}.body")}");

        List<ButtonBuilder> buttons = [ButtonBuilder.CreateSecondaryButton(t.Get("moment.door"), MomentIds.Start)];
        if (WebLinks.Origin(config) is { } origin) buttons.Add(ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), origin));
        card.Buttons(buttons);

        if (LegalLinks(t, config) is { } links) card.Small(links);
        return card.Build();
    }

    /// <summary>
    /// The configured privacy policy, plus the imprint when that is the web app's <c>/legal/privacy</c> page (the web app has the imprint
    /// at <c>/legal/imprint</c>).
    /// </summary>
    private static string? LegalLinks(Texts t, IConfiguration config)
    {
        if (config[ConsentPrompt.PolicyUrlKey] is not { Length: > 0 } url) return null;
        var privacy = t.Format("help.legal.privacy", url);
        return url.TrimEnd('/').EndsWith(PrivacyPath, StringComparison.OrdinalIgnoreCase)
            ? $"{privacy} · {t.Format("help.legal.imprint", $"{url.TrimEnd('/')[..^PrivacyPath.Length]}/legal/imprint")}"
            : privacy;
    }
}
