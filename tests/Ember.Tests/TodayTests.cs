using Discord;
using Ember.Bot;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Modules;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

[Collection("Integration")]
public class TodayTests
{
    private const ulong User = 161;
    private const string Day = "20270115";
    private static readonly DateOnly Today = new(2027, 1, 15);
    private static readonly DayMarks Marks = new(NullLogger<DayMarks>.Instance);

    private static Task<IntegrationTestHost> HostAsync() =>
        IntegrationTestHost.CreateAsync(start: false, time: new FakeTimeProvider(new DateTimeOffset(2027, 1, 15, 12, 0, 0, TimeSpan.Zero)));

    private static Task<Guid> SeedAsync(IntegrationTestHost host, string name, int timesPerDay = 1, HabitKind kind = HabitKind.Build, bool consent = true)
        => host.WithScopeAsync(async sp =>
        {
            var userId = await TestUsers.ResolveOrCreateAsync(sp, User);
            var db = sp.GetRequiredService<EmberDbContext>();
            if (consent) await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(userId);
            var habit = new Habit { UserId = userId, Name = name, TimesPerDay = timesPerDay, Kind = kind, CreatedAt = new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
            db.Habits.Add(habit);
            await db.SaveChangesAsync();
            return habit.Id;
        });

    private static Task<RecordingTodayModule> RunAsync(IntegrationTestHost host, Func<RecordingTodayModule, Task> call) => host.WithScopeAsync(async sp =>
    {
        var module = BotHandlers.Attach(new RecordingTodayModule(sp), User);
        await call(module);
        return module;
    });

    private static Task<List<HabitLog>> LogsAsync(IntegrationTestHost host)
        => host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().HabitLogs.AsNoTracking().ToListAsync());

    private static IEnumerable<string?> Ids(Card card) => card.Components.Flatten().OfType<ButtonComponent>().Select(b => b.CustomId);

    [DockerFact]
    public async Task One_tap_logs_a_habit_a_second_one_changes_nothing_and_undo_takes_it_back()
    {
        await using var host = await HostAsync();
        var habit = await SeedAsync(host, "Read");

        var opened = await RunAsync(host, m => m.TodayAsync());
        Ids(opened.Card).Should().Contain(TodayIds.Count(habit, Today, 0, 1, 0));

        await RunAsync(host, m => m.OnCountAsync(habit.ToString(), Day, 0, 1, 0));
        var tapped = await RunAsync(host, m => m.OnCountAsync(habit.ToString(), Day, 0, 1, 0));
        (await LogsAsync(host)).Should().ContainSingle().Which.Should().Match<HabitLog>(l => l.Completed && l.Count == 1 && l.Date == Today);
        tapped.Card.Components.AllText().Should().Contain("That's everything for today.");
        tapped.Card.Files.Single().FileName.Should().Be(BotArt.FireFile(FireState.Full));
        Ids(tapped.Card).Should().Contain(TodayIds.Count(habit, Today, 1, 0, 0));

        var undone = await RunAsync(host, m => m.OnCountAsync(habit.ToString(), Day, 1, 0, 0));
        (await LogsAsync(host)).Should().BeEmpty();
        undone.Card.Files.Single().FileName.Should().Be(BotArt.FireFile(FireState.Embers));
        Ids(undone.Card).Should().Contain(TodayIds.Count(habit, Today, 0, 1, 0));
    }

    [DockerFact]
    public async Task A_habit_with_several_times_counts_up_and_offers_undo_before_it_is_done()
    {
        await using var host = await HostAsync();
        var water = await SeedAsync(host, "Water", timesPerDay: 3);
        await SeedAsync(host, "Read");

        var tapped = await RunAsync(host, m => m.OnCountAsync(water.ToString(), Day, 0, 1, 0));

        tapped.Card.Components.AllText().Should().Contain("1 of 3 today").And.Contain("1 checked in today");
        tapped.Card.Files.Single().FileName.Should().Be(BotArt.FireFile(FireState.Kindled));
        Ids(tapped.Card).Should().Contain([TodayIds.Count(water, Today, 1, 2, 0), TodayIds.Count(water, Today, 1, 0, 0)]);
    }

