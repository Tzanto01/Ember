using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;

namespace Ember.Tests;

/// <summary>A habit's "Started on" (or, for a let-go habit, "Letting go since") day (<see cref="Habit.StartedOn"/>): the rules, the validation and the service writes.</summary>
[Collection("Integration")]
public class StartedOnTests
{
    private static readonly DateOnly Today = new(2027, 3, 17);
    private static readonly TimeZoneInfo Berlin = TimeZoneInfo.FindSystemTimeZoneById("Europe/Berlin");

    private static Habit Habit(DateOnly? startedOn, string createdUtc = "2027-03-17T12:00:00Z")
        => new() { Name = "Run", CreatedAt = DateTime.Parse(createdUtc).ToUniversalTime(), StartedOn = startedOn };

    [Fact]
    public void Without_a_chosen_day_a_habit_starts_on_its_creation_day_in_the_users_timezone()
    {
        var habit = Habit(null, "2027-03-16T23:30:00Z");

        HabitRules.StartDate(habit, TimeZoneInfo.Utc).Should().Be(new DateOnly(2027, 3, 16));
        HabitRules.StartDate(habit, Berlin).Should().Be(new DateOnly(2027, 3, 17));
    }

    [Fact]
    public void A_chosen_day_wins_over_the_creation_day_whatever_the_timezone()
    {
        var habit = Habit(new DateOnly(2027, 1, 5));

        (HabitRules.StartDate(habit, TimeZoneInfo.Utc), HabitRules.StartDate(habit, Berlin)).Should().Be((new DateOnly(2027, 1, 5), new DateOnly(2027, 1, 5)));
    }

    [Fact]
    public void Days_open_from_the_chosen_day_and_the_day_before_it_stays_before_the_start()
    {
        var habit = Habit(new DateOnly(2027, 3, 1));
        habit.Logs.Add(new HabitLog { Date = new DateOnly(2027, 3, 1), Count = 1, Completed = true });
        habit.Logs.Add(new HabitLog { Date = new DateOnly(2027, 3, 5), Count = 1, Completed = true });
        DayState State(DateOnly date) => HabitRules.DayOn(habit, date, Today, TimeZoneInfo.Utc, new HashSet<DateOnly>()).State;

        State(new DateOnly(2027, 2, 28)).Should().Be(DayState.BeforeStart);
        State(new DateOnly(2027, 3, 1)).Should().Be(DayState.Done);
        State(new DateOnly(2027, 3, 2)).Should().Be(DayState.NotDone);
        State(new DateOnly(2027, 3, 5)).Should().Be(DayState.Done);
    }

    [Fact]
    public void A_habit_without_a_chosen_day_has_the_same_days_as_before()
    {
        var habit = Habit(null);
        DayState State(DateOnly date) => HabitRules.DayOn(habit, date, Today, TimeZoneInfo.Utc, new HashSet<DateOnly>()).State;

        State(new DateOnly(2027, 3, 16)).Should().Be(DayState.BeforeStart);
        State(Today).Should().Be(DayState.Pending);
    }

    [Fact]
    public void A_let_go_habit_quit_three_months_ago_is_about_ninety_days_free_from_the_chosen_day()
    {
        var habit = Habit(new DateOnly(2026, 12, 17));
        habit.Kind = HabitKind.LetGo;

        var stats = LetGoRules.StatsOn(habit, Today, TimeZoneInfo.Utc);

        (stats.DaysFree, stats.LongestStretch).Should().Be((91, 91));
        LetGoRules.DayOn(habit, new DateOnly(2026, 12, 16), TimeZoneInfo.Utc).State.Should().Be(LetGoDayState.BeforeStart);
        LetGoRules.DayOn(habit, new DateOnly(2026, 12, 17), TimeZoneInfo.Utc).State.Should().Be(LetGoDayState.Free);
    }

