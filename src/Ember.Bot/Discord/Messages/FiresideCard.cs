using System.Globalization;
using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Services;

namespace Ember.Bot.Discord.Messages;

/// <summary><c>/fireside</c>: sending warmth to a friend and adding one with a code. Turning Fireside on and choosing the name happen in the app.</summary>
internal static class FiresideCard
{
    /// <summary>The user's friends to send warmth to and the two ways to add one, or while Fireside is off where to turn it on.</summary>
    internal static Card Home(Texts t, Color edge, FiresideState? state, string? webOrigin, string? news = null)
    {
        if (state is not { Enabled: true })
        {
            var off = new EmberCard(edge).Heading(t.Get("fireside.title"), t.Get("fireside.off"));
            return (webOrigin is null ? off : off.Buttons(ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), $"{webOrigin}/fireside"))).Build();
        }

        var card = new EmberCard(edge).Heading(t.Get("fireside.title"), news ?? t.Get(state.Friends.Count == 0 ? "fireside.no-friends" : "fireside.pick-friend"));
        if (state.Friends.Count > 0)
            card.Menu(new SelectMenuBuilder(FiresideIds.To, [.. state.Friends.Take(FiresideService.MaxFriends).Select(f => new SelectMenuOptionBuilder(
                f.Name.Length == 0 ? "…" : HabitText.Shortened(f.Name, SelectMenuOptionBuilder.MaxSelectLabelLength), f.Id.ToString(CultureInfo.InvariantCulture)))],
                t.Get("fireside.pick-friend.placeholder")));
        return card.Buttons(ButtonBuilder.CreateSecondaryButton(t.Get("fireside.code-button"), FiresideIds.Code),
            ButtonBuilder.CreateSecondaryButton(t.Get("fireside.join-button"), FiresideIds.Join)).Build();
    }

    /// <summary>The messages that can be sent to the friend of the user's link <paramref name="linkId"/>.</summary>
    internal static Card Messages(Texts t, Color edge, int linkId) => new EmberCard(edge).Heading(t.Get("fireside.title"), t.Get("fireside.pick-message"))
        .Menu(new SelectMenuBuilder(FiresideIds.Message(linkId), [.. FiresideService.Messages.Select(m => new SelectMenuOptionBuilder(t.Get("fireside.message." + m), m))],
            t.Get("fireside.pick-message.placeholder")))
        .Buttons(ButtonBuilder.CreateSecondaryButton(t.Get("common.back"), FiresideIds.Home)).Build();
}
