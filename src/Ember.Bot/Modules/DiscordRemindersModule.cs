using Discord;
using Discord.Interactions;
using Discord.WebSocket;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Services;

namespace Ember.Bot.Modules;

/// <summary>
/// The answer to "may your reminders come here by Discord DM?" (<see cref="Jobs.DiscordReminderAskJob"/>); the latest answer wins.
/// "Stop Discord reminders" under every reminder DM gives it too, and so does <c>/settings</c>. Custom ids: <see cref="DiscordReminderIds"/>.
/// </summary>
public class DiscordRemindersModule : CardModule
{
    private readonly HabitService _habits;
    private readonly ReminderService _reminders;

    public DiscordRemindersModule(HabitService habits, ReminderService reminders)
    {
        _habits = habits;
        _reminders = reminders;
    }

    /// <summary>Records the owner's answer only when the person clicking is that owner. Returns whether the clicker is the owner.</summary>
    internal static async Task<bool> TryAnswerAsync(HabitService habits, ReminderService reminders, string ownerIdStr, ulong clickerId, bool yes)
    {
        if (!ulong.TryParse(ownerIdStr, out var ownerId) || ownerId != clickerId) return false;
        await reminders.SetDiscordRemindersAsync(await habits.FindDiscordUserAsync(clickerId), yes);
        return true;
    }

    [ComponentInteraction(DiscordReminderIds.YesPattern)]
    public Task OnYesAsync(string ownerIdStr) => AnswerAsync(ownerIdStr, yes: true);

    [ComponentInteraction(DiscordReminderIds.NoPattern)]
    public Task OnNoAsync(string ownerIdStr) => AnswerAsync(ownerIdStr, yes: false);

    [ComponentInteraction(DiscordReminderIds.StopPattern)]
    public async Task OnStopAsync(string ownerIdStr)
    {
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!await TryAnswerAsync(_habits, _reminders, ownerIdStr, Context.User.Id, yes: false))
        {
            await RespondAsync(t.Get("common.not-yours"), ephemeral: true);
            return;
        }

        await UpdateAsync(DiscordRemindersAsk.AfterStop(Clicked, t, Context.User.Id));
    }

    private async Task AnswerAsync(string ownerIdStr, bool yes)
    {
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!await TryAnswerAsync(_habits, _reminders, ownerIdStr, Context.User.Id, yes))
        {
            await RespondAsync(t.Get("common.not-yours"), ephemeral: true);
            return;
        }

        await UpdateAsync(DiscordRemindersAsk.Answered(t, SentMessage.EdgeOf(Clicked), Context.User.Id, yes));
    }
}
