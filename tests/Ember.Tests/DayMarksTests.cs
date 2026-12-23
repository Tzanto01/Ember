using Discord;
using Ember.Bot.Discord.Art;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;

namespace Ember.Tests;

public class DayMarksTests
{
    private DayMarks _marks = new(NullLogger<DayMarks>.Instance);
    private readonly List<Emote> _owned = [];
    private readonly List<string> _uploaded = [];

    [Fact]
    public async Task The_first_start_uploads_every_mark_and_the_next_one_none()
    {
        await SyncAsync();
        _uploaded.Should().HaveCount(Enum.GetValues<DayMark>().Length);
        _marks.Row([DayMark.Done, DayMark.Open]).Should().MatchRegex(@"^<:ember_done:\d+><:ember_open:\d+>$");

        var row = _marks.Row(Enum.GetValues<DayMark>());

        _uploaded.Clear();
        _marks = new DayMarks(NullLogger<DayMarks>.Instance);
        await SyncAsync();
        _uploaded.Should().BeEmpty();
        _marks.Row(Enum.GetValues<DayMark>()).Should().Be(row);
    }

    [Fact]
    public async Task Without_uploads_every_mark_has_a_plain_emoji_of_its_own()
    {
        var plain = Enum.GetValues<DayMark>().Select(_marks.Text).ToList();
        plain.Should().OnlyHaveUniqueItems().And.NotContain(t => t.StartsWith('<'));

        await SyncAsync(failing: "ember_low");
        _marks.Text(DayMark.Low).Should().Be(plain[(int)DayMark.Low]);
        _marks.Text(DayMark.Done).Should().StartWith("<:ember_done:");
    }

    private Task SyncAsync(string? failing = null) => _marks.SyncAsync(
        () => Task.FromResult<IReadOnlyCollection<Emote>>([.. _owned]),
        (name, picture) =>
        {
            if (name == failing) throw new HttpRequestException("refused");
            picture.Stream.Length.Should().BePositive();
            _uploaded.Add(name);
            _owned.Add(Emote.Parse($"<:{name}:{_owned.Count + 1}>"));
            return Task.FromResult(_owned[^1]);
        });
}
