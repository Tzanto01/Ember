using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Notifications;
using Ember.Core.Localization;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// The card of a reminder DM and the lines it closes with. The heading is the habit's or routine's name, so a phone's notification starts
/// with it. The card has no picture: its buttons and the dispatch job edit it later (<see cref="SentMessage"/>).
/// </summary>
internal static class ReminderDm
{
    /// <summary>The habits a routine's reminder lists; each takes three of a message's 40 components.</summary>
    internal const int MaxRoutineRows = 10;

    /// <summary>
    /// The reminder for <paramref name="discordUserId"/>, sent at <paramref name="now"/>: Done, Skip and Snooze for a habit, a row with Done
    /// for each open habit of a routine, only a quiet line for a let-go habit; the "Stop Discord reminders" button under all of them.
    /// </summary>
    internal static Card For(Reminder reminder, ulong discordUserId, DateTimeOffset now)
    {
        var t = BotTexts.For(reminder.Language);
        var sentAt = now.ToUnixTimeSeconds();
        var card = new EmberCard(CardColors.For(reminder.Theme)).Heading(reminder.ItemName, t.Get(LineKey(reminder)));
        if (reminder.PendingHabits is { } pending)
        {
            var shown = pending.Count <= MaxRoutineRows ? pending : pending.Take(MaxRoutineRows).ToList();
            foreach (var habit in shown) card.Row(habit.Name, null, DoneButton(t, habit.Id, sentAt));
            if (shown.Count < pending.Count) card.Small(t.Format("reminder.routine.more", pending.Count - shown.Count));
        }
        else if (!reminder.LetGo)
        {
            card.Buttons(DoneButton(t, reminder.ItemId, sentAt),
                ButtonBuilder.CreateSecondaryButton(SkipLabel(t), CheckInIds.Skip(reminder.ItemId, sentAt)),
                ButtonBuilder.CreateSecondaryButton(t.Get("reminder.snooze"), CheckInIds.Snooze(reminder.ItemId, sentAt)));
        }
        return card.Buttons(DiscordRemindersAsk.StopButton(t, discordUserId)).Build();
    }

    /// <summary>Whether the routine reminder <paramref name="message"/> says that more habits are open than it has rows for.</summary>
    internal static bool LeavesHabitsOut(IMessage message) => message.Components.OfType<ContainerComponent>()
        .SelectMany(c => c.Components).OfType<TextDisplayComponent>().Any(t => t.Content.StartsWith(EmberCard.SmallMark, StringComparison.Ordinal));

    /// <summary>Label of the reminder's Skip button; calm, with no red mark.</summary>
    public static string SkipLabel(Texts t) => t.Get("reminder.skip");

    /// <summary>The line of a closed reminder whose habits are done for its day.</summary>
    public static string LoggedLine(Texts t) => t.Get("reminder.logged-line");

    /// <summary>The line of a closed routine reminder that has nothing left for its day, though none of its habits is done.</summary>
    public static string NothingLeftLine(Texts t) => t.Get("reminder.nothing-left-line");

    /// <summary>The line of a closed reminder whose habits are not all done for its day.</summary>
    public static string ClosedLine(Texts t) => t.Get("reminder.closed-line");

    private static string LineKey(Reminder reminder) => reminder switch
    {
        { LetGo: true } => "reminder.letgo",
        { IsRoutine: true, Second: true } => "reminder.routine.second",
        { IsRoutine: true } => "reminder.routine",
        { Second: true } => "reminder.second",
        { Snoozed: true } => "reminder.intro.snoozed",
        { RecentCompletions: >= 4 } => "reminder.intro.great",
        { RecentCompletions: >= 1 } => "reminder.intro.some",
        _ => "reminder.intro.fresh",
    };

    private static ButtonBuilder DoneButton(Texts t, Guid habitId, long sentAt)
        => ButtonBuilder.CreateSuccessButton(t.Get("reminder.done"), CheckInIds.Done(habitId, sentAt));
}
