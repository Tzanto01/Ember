using Discord;
using Ember.Bot;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using FluentAssertions;
using Microsoft.Extensions.Logging.Abstractions;

namespace Ember.Tests;

public class ShareCardTests
{
    private static readonly Texts English = BotTexts.English;

    /// <summary>The card's texts: heading, main line, days (none for a let-go habit), numbers and who shared it.</summary>
    private static string[] Card(Habit habit, IReadOnlySet<DateOnly>? lowDays = null, bool showStreaks = true, string username = "nico")
        => new ShareCard(English, new DayMarks(NullLogger<DayMarks>.Instance), new UserSettings { ShowStreaks = showStreaks, Timezone = "UTC", GraceDaysPerWeek = 1 },
                HabitFactory.Today, lowDays ?? new HashSet<DateOnly>())
            .Build(habit, username, picture: true).Components.Flatten().OfType<TextDisplayComponent>().Select(t => t.Content).ToArray();

    [Fact]
    public void ShareCard_ShowsLowDaysExactlyLikeKeptDays_SoLowDaysStayPrivate()
    {
        var habit = HabitFactory.Make((2, true), (4, false));
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today.AddDays(-3), HabitFactory.Today };

        var card = Card(habit, lowDays);

        card[2].Replace("\n", "").Should().EndWith("⚪🟠🟠⚪🟠");
        card[2].Should().NotContain("🌙").And.Subject.Split("🟠").Should().HaveCount(4);
        card[2].Split('\n').Should().HaveCount(3);
        card[3].Should().Contain("Last 30 days: **3/30**");
    }

    [Theory]
    [InlineData(true, "Last 30 days: **3/30**")]
    [InlineData(false, "**3 of the last 30 days**")]
    public void ShareCard_CountsLowDaysAsKeptInTheLast30Days_LikeHabitStreak(bool showStreaks, string expected)
    {
        var habit = HabitFactory.Make((2, true), (4, false));
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today.AddDays(-3), HabitFactory.Today };

        string.Join('\n', Card(habit, lowDays, showStreaks)).Should().Contain(expected);
    }

    [Fact]
    public void ShareCard_WithStreaksOn_LeadsWithTheStreakAndShowsTheBest()
    {
        var habit = HabitFactory.Make((0, true), (1, true), (2, true));

        var card = Card(habit);

        card[1].Should().Be("**3-day streak**");
        card[3].Should().Be("Last 30 days: **3/30** · Best ever: **3** · Total: **3**");
    }

    [Fact]
    public void ShareCard_WithStreaksOff_LeadsWithTheLast30DaysAndShowsNoStreak()
    {
        var habit = HabitFactory.Make((0, true), (1, true), (2, true));

        var card = Card(habit, showStreaks: false);

        card[1].Should().Be("**3 of the last 30 days**");
        card[3].Should().Be("Last 30 days: **3/30** · Total: **3**");
        string.Join('\n', card).Should().NotContainAny("streak", "Best");
    }

    /// <summary>Monthly, done on June 8 (Today is June 18).</summary>
    private static Habit DoneMonthly() => HabitFactory.Make(pausedUntilDaysAgo: null, FrequencyType.Monthly, weeklyTarget: null, (10, true));

    /// <summary>Every 2 weeks from Monday June 9: the period June 9 to 22 is open, the check-in on June 6 lies in the one before.</summary>
    private static Habit OpenEveryTwoWeeks()
    {
        var habit = HabitFactory.Make(pausedUntilDaysAgo: null, FrequencyType.Weekly, weeklyTarget: null, (12, true));
        habit.PeriodWeeks = 2;
        habit.PeriodAnchor = new DateOnly(2025, 6, 9);
        return habit;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ListProgress_OfAPeriodHabit_ShowsItsPeriodsProgress_NeverAStreak(bool showStreaks)
    {
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today };

        HabitText.ListProgress(English, DoneMonthly(), HabitFactory.Today, 1, lowDays, TimeZoneInfo.Utc, showStreaks)
            .Should().Be("This month: **1/1**");
        HabitText.ListProgress(English, OpenEveryTwoWeeks(), HabitFactory.Today, 1, lowDays, TimeZoneInfo.Utc, showStreaks)
            .Should().Be("These 2 weeks: **0/1**");
        HabitText.ListProgress(BotTexts.For(Languages.German), DoneMonthly(), HabitFactory.Today, 1, lowDays, TimeZoneInfo.Utc, showStreaks)
            .Should().Be("Diesen Monat: **1/1**");
    }

    [Fact]
    public void Stats_OfAPeriodHabit_ShowPeriodProgressAndTotal_WithoutStreakEvenWhenStreaksAreOn()
    {
        StatsReply.HabitStatsText(English, DoneMonthly(), HabitFactory.Today, 1, new HashSet<DateOnly>(), TimeZoneInfo.Utc, showStreaks: true)
            .Should().Be("This month: **1/1**\nTotal: **1**");
        StatsReply.HabitStatsText(English, OpenEveryTwoWeeks(), HabitFactory.Today, 1, new HashSet<DateOnly>(), TimeZoneInfo.Utc, showStreaks: true)
            .Should().Be("These 2 weeks: **0/1**\nTotal: **1**");
    }

    [Fact]
    public void ShareCard_OfAPeriodHabit_ShowsItsPeriod_AndLowDaysNotAsKept()
    {
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today.AddDays(-3) };

        var card = Card(DoneMonthly(), lowDays);

        card[0].Should().EndWith("\nonce a month");
        card[1].Should().Be("This month: **1/1**");
        card[2].Split("🟠").Should().HaveCount(2, "only the check-in is kept; a low day isn't for a period habit");
        card[3].Should().Be("Total: **1**");
    }

    [Fact]
    public void ShareCard_ShowsNamesAsPlainText()
    {
        var habit = HabitFactory.Make((0, true));
        habit.Name = "[Read](https://example.test)";

        var card = Card(habit, username: "*nico*");

        card[0].Should().StartWith("## ").And.NotContain("https://");
        card[4].Should().Be("-# Shared by \\*nico\\* with Ember");
    }

    [Fact]
    public void ShareCard_OfALetGoHabit_ShowsItsFreeDays_WithoutADayByDayView()
    {
        var habit = HabitFactory.Make();
        habit.Kind = HabitKind.LetGo;

        var card = Card(habit);

        card.Should().HaveCount(4);
        card[1].Should().Contain("days without");
    }

    [Theory]
    [InlineData(true, "Streak: **2** days · Last 7: **2/7**")]
    [InlineData(false, "Last 7: **2/7**")]
    public void ListProgress_ShowsTheStreakOnlyWhenStreaksAreOn(bool showStreaks, string expected)
    {
        var habit = HabitFactory.Make((0, true), (1, true));

        HabitText.ListProgress(Ember.Bot.BotTexts.English, habit, HabitFactory.Today, 1, new HashSet<DateOnly>(), TimeZoneInfo.Utc, showStreaks)
            .Should().Be(expected);
    }
}
