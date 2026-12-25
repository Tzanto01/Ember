using Discord;
using Ember.Bot;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Jobs;
using Ember.Bot.Modules;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>
/// Every Discord surface that lists a user's habits works up to <see cref="Limits.HabitsPerUser"/> although Discord caps a select menu at
/// 25 options and a message at 40 components and 4000 characters, and the bot says the cap before a new habit's form.
/// </summary>
[Collection("Integration")]
public class HabitLimitBotTests
{
    private const ulong Owner = 4646;
    private static readonly Texts English = BotTexts.English;

    private static List<Habit> Habits(int count, string name = "Habit", HabitKind kind = HabitKind.Build)
        => Enumerable.Range(1, count).Select(i => new Habit
        {
            Id = TestIds.Habit(i), Name = $"{name} {i:000}", Kind = kind, CreatedAt = new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMinutes(i),
        }).ToList();

    private static List<SelectMenuComponent> Menus(MessageComponent components)
        => components.Flatten().OfType<SelectMenuComponent>().ToList();

    private static List<ButtonComponent> Buttons(MessageComponent components)
        => components.Components.OfType<ActionRowComponent>().SelectMany(r => r.Components).OfType<ButtonComponent>().ToList();

    [Theory]
    [InlineData(1, 1)]
    [InlineData(25, 1)]
    [InlineData(26, 2)]
    [InlineData(100, 4)]
    public void The_habit_picker_offers_every_habit_once_in_order_across_menus_of_25(int count, int menuCount)
    {
        var habits = Habits(count);

        var menus = Menus(HabitModule.BuildHabitPicker(English, habits, HabitIds.SelectDelete, "Pick one").Build());

        menus.Should().HaveCount(menuCount);
        menus[0].CustomId.Should().Be(HabitIds.SelectDelete, "the first menu keeps the id older messages carry");
        menus.Select(m => m.CustomId).Should().OnlyHaveUniqueItems();
        menus.SelectMany(m => m.Options).Select(o => o.Value).Should().Equal(habits.Select(h => h.Id.ToString()));
        menus.Should().OnlyContain(m => m.MaxValues == 1);
    }

    [Fact]
    public void The_habit_picker_numbers_its_menus_only_when_there_are_several()
    {
        Menus(HabitModule.BuildHabitPicker(English, Habits(25), HabitIds.SelectEdit, "Pick one").Build()).Single().Placeholder.Should().Be("Pick one");

        Menus(HabitModule.BuildHabitPicker(English, Habits(60), HabitIds.SelectEdit, "Pick one").Build()).Select(m => m.Placeholder)
            .Should().Equal("Pick one (1–25)", "Pick one (26–50)", "Pick one (51–60)");
    }

    [Theory]
    [InlineData(25, 1)]
    [InlineData(26, 2)]
    [InlineData(100, 4)]
    public void The_missed_day_chooser_offers_every_open_habit_and_keeps_its_buttons_below(int count, int menuCount)
    {
        var open = Habits(count);

        var picker = ReflectDismissModule.Picker(English, CardColors.For(null), "Which habits?", Owner, "20270115", open).Components;

        var menus = Menus(picker);
        menus.Should().HaveCount(menuCount);
        menus[0].CustomId.Should().Be(ReflectIds.Pick(Owner, "20270115"));
        menus.SelectMany(m => m.Options).Select(o => o.Value).Should().Equal(open.Select(h => h.Id.ToString()));
        menus.Should().OnlyContain(m => m.MaxValues == m.Options.Count, "several habits of one menu can be logged at once");
        picker.Buttons().Select(b => b.CustomId).Should().Equal(ReflectIds.Low(Owner, "20270115"), ReflectIds.Dismiss(Owner));
    }

    [Fact]
    public void A_list_page_of_eight_free_let_go_habits_keeps_its_buttons_and_the_page_buttons_inside_five_rows()
    {
        var letGo = Habits(ListReply.PageSize, kind: HabitKind.LetGo);

        var components = PageButtons.Add(LetGoButtons.List(English, letGo, new DateOnly(2027, 1, 15), TimeZoneInfo.Utc), English, page: 0, pages: 13,
            HabitIds.ListPage).Build();

        components.Components.Should().HaveCountLessThanOrEqualTo(ComponentBuilder.MaxActionRowCount);
        var ids = Buttons(components).Select(b => b.CustomId).ToList();
        ids.Should().OnlyHaveUniqueItems();
        ids.Should().HaveCount(2 * ListReply.PageSize + 2, "a slip and a made-it button per habit, then back and next");
        ids.TakeLast(2).Should().Equal(HabitIds.ListPage(0), HabitIds.ListPage(1));
    }

