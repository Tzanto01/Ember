using Discord;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.Messages;
using Ember.Core.Models;
using Ember.Core.Rules;
using FluentAssertions;

namespace Ember.Tests;

public class EmberCardTests
{
    [Fact]
    public void Each_theme_has_its_own_edge_colour_and_no_theme_means_Hearthlight()
    {
        UserSettings.Themes.Select(CardColors.For).Should().OnlyHaveUniqueItems();
        CardColors.For(null).Should().Be(CardColors.For("hearthlight"));
    }

    [Fact]
    public void A_full_page_with_the_longest_names_stays_within_Discords_limits()
    {
        var name = new string('*', Limits.HabitNameLength);
        var card = new EmberCard(CardColors.For(null)).Heading("Wednesday", "1 done", FireState.Kindled).Divider();
        for (var i = 0; i < EmberCard.RowsPerPage; i++)
            card.Row(name, new string('d', 60), Button($"row:{i}"), "<:ember_partly:1234567890123456789>");
        var built = card.Divider()
            .Buttons(Enumerable.Range(0, 7).Select(i => Button($"foot:{i}")))
            .Small("Page 1 of 13")
            .Build();

        var all = Flatten(built.Components.Components).ToList();
        all.Should().HaveCountLessThanOrEqualTo(ComponentBuilderV2.MaxChildCount);
        all.OfType<TextDisplayComponent>().Sum(t => t.Content.Length).Should().BeLessThanOrEqualTo(TextDisplayBuilder.MaxContentLength);
        all.OfType<ButtonComponent>().Should().HaveCount(EmberCard.RowsPerPage + 7);
    }

    [Fact]
    public void A_name_cannot_style_the_card()
    {
        var card = new EmberCard(CardColors.For(null)).Row("**loud**\n# _name_", null).Build();

        Flatten(card.Components.Components).OfType<TextDisplayComponent>().Single().Content
            .Should().Be(@"**\*\*loud\*\* # \_name\_**");
    }

    [Fact]
    public void Every_campfire_comes_with_its_picture()
    {
        foreach (var state in Enum.GetValues<FireState>())
        {
            var card = new EmberCard(CardColors.For(null)).Heading("Today", fire: state).Build();

            var file = card.Files.Should().ContainSingle().Subject;
            using var stream = file.Stream;
            stream.Length.Should().BePositive();
            Flatten(card.Components.Components).OfType<ThumbnailComponent>().Single().Media.Url.Should().Be($"attachment://{file.FileName}");
        }
    }

    private static ButtonBuilder Button(string id) => new ButtonBuilder().WithLabel("Done").WithCustomId(id).WithStyle(ButtonStyle.Success);

    private static IEnumerable<IMessageComponent> Flatten(IEnumerable<IMessageComponent> components)
        => components.SelectMany(c => new[] { c }
            .Concat(c is INestedComponent nested ? Flatten(nested.Components) : [])
            .Concat(c is SectionComponent section ? [section.Accessory] : []));
}
