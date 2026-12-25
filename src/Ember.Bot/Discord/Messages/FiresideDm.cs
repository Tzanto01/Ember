using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Core.Localization;
using Ember.Core.Services;

namespace Ember.Bot.Discord.Messages;

/// <summary>A Fireside DM: warmth from a friend, or a friend who joined (<see cref="FiresideIds"/>).</summary>
internal static class FiresideDm
{
    /// <summary>
    /// The card for the receiver of <paramref name="notice"/>. Warmth has its message as the heading and a "Send some back" button; "Okay"
    /// also dismisses the warmth <paramref name="warmthId"/>. It has no picture, because "Okay" edits the message.
    /// </summary>
    internal static Card Notice(Texts t, Color edge, FiresideNotice notice, int? warmthId)
    {
        var card = new EmberCard(edge);
        var okay = ButtonBuilder.CreateSecondaryButton(t.Get("fireside.okay"), FiresideIds.Ok(notice.LinkId, warmthId));
        var name = EmberCard.Plain(notice.Name);
        return notice.Message is { } message
            ? card.Heading(t.Get("fireside.message." + message), t.Format("fireside.notify.warmth", name))
                .Buttons(ButtonBuilder.CreateSecondaryButton(t.Get("fireside.send-back"), FiresideIds.Back(notice.LinkId)), okay).Build()
            : card.Text(t.Format("fireside.notify.joined", name)).Buttons(okay).Build();
    }
}
