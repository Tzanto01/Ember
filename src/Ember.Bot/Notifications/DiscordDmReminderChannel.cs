using Ember.Bot.Discord.Messages;
using Ember.Bot.Services;
using Ember.Core.Models;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Ember.Bot.Notifications;

/// <summary>
/// Sends reminders as Discord DMs (<see cref="ReminderDm.For"/>). A let-go habit's reminder (<see cref="Reminder.LetGo"/>) is not remembered.
/// Every delivered reminder is remembered as a <see cref="ReminderMessage"/> until it is closed; a second reminder deletes the
/// earlier messages of the same habit or routine and day (closing them when deleting fails).
/// </summary>
public class DiscordDmReminderChannel : IReminderChannel
{
    private readonly IDiscordDmSender _discord;
    private readonly TimeProvider _time;
    private readonly IServiceScopeFactory _scopes;
    private readonly ILogger<DiscordDmReminderChannel> _logger;

    public DiscordDmReminderChannel(IDiscordDmSender discord, TimeProvider time, IServiceScopeFactory scopes,
        ILogger<DiscordDmReminderChannel> logger)
    {
        _discord = discord;
        _time = time;
        _scopes = scopes;
        _logger = logger;
    }

    public ReminderChannels Channel => ReminderChannels.Discord;

    public async Task<DeliveryOutcome> SendAsync(Reminder reminder, CancellationToken cancellationToken = default)
    {
        if (reminder.DiscordUserId is not { } discordUserId) return DeliveryOutcome.UserNotFound;
        var sent = await _discord.SendAsync(discordUserId, ReminderDm.For(reminder, discordUserId, _time.GetUtcNow()), cancellationToken);
        if (sent.Outcome == DeliveryOutcome.Delivered && !reminder.LetGo) await TrackAsync(reminder, sent);
        return sent.Outcome;
    }

    /// <summary>Remembers the sent message; for a second reminder, deletes (or else closes) and forgets the earlier ones.</summary>
    private async Task TrackAsync(Reminder reminder, SentDm sent)
    {
        try
        {
            using var scope = _scopes.CreateScope();
            var reminders = scope.ServiceProvider.GetRequiredService<ReminderService>();
            Guid? habitId = reminder.IsRoutine ? null : reminder.ItemId;
            Guid? routineId = reminder.IsRoutine ? reminder.ItemId : null;

            var superseded = reminder.Second
                ? await reminders.GetReminderMessagesAsync(habitId, routineId, reminder.Day)
                : [];
            await reminders.AddReminderMessageAsync(new ReminderMessage
            {
                UserId = reminder.UserId,
                HabitId = habitId,
                RoutineId = routineId,
                Date = reminder.Day,
                ChannelId = sent.ChannelId,
                MessageId = sent.MessageId,
            });

            foreach (var old in superseded)
            {
                if (!await _discord.DeleteMessageAsync(old.ChannelId, old.MessageId))
                    await _discord.CloseMessageAsync(old.ChannelId, old.MessageId, ReminderDm.ClosedLine(BotTexts.For(reminder.Language)));
                await reminders.DeleteReminderMessageAsync(old.Id);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not track the Discord reminder for {HabitId} of user {UserId}.", reminder.ItemId, reminder.UserId);
        }
    }
}
