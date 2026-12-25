using Discord;
using Ember.Bot;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Modules;
using Ember.Bot.Notifications;
using Ember.Core.Localization;
using FluentAssertions;

namespace Ember.Tests;

/// <summary>The reminder DM, and what its buttons make of the message Discord hands back.</summary>
public class ReminderCardTests
{
    private const ulong User = 42;
    private static readonly Texts English = BotTexts.English;
    private static readonly DateTimeOffset SentAt = DateTimeOffset.FromUnixTimeSeconds(100);

    private static string Done(int habit) => CheckInIds.Done(TestIds.Habit(habit), 100);
    private static readonly string Stop = DiscordReminderIds.Stop(User), TurnOn = DiscordReminderIds.Yes(User);

    private static IEnumerable<string?> Ids(Card? card) => card!.Components.Buttons().Select(b => b.CustomId);

    private static Card Habit(string name = "Read", string? theme = null)
        => ReminderDm.For(new Reminder(Guid.NewGuid(), User, TestIds.Habit(1), name, 0, false, new DateOnly(2027, 1, 15), Theme: theme), User, SentAt);

    private static Card Routine(int pending, string name = "Habit") => ReminderDm.For(new Reminder(Guid.NewGuid(), User, TestIds.Routine(7), "Morning", 0, false,
        new DateOnly(2027, 1, 15), Enumerable.Range(1, pending).Select(i => new RoutineHabit(TestIds.Habit(i), $"{name} {i:00}")).ToList()), User, SentAt);

    private static MessageComponent OldButtons(params (string Label, string Id)[] buttons)
    {
        var builder = new ComponentBuilder();
        foreach (var (label, id) in buttons) builder.WithButton(label, id, ButtonStyle.Success);
        return builder.Build();
    }

    [Theory]
    [InlineData(10, false)]
    [InlineData(11, true)]
    [InlineData(100, true)]
    public void A_routine_reminder_stays_inside_discords_limits_also_after_stop_and_counts_the_habits_it_leaves_out(int pending, bool overflows)
    {
        var card = Routine(pending, new string('_', 90));
        var stopped = DiscordRemindersAsk.AfterStop(FakeInteraction.Message(card.Components), English, User);

        Ids(card).Should().Equal([.. Enumerable.Range(1, ReminderDm.MaxRoutineRows).Select(Done), Stop]);
        card.Components.AllText().Contains($"and {pending - ReminderDm.MaxRoutineRows} more").Should().Be(overflows);
        foreach (var message in new[] { card, stopped })
        {
            message.Components.Flatten().Count().Should().BeLessThanOrEqualTo(CardComponents.MaxComponents);
            message.Components.AllText().Length.Should().BeLessThan(CardComponents.MaxText);
        }
    }

    [Fact]
    public void A_done_habit_of_a_routine_loses_its_button_and_the_others_stay_tappable()
    {
        var after = CheckInButtonModule.RoutineAfterDone(FakeInteraction.Message(Routine(3).Components), Done(2), done: true, mark: "🟠");

        Ids(after).Should().Equal(Done(1), Done(3), Stop);
        after!.Components.AllText().Should().Be("## Morning\nYour routine. Still open today:\n**Habit 01**\n🟠 **Habit 02**\n**Habit 03**");
    }

    [Fact]
    public void A_habit_still_partial_keeps_its_button()
        => Ids(CheckInButtonModule.RoutineAfterDone(FakeInteraction.Message(Routine(3).Components), Done(2), done: false))
            .Should().Equal(Done(1), Done(2), Done(3), Stop);

    [Fact]
    public void A_reminder_with_one_habit_left_is_closed_instead()
        => CheckInButtonModule.RoutineAfterDone(FakeInteraction.Message(Habit().Components), Done(1), done: true).Should().BeNull();

    [Fact]
    public void The_last_row_of_a_routine_with_more_open_habits_than_rows_doesnt_close_it()
    {
        var card = Routine(ReminderDm.MaxRoutineRows + 1);
        for (var i = 1; i <= ReminderDm.MaxRoutineRows; i++)
            card = CheckInButtonModule.RoutineAfterDone(FakeInteraction.Message(card.Components), Done(i), done: true)!;

        Ids(card).Should().Equal(Stop);
        card.Components.AllText().Should().Contain("and 1 more, all in `/today`");
    }

    [Theory]
    [InlineData("# Big", "\\# Big")]
    [InlineData("- item", "\\- item")]
    [InlineData("two\n# lines", "two # lines")]
    public void A_name_cannot_start_a_heading_or_a_list(string name, string shown) => EmberCard.Plain(name).Should().Be(shown);

    [Fact]
    public void A_closed_reminder_is_the_habits_name_and_a_small_line_in_the_same_colour()
    {
        var closed = SentMessage.Closed(FakeInteraction.Message(Habit("Read *daily*", "tidepool").Components), "Logged for today.\nKeep going.");

        closed.Components.AllText().Should().Be("**Read \\*daily\\***\n-# Logged for today.\n-# Keep going.");
        closed.Components.Buttons().Should().BeEmpty();
        closed.Components.Components.OfType<ContainerComponent>().Single().AccentColor.Should().Be((Color?)CardColors.For("tidepool"));
    }

    [Fact]
    public void After_stop_every_other_button_stays_and_turn_on_takes_its_place()
    {
        var card = Habit();

        var after = DiscordRemindersAsk.AfterStop(FakeInteraction.Message(card.Components), English, User);

        Ids(after).Should().Equal(Ids(card).Select(id => id == Stop ? TurnOn : id));
        after.Components.AllText().Should().EndWith(English.Get("discordreminders.command.off"));
    }

    [Fact]
    public void A_reminder_from_before_the_cards_becomes_one_and_keeps_its_text()
    {
        var old = FakeInteraction.Message(OldButtons(("Done: Water", Done(1)), ("Done: Read", Done(2)), ("Stop", Stop)), "Your **Morning** routine");

        var after = CheckInButtonModule.RoutineAfterDone(old, Done(1), done: true)!;
        Ids(after).Should().Equal(Done(2), Stop);
        after.Components.AllText().Should().Be("Your **Morning** routine");
        SentMessage.Closed(old, "Logged.").Components.AllText().Should().Be("Your **Morning** routine\n-# Logged.");

        var properties = new MessageProperties();
        after.ApplyTo(properties, old);
        properties.Flags.Value.Should().Be(MessageFlags.ComponentsV2);
        properties.Content.IsSpecified.Should().BeTrue("Discord refuses a card beside the old text");
        properties.Content.Value.Should().BeNull();
        properties.Embeds.Value.Should().BeEmpty();
    }

    [Fact]
    public void An_embed_from_before_the_cards_keeps_its_text_when_its_buttons_go()
    {
        var old = FakeInteraction.Message(OldButtons(("Okay", "fireside:ok:4:9")), embed: new EmbedBuilder().WithTitle("Thinking of you").WithDescription("Sam sent you warmth").Build());

        SentMessage.Edited(old, _ => null).Components.AllText().Should().Be("**Thinking of you**\nSam sent you warmth");
    }

    [Fact]
    public void Editing_a_card_leaves_the_old_text_fields_alone()
    {
        var properties = new MessageProperties();

        Habit().ApplyTo(properties, FakeInteraction.Message(Habit().Components));

        (properties.Content.IsSpecified, properties.Embeds.IsSpecified, properties.Attachments.IsSpecified).Should().Be((false, false, false));
    }
}