    [DockerFact]
    public async Task A_card_that_is_behind_the_app_only_catches_up()
    {
        await using var host = await HostAsync();
        var water = await SeedAsync(host, "Water", timesPerDay: 3);
        await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().SetCountAsync(await TestUsers.UserIdAsync(sp, User), water, Today, 3));

        var tapped = await RunAsync(host, m => m.OnCountAsync(water.ToString(), Day, 0, 1, 0));

        (await LogsAsync(host)).Single().Should().Match<HabitLog>(l => l.Completed && l.Count == 3);
        tapped.Card.Components.AllText().Should().Contain("3 of 3 today");
    }

    [DockerFact]
    public async Task A_card_from_yesterday_changes_nothing_and_turns_into_todays()
    {
        await using var host = await HostAsync();
        var habit = await SeedAsync(host, "Read");

        var tapped = await RunAsync(host, m => m.OnCountAsync(habit.ToString(), "20270114", 0, 1, 0));

        (await LogsAsync(host)).Should().BeEmpty();
        tapped.Card.Components.AllText().Should().Contain("A new day has started");
        Ids(tapped.Card).Should().Contain(TodayIds.Count(habit, Today, 0, 1, 0));
    }

    [DockerFact]
    public async Task Without_consent_every_tap_asks_for_it_and_stores_nothing()
    {
        await using var host = await HostAsync();
        var build = await SeedAsync(host, "Read", consent: false);
        var letGo = await SeedAsync(host, "Sugar", kind: HabitKind.LetGo, consent: false);

        foreach (var call in new Func<RecordingTodayModule, Task>[]
        {
            m => m.OnCountAsync(build.ToString(), Day, 0, 1, 0), m => m.DoneAsync("Read"), m => m.DoneAsync("Sugar"),
            m => m.OnMadeItAsync(letGo.ToString(), Day, "on", 0), m => m.OnSlipAsync(Day, 0, [letGo.ToString()]), m => m.OnLowDayAsync(Day, "on", 0),
        })
        {
            var module = await RunAsync(host, call);
            module.AskedConsent.Should().BeTrue();
            module.Cards.Should().BeEmpty();
        }

        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            (await db.HabitLogs.CountAsync() + await db.MadeItDays.CountAsync() + await db.HabitSlips.CountAsync() + await db.DayMarks.CountAsync()).Should().Be(0);
        });
    }

    [DockerFact]
    public async Task Another_persons_habit_cannot_be_changed()
    {
        await using var host = await HostAsync();
        var habit = await SeedAsync(host, "Piano");

        await host.WithScopeAsync(async sp =>
        {
            var module = BotHandlers.Attach(new RecordingTodayModule(sp), User + 1);
            await module.OnCountAsync(habit.ToString(), Day, 0, 1, 0);
            module.Card.Components.AllText().Should().Contain("Couldn't find that habit.").And.NotContain("Piano");
        });

        (await LogsAsync(host)).Should().BeEmpty();
    }

    [DockerFact]
    public async Task A_low_day_banks_the_fire_and_can_be_cleared()
    {
        await using var host = await HostAsync();
        await SeedAsync(host, "Read");

        var marked = await RunAsync(host, m => m.OnLowDayAsync(Day, "on", 0));
        marked.Card.Components.AllText().Should().Contain("Resting today").And.Contain("medication reminders too");
        marked.Card.Files.Single().FileName.Should().Be(BotArt.FireFile(FireState.Banked));

        var cleared = await RunAsync(host, m => m.OnLowDayAsync(Day, "off", 0));
        cleared.Card.Files.Single().FileName.Should().Be(BotArt.FireFile(FireState.Embers));
        Ids(cleared.Card).Should().Contain(TodayIds.LowDay(Today, on: true, 0));
    }

    [DockerFact]
    public async Task A_let_go_habit_can_be_marked_made_it_and_a_slip_noted()
    {
        await using var host = await HostAsync();
        var habit = await SeedAsync(host, "Sugar", kind: HabitKind.LetGo);

        var made = await RunAsync(host, m => m.OnMadeItAsync(habit.ToString(), Day, "on", 0));
        Ids(made.Card).Should().Contain(TodayIds.MadeIt(habit, Today, on: false, 0));

        var slipped = await RunAsync(host, m => m.OnSlipAsync(Day, 0, [habit.ToString()]));
        slipped.Card.Components.AllText().Should().Contain("Noted. Your longest stretch so far is 14 days.").And.Contain("Starting again, gently");
        Ids(slipped.Card).Should().NotContain(id => id != null && id.StartsWith("today:madeit"));
    }

    [DockerFact]
    public async Task Done_finds_a_habit_by_its_name_part_or_suggestion_and_never_guesses()
    {
        await using var host = await HostAsync();
        var book = await SeedAsync(host, "Read a book");
        await SeedAsync(host, "Read the news");
        var water = await SeedAsync(host, "Water", timesPerDay: 2);

        (await RunAsync(host, m => m.DoneAsync("read"))).Card.Components.AllText().Should().Contain("couldn't find a habit called “read”");
        (await LogsAsync(host)).Should().BeEmpty();

        (await RunAsync(host, m => m.DoneAsync("BOOK"))).Card.Components.AllText().Should().Contain("Read a book is done for today.");
        (await RunAsync(host, m => m.DoneAsync(book.ToString()))).Card.Components.AllText().Should().Contain("Read a book is already done today.");
        (await RunAsync(host, m => m.DoneAsync(water.ToString()))).Card.Components.AllText().Should().Contain("Water: 1 of 2 today.");
        (await LogsAsync(host)).Select(l => (l.HabitId, l.Count)).Should().BeEquivalentTo([(book, 1), (water, 1)]);
    }

    [DockerFact]
    public async Task Done_asks_for_a_pick_when_two_habits_share_a_name_and_offers_undo_for_one_that_is_not_for_today()
    {
        await using var host = await HostAsync();
        await SeedAsync(host, "Walk");
        await SeedAsync(host, "walk");
        var paused = await SeedAsync(host, "Run");
        await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().PauseHabitAsync(await TestUsers.UserIdAsync(sp, User), paused, Today));

        await RunAsync(host, m => m.DoneAsync("walk"));
        (await LogsAsync(host)).Should().BeEmpty();

        Ids((await RunAsync(host, m => m.DoneAsync("run"))).Card).Should().Contain(TodayIds.Count(paused, Today, 1, 0, 0));
    }

    [Fact]
    public void Let_go_habits_follow_the_accounts_order_and_a_cut_name_keeps_its_emoji_whole()
    {
        Habit LetGo(string name) => new() { Name = name, Kind = HabitKind.LetGo, CreatedAt = new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
        Habit[] habits = [LetGo("Sugar"), LetGo("Alcohol"), LetGo("News")];
        TodayCard Card(List<string>? order) => new(BotTexts.English, Marks, new UserSettings { TodayOrder = order }, Today, habits, [], new HashSet<DateOnly>(), null);

        Card(null).Rows.Select(h => h.Name).Should().Equal("Alcohol", "News", "Sugar");
        Card([$"h:{habits[2].Id}", $"h:{habits[0].Id}"]).Rows.Select(h => h.Name).Should().Equal("News", "Sugar", "Alcohol");
        HabitText.Shortened("ab🌿cd", 4).Should().Be("ab…");
    }

    [DockerFact]
    public async Task Someone_without_an_account_gets_an_empty_day_and_no_account()
    {
        await using var host = await HostAsync();

        var opened = await RunAsync(host, m => m.TodayAsync());

        opened.Card.Components.AllText().Should().Contain("/habit add");
        (await host.WithScopeAsync(sp => sp.GetRequiredService<EmberDbContext>().Users.CountAsync())).Should().Be(0);
    }

    [Fact]
    public void The_fullest_page_stays_within_Discords_limits_and_every_button_differs()
    {
        var routine = new Routine { Id = Guid.NewGuid(), Name = new string('_', Limits.RoutineNameLength) };
        var habits = Enumerable.Range(0, Limits.HabitsPerUser).Select(i => new Habit
        {
            Name = new string('*', Limits.HabitNameLength),
            Kind = i % 2 == 0 ? HabitKind.Build : HabitKind.LetGo,
            TimesPerDay = i % 2 == 0 ? 10 : 1,
            RoutineId = i % 2 == 0 ? routine.Id : null,
            CreatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            Logs = [new HabitLog { Date = Today, Count = 1 }, .. Enumerable.Range(1, 300).Select(d => new HabitLog { Date = Today.AddDays(-d), Completed = true, Count = 10 })],
        }).ToList();
        routine.Habits = [.. habits.Where(h => h.RoutineId is not null)];
        var card = new TodayCard(BotTexts.For("de"), Marks, new UserSettings { ShowStreaks = true }, Today, habits, [routine], new HashSet<DateOnly>(), "https://ember.example");

        var pages = (Limits.HabitsPerUser + EmberCard.RowsPerPage - 1) / EmberCard.RowsPerPage;
        var seen = new List<string>();
        for (var page = 0; page < pages; page++)
        {
            var undo = card.Rows[page * EmberCard.RowsPerPage];
            var built = card.Build(page, new TodayNews(BotTexts.For("de").Get("today.low.marked"), undo.Id)).Components;

            var all = built.Flatten().ToList();
            all.Should().HaveCountLessThanOrEqualTo(ComponentBuilderV2.MaxChildCount);
            built.AllText().Length.Should().BeLessThanOrEqualTo(TextDisplayBuilder.MaxContentLength);
            var ids = all.OfType<IInteractableComponent>().Select(c => c.CustomId).OfType<string>().ToList();
            ids.Should().OnlyHaveUniqueItems().And.OnlyContain(id => id.Length <= 100);
            seen.AddRange(ids);
        }
        habits.Should().OnlyContain(h => seen.Any(id => id.Contains(h.Id.ToString())), "every habit is on one of the pages");
    }

    [Fact]
    public void Suggestions_are_the_open_habits_whose_name_matches()
    {
        Habit Build(string name, bool done = false) => new()
        {
            Name = name, CreatedAt = new DateTime(2027, 1, 1, 0, 0, 0, DateTimeKind.Utc), Logs = done ? [new HabitLog { Date = Today, Completed = true, Count = 1 }] : [],
        };
        var card = new TodayCard(BotTexts.English, Marks, new UserSettings(), Today, [Build("Café"), Build("Cafe done", done: true), Build("Walk")], [],
            new HashSet<DateOnly>(), null);

        TodayModule.OpenHabits.Suggest(card, "cafe").Select(s => s.Name).Should().Equal("Café");
        TodayModule.OpenHabits.Suggest(card, "").Select(s => s.Name).Should().Equal("Café", "Walk");
    }

    private sealed class RecordingTodayModule(IServiceProvider services) : TodayModule(services)
    {
        public List<Card> Cards { get; } = [];

        public Card Card => Cards.Single();

        public bool AskedConsent { get; private set; }

        internal override Task SendAsync(Card card)
        {
            Cards.Add(card);
            return Task.CompletedTask;
        }

        internal override Task UpdateAsync(Card card) => SendAsync(card);

        internal override Task AskConsentAsync()
        {
            AskedConsent = true;
            return Task.CompletedTask;
        }
    }
}
