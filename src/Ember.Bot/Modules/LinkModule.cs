using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;

namespace Ember.Bot.Modules;

/// <summary>
/// Points the user to the web app: "Sign in with Discord" opens the same account the bot uses, and linking Discord in the settings
/// of an email account offers to move the habits from here into that account.
/// </summary>
public class LinkModule(HabitService habits, IConfiguration config) : CardModule
{
    [SlashCommand("link", "Use Ember in your browser, or link Discord to an email account")]
    public async Task LinkAsync()
        => await SendAsync(Link(await BotTexts.ForAsync(habits, Context.Interaction), await CardColors.ForAsync(habits, Context.User.Id), config));

    internal static Card Link(Texts t, Color edge, IConfiguration config)
        => WebLinks.Origin(config) is { } origin
            ? EmberCard.Notice(edge, t.Format("link.reply", origin), ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), origin))
            : EmberCard.Notice(edge, t.Get("link.not-available"));
}
