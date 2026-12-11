using Ember.Bot;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Modules;
using Ember.Core.Localization;
using Ember.Core.Models;
using FluentAssertions;

namespace Ember.Tests;

public class ShareCardTests
{
    private static readonly Texts English = BotTexts.English;

    [Fact]
    public void ShareCard_ShowsLowDaysExactlyLikeKeptDays_SoLowDaysStayPrivate()
    {
        var habit = HabitFactory.Make((2, true), (4, false));
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today.AddDays(-3), HabitFactory.Today };

        var description = HabitSelectModule.BuildShareEmbed(Ember.Bot.BotTexts.English, habit, 1, "nico", HabitFactory.Today, lowDays, showStreaks: true, TimeZoneInfo.Utc).Description;
        var grid = description.Split("\n\n")[1];

        grid.Should().NotContain("🟥").And.NotContain("🌙");
        grid.Replace("\n", "").Should().EndWith("⬛🟩🟩⬜🟩");
        grid.Split("🟩").Length.Should().Be(4);
        description.Should().Contain("Last 30 days: **3/30**");
    }

    [Theory]
    [InlineData(true, "Last 30 days: **3/30**")]
    [InlineData(false, "**3 of the last 30 days**")]
    public void ShareCard_CountsLowDaysAsKeptInTheLast30Days_LikeHabitStreak(bool showStreaks, string expected)
    {
        var habit = HabitFactory.Make((2, true), (4, false));
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today.AddDays(-3), HabitFactory.Today };

        HabitSelectModule.BuildShareEmbed(Ember.Bot.BotTexts.English, habit, 1, "nico", HabitFactory.Today, lowDays, showStreaks, TimeZoneInfo.Utc)
            .Description.Should().Contain(expected);
    }

    [Fact]
    public void ShareCard_WithStreaksOn_LeadsWithTheStreakAndShowsTheBest()
    {
        var habit = HabitFactory.Make((0, true), (1, true), (2, true));

        var description = HabitSelectModule.BuildShareEmbed(Ember.Bot.BotTexts.English, habit, 1, "nico", HabitFactory.Today, new HashSet<DateOnly>(), showStreaks: true, TimeZoneInfo.Utc).Description;

        description.Should().StartWith("**3-day streak** 🔥\n")
            .And.EndWith("Last 30 days: **3/30** · Best ever: **3** · Total: **3**");
    }

    [Fact]
    public void ShareCard_WithStreaksOff_LeadsWithTheLast30DaysAndShowsNoStreak()
    {
        var habit = HabitFactory.Make((0, true), (1, true), (2, true));

        var description = HabitSelectModule.BuildShareEmbed(Ember.Bot.BotTexts.English, habit, 1, "nico", HabitFactory.Today, new HashSet<DateOnly>(), showStreaks: false, TimeZoneInfo.Utc).Description;

        description.Should().StartWith("**3 of the last 30 days**\n")
            .And.EndWith("Last 30 days: **3/30** · Total: **3**");
        description.Should().NotContainAny("streak", "Best", "🔥");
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
    public void ShareCard_OfAPeriodHabit_ShowsItsPeriod_UnloggedDaysAsRest_AndLowDaysNotAsKept()
    {
        var lowDays = new HashSet<DateOnly> { HabitFactory.Today.AddDays(-3) };

        var embed = HabitSelectModule.BuildShareEmbed(English, DoneMonthly(), 1, "nico", HabitFactory.Today, lowDays, showStreaks: true, TimeZoneInfo.Utc);
        var parts = embed.Description.Split("\n\n");

        embed.Title.Should().Contain("_(once a month)_");
        parts[0].Should().Be("This month: **1/1**");
        parts[1].Should().NotContain("⬛").And.NotContain("🔥");
        parts[1].Split("🟩").Length.Should().Be(2, "only the check-in is kept; a low day isn't for a period habit");
        parts[2].Should().Be("Total: **1**");
    }

    [Fact]
    public void ShareCard_OfAWeeklyHabit_ShowsUnloggedClosedDaysAsRest_NotMissed()
    {
        var weekly = HabitFactory.Make(pausedUntilDaysAgo: null, FrequencyType.Weekly, weeklyTarget: 3, (5, true));

        var grid = HabitSelectModule.BuildShareEmbed(English, weekly, 1, "nico", HabitFactory.Today, new HashSet<DateOnly>(), showStreaks: true, TimeZoneInfo.Utc)
            .Description.Split("\n\n")[1];

        grid.Should().NotContain("⬛");
        grid.Replace("\n", "").Should().EndWith("🟩▫️▫️▫️⬜⬜");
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