    private static Card WeekCard(WeeklySummary.UserSummary summary)
        => new WeekCard(English, new DayMarks(NullLogger<DayMarks>.Instance), new UserSettings(), new DateOnly(2027, 1, 16), "https://ember.example").Build(summary);

    [Fact]
    public void The_weekly_recap_with_100_long_habits_and_100_let_go_habits_stays_inside_Discords_limits_and_counts_the_rest()
    {
        var longName = new string('_', Limits.HabitNameLength - 4);
        var build = Habits(100, longName).Select(h => new WeeklySummary.HabitSummary(h, 7, 7, 7, 0, [])).ToList();
        var letGo = Habits(100, longName, HabitKind.LetGo).Select(h => new WeeklySummary.LetGoSummary(h, 12)).ToList();

        var card = WeekCard(new(build, 700, 700, letGo)).Components;

        card.Flatten().OfType<TextDisplayComponent>().Sum(t => t.Content.Length).Should().BeLessThanOrEqualTo(CardComponents.MaxText);
        var lines = card.AllText().Split('\n');
        var shownLetGo = lines.Count(l => l.StartsWith("🌿") && l.Contains("days without"));
        lines.Should().Contain($"🌿 and {100 - shownLetGo} more").And.Contain($"and {100 - lines.Count(l => l.Contains("**7/7**"))} more");
    }

    [Theory]
    [InlineData(8, true)]
    [InlineData(9, false)]
    public void The_weekly_recap_shows_the_days_of_up_to_eight_habits_and_a_line_each_beyond(int count, bool withDays)
    {
        var days = Enumerable.Range(0, 7).Select(i => new HabitDay(new DateOnly(2027, 1, 10).AddDays(i), i == 0 ? DayState.Done : DayState.NotDone, i == 0, i == 0 ? 1 : 0)).ToList();
        var build = Habits(count).Select(h => new WeeklySummary.HabitSummary(h, 1, 7, 0, 0, days)).ToList();

        var text = WeekCard(new(build, count, 7 * count, [])).Components.AllText();

        text.Split("🟠⚪⚪⚪⚪⚪⚪").Should().HaveCount(withDays ? count + 1 : 1);
        text.Split("**1/7**").Should().HaveCount(count + 1);
    }