    [Fact]
    public void A_slip_after_the_chosen_day_restarts_the_count_and_the_run_before_it_stays_the_longest()
    {
        var habit = Habit(new DateOnly(2026, 12, 17));
        habit.Kind = HabitKind.LetGo;
        habit.Slips.Add(new HabitSlip { Date = new DateOnly(2027, 3, 7), Count = 1 });

        var stats = LetGoRules.StatsOn(habit, Today, TimeZoneInfo.Utc);

        (stats.DaysFree, stats.LongestStretch).Should().Be((10, 80));
    }

    [Theory]
    [InlineData("2027-03-17", null)]
    [InlineData("2027-03-01", null)]
    [InlineData("2020-01-01", null)]
    [InlineData("2027-03-18", "Can't be after today.")]
    [InlineData("2019-12-31", "Can't be before 2020-01-01.")]
    public void A_start_day_must_be_from_2020_to_today(string day, string? message)
    {
        var errors = new Dictionary<string, string[]>();

        HabitValidation.ValidateStartDate(DateOnly.Parse(day), Today, errors);

        if (message is null) errors.Should().BeEmpty();
        else errors.Should().ContainKey("startDate").WhoseValue.Should().Equal(message);
    }

    [Fact]
    public void No_start_day_is_always_valid()
    {
        var errors = new Dictionary<string, string[]>();

        HabitValidation.ValidateStartDate(null, Today, errors);

        errors.Should().BeEmpty();
    }

    private static readonly DateTimeOffset Now = new(2027, 3, 17, 12, 0, 0, TimeSpan.Zero);

    private static async Task<IntegrationTestHost> HostAsync() => await IntegrationTestHost.CreateAsync(time: new FakeTimeProvider(Now));

    private static async Task<Guid> UserAsync(IServiceProvider sp)
    {
        await sp.GetRequiredService<ConsentService>().GiveHealthDataConsentAsync(await TestUsers.ResolveOrCreateAsync(sp, 123));
        return await TestUsers.UserIdAsync(sp, 123);
    }

    private static Task<Habit> AddAsync(IntegrationTestHost host, HabitDefinition definition)
        => host.WithScopeAsync(async sp => (await sp.GetRequiredService<HabitService>().AddHabitAsync(await UserAsync(sp), definition, null, false, true)).Habit!);

    private static Task<T> WithHabits<T>(IntegrationTestHost host, Func<HabitService, Guid, Task<T>> action)
        => host.WithScopeAsync(async sp => await action(sp.GetRequiredService<HabitService>(), await TestUsers.UserIdAsync(sp, 123)));

    [DockerFact]
    public async Task A_habit_created_with_an_earlier_start_opens_its_days_from_then_and_one_created_for_today_stores_none()
    {
        await using var host = await HostAsync();

        var earlier = await AddAsync(host, new HabitDefinition("Run", StartedOn: new DateOnly(2027, 3, 1)));
        var sameDay = await AddAsync(host, new HabitDefinition("Read", StartedOn: Today));
        var plain = await AddAsync(host, new HabitDefinition("Stretch"));

        (earlier.StartedOn, sameDay.StartedOn, plain.StartedOn).Should().Be((new DateOnly(2027, 3, 1), (DateOnly?)null, (DateOnly?)null));
        (await WithHabits(host, (s, u) => s.CheckInAsync(u, earlier.Id, new DateOnly(2027, 3, 1), true))).Should().Be(DayEditResult.Saved);
        (await WithHabits(host, (s, u) => s.CheckInAsync(u, earlier.Id, new DateOnly(2027, 2, 28), true))).Should().Be(DayEditResult.BeforeHabitStart);
        (await WithHabits(host, (s, u) => s.CheckInAsync(u, plain.Id, new DateOnly(2027, 3, 16), true))).Should().Be(DayEditResult.BeforeHabitStart);
    }

    [DockerFact]
    public async Task A_start_in_the_future_or_before_2020_is_refused_when_creating()
    {
        await using var host = await HostAsync();

        var future = () => AddAsync(host, new HabitDefinition("Run", StartedOn: Today.AddDays(1)));
        var ancient = () => AddAsync(host, new HabitDefinition("Coffee", HabitKind.LetGo, StartedOn: new DateOnly(2019, 12, 31)));

        await future.Should().ThrowAsync<ArgumentException>().WithParameterName("startDate");
        await ancient.Should().ThrowAsync<ArgumentException>().WithParameterName("startDate");
    }

