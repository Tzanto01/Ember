using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Core.Localization;

namespace Ember.Bot.Discord.Messages;

/// <summary>The "may your reminders come here by Discord DM?" ask, its answers, the "Stop Discord reminders" button and the note that they are off (<see cref="DiscordReminderIds"/>).</summary>
internal static class DiscordRemindersAsk
{
    internal static Card Ask(Texts t, Color edge, ulong userId) => EmberCard.Notice(edge, t.Get("discordreminders.ask"),
        ButtonBuilder.CreateSuccessButton(t.Get("discordreminders.ask.yes"), DiscordReminderIds.Yes(userId)),
        ButtonBuilder.CreateSecondaryButton(t.Get("discordreminders.ask.no"), DiscordReminderIds.No(userId)));

    /// <summary>What the ask turns into: thanks after a yes, after a no the way back.</summary>
    internal static Card Answered(Texts t, Color edge, ulong userId, bool yes) => yes
        ? EmberCard.Notice(edge, t.Get("discordreminders.yes"))
        : EmberCard.Notice(edge, t.Get("discordreminders.no"), TurnOn(t, userId));

    /// <summary>The note, on its own line, that a reminder set from Discord won't come by DM because the user said no.</summary>
    internal static string OffText(Texts t) => "\n" + t.Get("discordreminders.off");

    /// <summary>The "Stop Discord reminders" button under every reminder DM.</summary>
    internal static ButtonBuilder StopButton(Texts t, ulong userId)
        => ButtonBuilder.CreateSecondaryButton(t.Get("discordreminders.stop"), DiscordReminderIds.Stop(userId));

    /// <summary>A reminder after its stop button was used: every other button stays, the stop button becomes "Turn them on", and a note says what changed.</summary>
    internal static Card AfterStop(IMessage reminder, Texts t, ulong userId) => SentMessage.Edited(reminder,
        b => b.CustomId?.StartsWith(DiscordReminderIds.StopPrefix, StringComparison.Ordinal) == true ? TurnOn(t, userId) : b.ToBuilder(),
        note: t.Get("discordreminders.command.off"));

    private static ButtonBuilder TurnOn(Texts t, ulong userId)
        => ButtonBuilder.CreateSecondaryButton(t.Get("discordreminders.turn-on"), DiscordReminderIds.Yes(userId));
}