    [DockerFact]
    public async Task The_missed_day_check_in_for_100_open_long_named_habits_is_still_sent_and_counts_the_ones_it_leaves_out()
    {
        // 01:00 UTC on Jan 14 is 10:00 in Tokyo, the reflection hour.
        await using var host = await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(new DateTimeOffset(2026, 1, 14, 1, 0, 0, TimeSpan.Zero)));
        var longName = new string('x', 90);
        await host.WithScopeAsync(async sp =>
        {
            var user = new User { Id = TestUsers.Id(4747), Logins = TestUsers.Discord(4747), DiscordReminders = true, Settings = new() { Timezone = "Asia/Tokyo" } };
            foreach (var habit in Habits(Limits.HabitsPerUser, longName))
                user.Habits.Add(new Habit { Name = habit.Name, CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc) });
            sp.GetRequiredService<Ember.Core.Data.EmberDbContext>().Users.Add(user);
            await sp.GetRequiredService<Ember.Core.Data.EmberDbContext>().SaveChangesAsync();
        });

        await host.RunJobAsync(MissedDayReflectionJob.Key);

        var text = host.Discord.Messages.Should().ContainSingle().Which.Text;
        text.Length.Should().BeLessThanOrEqualTo(CardComponents.MaxText);
        var listed = text.Split('\n').Count(l => l.Contains(longName));
        listed.Should().BeGreaterThan(0);
        text.Should().Contain($"• and {Limits.HabitsPerUser - listed} more");
    }

    private static async Task<Guid> SeedAsync(IntegrationTestHost host, int count) => await host.WithScopeAsync(async sp =>
    {
        var service = sp.GetRequiredService<HabitService>();
        await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, Owner));
        var userId = await service.FindDiscordUserAsync(Owner);
        for (var i = 1; i <= count; i++)
            await service.AddHabitAsync(userId, $"Habit {i:000}", null);
        return userId;
    });

    private static Task<BotReplies> HabitCommandAsync(IntegrationTestHost host, Func<RecordingHabitModule, Task> call)
        => host.WithScopeAsync(async sp =>
        {
            var replies = new BotReplies();
            var module = BotHandlers.Attach(new RecordingHabitModule(sp, replies), Owner, slash: true);
            await BotHandlers.RunAsync(() => call(module));
            return replies;
        });

    [DockerFact]
    public async Task At_the_cap_habit_add_and_habit_template_say_so_before_any_form_and_one_below_the_template_picker_opens()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(new DateTimeOffset(2027, 1, 15, 12, 0, 0, TimeSpan.Zero)));
        var userId = await SeedAsync(host, Limits.HabitsPerUser - 1);

        var below = await HabitCommandAsync(host, m => m.TemplateAsync());
        BotHandlers.ComponentIds(below.Sent.Single().Components).Should().Equal(HabitIds.TemplateSelect);

        await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().AddHabitAsync(userId, "The last one", null));
        var limit = English.Format("habit.limit", Limits.HabitsPerUser);

        foreach (var command in new Func<RecordingHabitModule, Task>[] { m => m.AddAsync(), m => m.TemplateAsync() })
        {
            var reply = (await HabitCommandAsync(host, command)).Sent.Single();
            reply.Text.Should().Be(limit);
            reply.Components.Should().BeNull();
            reply.Ephemeral.Should().BeTrue();
        }
    }

    [DockerFact]
    public async Task At_the_cap_habit_list_and_habit_streak_answer_with_one_page_and_page_through_every_habit()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(new DateTimeOffset(2027, 1, 15, 12, 0, 0, TimeSpan.Zero)));
        var userId = await SeedAsync(host, Limits.HabitsPerUser);

        var list = (await HabitCommandAsync(host, m => m.ListAsync())).Sent.Should().ContainSingle().Subject;
        list.Embed!.Title.Should().Be("Your Habits (page 1/13)");
        Buttons(list.Components!).Select(b => (b.CustomId, b.IsDisabled)).Should().Equal((HabitIds.ListPage(0), true), (HabitIds.ListPage(1), false));

        var stats = (await HabitCommandAsync(host, m => m.StreakAsync())).Sent.Should().ContainSingle().Subject;
        stats.Embed!.Title.Should().Be("Your Habit Stats (page 1/17)");
        Buttons(stats.Components!).Select(b => b.CustomId).Should().Equal(HabitIds.Streaks(show: true), HabitIds.StatsPage(0), HabitIds.StatsPage(1));

        await host.WithScopeAsync(async sp =>
        {
            var service = sp.GetRequiredService<HabitService>();
            var settings = sp.GetRequiredService<UserSettingsService>();
            var listed = new List<string>();
            for (var page = 0; page < 13; page++)
                listed.AddRange((await ListReply.RenderAsync(English, service, settings, userId, page))!.Value.Page.Fields.Select(f => f.Name));
            listed.Should().HaveCount(Limits.HabitsPerUser);
            for (var i = 1; i <= Limits.HabitsPerUser; i++)
                listed.Should().ContainSingle(name => name.Contains($"Habit {i:000}"));

            var last = (await ListReply.RenderAsync(English, service, settings, userId, page: 40))!.Value;
            last.Page.Title.Should().Be("Your Habits (page 13/13)");
            Buttons(last.Components).Select(b => (b.CustomId, b.IsDisabled)).Should().Equal((HabitIds.ListPage(11), false), (HabitIds.ListPage(12), true));

            var lastStats = (await StatsReply.RenderAsync(English, service, settings, userId, page: 16))!.Value.Page;
            lastStats.Fields.Should().HaveCount(Limits.HabitsPerUser - 16 * StatsReply.PageSize);
        });
    }
}