    [DockerFact]
    public async Task A_let_go_habit_created_with_a_quit_day_takes_slips_from_then_and_its_slips_hold_a_later_start_back()
    {
        await using var host = await HostAsync();
        var coffee = await AddAsync(host, new HabitDefinition("Coffee", HabitKind.LetGo, StartedOn: new DateOnly(2026, 12, 17)));

        var slip = await WithHabits(host, (s, u) => s.AddSlipAsync(u, coffee.Id, new DateOnly(2027, 1, 10)));
        var beforeStart = await WithHabits(host, (s, u) => s.AddSlipAsync(u, coffee.Id, new DateOnly(2026, 12, 16)));
        var pastSlip = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, coffee.Id, new DateOnly(2027, 2, 1)));
        var earlier = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, coffee.Id, new DateOnly(2026, 9, 1)));

        coffee.StartedOn.Should().Be(new DateOnly(2026, 12, 17));
        (slip, beforeStart).Should().Be((SlipResult.Saved, SlipResult.BeforeHabitStart));
        pastSlip.Should().Be((StartDateResult.AfterFirstEntry, new DateOnly(2027, 1, 10)));
        earlier.Result.Should().Be(StartDateResult.Saved);
        (await WithHabits(host, async (s, u) => (await s.GetHabitAsync(u, coffee.Id))!.StartedOn)).Should().Be(new DateOnly(2026, 9, 1));
    }

    [DockerFact]
    public async Task An_every_few_weeks_habit_counts_its_periods_from_the_Monday_of_its_start_week()
    {
        await using var host = await HostAsync();

        var habit = await AddAsync(host, new HabitDefinition("Sheets", Frequency: FrequencyType.Weekly, PeriodWeeks: 2, StartedOn: new DateOnly(2027, 3, 3)));

        habit.PeriodAnchor.Should().Be(new DateOnly(2027, 3, 1));
    }

    [DockerFact]
    public async Task The_earliest_start_is_the_minimum_over_all_habits_not_the_oldest_ones()
    {
        await using var host = await HostAsync();
        await AddAsync(host, new HabitDefinition("Old"));
        var oldOnly = await WithHabits(host, (s, u) => s.GetEarliestHabitStartAsync(u));
        await AddAsync(host, new HabitDefinition("Backdated", StartedOn: new DateOnly(2027, 2, 1)));

        oldOnly.Should().Be(Today);
        (await WithHabits(host, (s, u) => s.GetEarliestHabitStartAsync(u))).Should().Be(new DateOnly(2027, 2, 1));
    }

    [DockerFact]
    public async Task Moving_the_start_earlier_always_works_and_later_works_up_to_the_first_entry_only()
    {
        await using var host = await HostAsync();
        var habit = await AddAsync(host, new HabitDefinition("Run", StartedOn: new DateOnly(2027, 3, 1)));
        await WithHabits(host, (s, u) => s.CheckInAsync(u, habit.Id, new DateOnly(2027, 3, 10), true));

        var later = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, habit.Id, new DateOnly(2027, 3, 11)));
        var upToIt = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, habit.Id, new DateOnly(2027, 3, 10)));
        var earlier = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, habit.Id, new DateOnly(2027, 1, 1)));

        later.Should().Be((StartDateResult.AfterFirstEntry, new DateOnly(2027, 3, 10)));
        (upToIt.Result, earlier.Result).Should().Be((StartDateResult.Saved, StartDateResult.Saved));
        (await WithHabits(host, async (s, u) => (await s.GetHabitAsync(u, habit.Id))!.StartedOn)).Should().Be(new DateOnly(2027, 1, 1));
    }

    [DockerFact]
    public async Task Every_kind_of_habit_entry_holds_the_start_back_and_a_new_start_on_the_creation_day_stores_none()
    {
        await using var host = await HostAsync();
        var habit = await AddAsync(host, new HabitDefinition("Run", StartedOn: new DateOnly(2027, 3, 1)));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            db.HabitNotes.Add(new HabitNote { HabitId = habit.Id, Date = new DateOnly(2027, 3, 4), Text = "Good" });
            await db.SaveChangesAsync();
        });

        var refused = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, habit.Id, new DateOnly(2027, 3, 5)));
        await host.WithScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<EmberDbContext>();
            await db.HabitNotes.ExecuteDeleteAsync();
        });
        var back = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, habit.Id, Today));

        refused.Should().Be((StartDateResult.AfterFirstEntry, new DateOnly(2027, 3, 4)));
        back.Result.Should().Be(StartDateResult.Saved);
        (await WithHabits(host, async (s, u) => (await s.GetHabitAsync(u, habit.Id))!.StartedOn)).Should().BeNull();
    }

    [DockerFact]
    public async Task A_low_day_or_day_note_before_the_new_earliest_start_holds_it_back_unless_another_habit_covers_it()
    {
        await using var host = await HostAsync();
        var first = await AddAsync(host, new HabitDefinition("Run", StartedOn: new DateOnly(2027, 3, 1)));
        await WithHabits(host, (s, u) => s.SetLowDayAsync(u, new DateOnly(2027, 3, 2)));

        var alone = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, first.Id, new DateOnly(2027, 3, 5)));
        await AddAsync(host, new HabitDefinition("Read", StartedOn: new DateOnly(2027, 3, 1)));
        var covered = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, first.Id, new DateOnly(2027, 3, 5)));

        alone.Should().Be((StartDateResult.AfterFirstEntry, new DateOnly(2027, 3, 2)));
        covered.Result.Should().Be(StartDateResult.Saved);
    }

    [DockerFact]
    public async Task Moving_the_start_earlier_works_even_with_a_low_day_older_than_every_start_left()
    {
        await using var host = await HostAsync();
        var first = await AddAsync(host, new HabitDefinition("Run", StartedOn: new DateOnly(2027, 2, 1)));
        var second = await AddAsync(host, new HabitDefinition("Read"));
        await WithHabits(host, (s, u) => s.SetLowDayAsync(u, new DateOnly(2027, 2, 15)));
        await host.WithScopeAsync(async sp => await sp.GetRequiredService<HabitService>().DeleteHabitAsync(await TestUsers.UserIdAsync(sp, 123), first.Id));

        var earlier = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, second.Id, new DateOnly(2027, 3, 10)));
        var later = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, second.Id, new DateOnly(2027, 3, 12)));

        earlier.Result.Should().Be(StartDateResult.Saved);
        later.Should().Be((StartDateResult.AfterFirstEntry, new DateOnly(2027, 2, 15)));
    }

    [DockerFact]
    public async Task The_period_anchor_stays_when_the_start_moves_and_a_future_day_or_a_foreign_habit_is_refused()
    {
        await using var host = await HostAsync();
        var sheets = await AddAsync(host, new HabitDefinition("Sheets", Frequency: FrequencyType.Weekly, PeriodWeeks: 2, StartedOn: new DateOnly(2027, 3, 3)));

        var moved = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, sheets.Id, new DateOnly(2027, 2, 1)));
        var future = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, sheets.Id, Today.AddDays(1)));
        var ancient = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, sheets.Id, new DateOnly(2019, 12, 31)));
        var foreign = await WithHabits(host, (s, u) => s.SetStartDateAsync(u, Guid.NewGuid(), Today));

        moved.Result.Should().Be(StartDateResult.Saved);
        (await WithHabits(host, async (s, u) => (await s.GetHabitAsync(u, sheets.Id))!.PeriodAnchor)).Should().Be(new DateOnly(2027, 3, 1));
        (future.Result, ancient.Result, foreign.Result).Should().Be((StartDateResult.InFuture, StartDateResult.BeforeEarliestDate,
            StartDateResult.NotFound));
    }
}
