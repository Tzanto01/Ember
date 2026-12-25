using Discord;
using Discord.Interactions;
using Discord.WebSocket;
using Ember.Bot;
using Ember.Bot.Discord.CustomIds;
using FluentAssertions;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Tests;

/// <summary>
/// Discord stores the custom ids of messages already sent, so the bot must keep producing the same ids and keep routing them. The golden
/// lists one id per family, built by the same builders the bot uses, with the handler pattern Discord.Net routes it to. The fake context
/// is not a socket context, so a routed handler fails before its body runs. Its legacy section repeats every id that carries a habit
/// with the int that habit had before UUID ids: it reaches the same handler and reads as the habit's derived id.
/// </summary>
[Collection("Integration")]
public class BotCustomIdsGoldenTests
{
    private static readonly Guid Habit = TestIds.Habit(12);

    /// <summary>For ids that came after UUID ids: no message carries them with an int, so they get no legacy line.</summary>
    private static readonly Guid NewHabit = Guid.Empty;

    private const ulong Owner = 345;
    private const long SentUnix = 1_800_000_000;
    private const ulong SourceMessage = 678;
    private static readonly DateOnly Day = new(2027, 1, 15);

    private static readonly string[] Components =
    [
        CheckInIds.Done(Habit, SentUnix), CheckInIds.Skip(Habit, SentUnix), CheckInIds.Snooze(Habit, SentUnix),
        ConsentIds.Agree(Owner), ConsentIds.Decline(Owner),
        DiscordReminderIds.Yes(Owner), DiscordReminderIds.No(Owner), DiscordReminderIds.Stop(Owner),
        DmRetryIds.Retry(Owner),
        FiresideIds.To, FiresideIds.Message(4), FiresideIds.Back(4), FiresideIds.Ok(4, null), FiresideIds.Ok(4, 9),
        FrequencyIds.Weekly(Habit, 3), FrequencyIds.EveryWeeks(Habit, 2), FrequencyIds.Monthly(Habit), FrequencyIds.Menu(Habit), FrequencyIds.Weekdays(Habit), FrequencyIds.Days(Habit),
        FrequencyIds.Times(Habit), FrequencyIds.TimesPerDay(Habit),
        HabitIds.SelectCheckIn, HabitIds.SelectShare, HabitIds.SelectDelete, HabitIds.SelectEdit, HabitIds.SelectPause,
        HabitIds.SelectFrequency, HabitIds.SelectHistory, HabitIds.TemplateSelect,
        HabitIds.SelectMore(HabitIds.SelectCheckIn, 2), HabitIds.SelectMore(HabitIds.SelectShare, 2), HabitIds.SelectMore(HabitIds.SelectDelete, 3),
        HabitIds.SelectMore(HabitIds.SelectEdit, 2), HabitIds.SelectMore(HabitIds.SelectPause, 2), HabitIds.SelectMore(HabitIds.SelectFrequency, 2),
        HabitIds.SelectMore(HabitIds.SelectHistory, 4),
        HabitIds.ListPage(0), HabitIds.ListPage(12), HabitIds.StatsPage(0), HabitIds.StatsPage(16),
        HabitIds.Grace(0), HabitIds.Grace(3), HabitIds.Streaks(show: true), HabitIds.Streaks(show: false),
        HabitActionIds.CheckInDone(Habit), HabitActionIds.CheckInSkip(Habit), HabitActionIds.Slip(Habit), HabitActionIds.MadeIt(Habit),
        HabitActionIds.DeleteConfirm(Habit), HabitActionIds.DeleteCancel, HabitActionIds.Rename(Habit),
        HabitActionIds.Pause(Habit, "today"), HabitActionIds.Pause(Habit, "3days"), HabitActionIds.Pause(Habit, "1week"),
        HabitActionIds.Pause(Habit, "resume"), HabitActionIds.Daily(Habit),
        HistoryIds.Day(Owner, Habit, Day), HistoryIds.Low(Owner, Habit),
        LetGoIds.Slip(Habit), LetGoIds.MadeIt(Habit), LetGoIds.UndoMadeIt(Habit, Day),
        MomentIds.Start, MomentIds.Go(MomentIds.Home), MomentIds.Go(MomentIds.Breathe), MomentIds.Go("5"), MomentIds.Help("5"), MomentIds.Region("5"),
        OnboardingIds.Timezone(Habit), OnboardingIds.Region(Habit.ToString()), OnboardingIds.TimezoneSelect(Habit.ToString()),
        PrivacyIds.DeleteStart(Owner), PrivacyIds.DeleteConfirm(Owner), PrivacyIds.DeleteCancel(Owner),
        PrivacyIds.WithdrawConfirm(Owner), PrivacyIds.WithdrawCancel(Owner),
        ReflectIds.Dismiss(Owner), ReflectIds.Log(Owner, "20270115"), ReflectIds.Pick(Owner, "20270115"), ReflectIds.PickMore(Owner, "20270115", 2),
        ReflectIds.Low(Owner, "20270115"),
        ReminderIds.Set(Habit), ReminderIds.Time(Habit.ToString()), ReminderIds.Preset(Habit, new TimeOnly(7, 30)), ReminderIds.Skip(Habit),
        ReminderIds.Clear(Habit), ReminderIds.Cancel(Habit),
        TipIds.Streaks(show: true), TipIds.Streaks(show: false),
        TodayIds.Count(NewHabit, Day, 9, 10, 12), TodayIds.MadeIt(NewHabit, Day, on: true, 0), TodayIds.MadeIt(NewHabit, Day, on: false, 0),
        TodayIds.LowDay(Day, on: true, 0), TodayIds.LowDay(Day, on: false, 0), TodayIds.Slip(Day, 0), TodayIds.Page(1),
    ];

    private static readonly string[] Modals =
    [
        FeedbackIds.Modal, HabitIds.AddModal, HabitIds.RenameModal(Habit.ToString(), SourceMessage), ReminderIds.Modal(Habit.ToString(), SourceMessage),
    ];

    /// <summary>The int <see cref="Habit"/> had before UUID ids, as messages sent back then still carry it.</summary>
    private const string OldHabit = "12";

    /// <summary>Produced on buttons that are always disabled, so no handler serves it.</summary>
    private static readonly string[] Unserved = [HistoryIds.LetGo(Habit, Day)];

    [DockerFact]
    public async Task Every_produced_custom_id_matches_the_reviewed_golden_and_reaches_a_handler()
    {
        await using var host = await IntegrationTestHost.CreateAsync(start: false);
        using var scope = host.Host.Services.CreateScope();
        var services = scope.ServiceProvider;
        using var interactions = new InteractionService(new DiscordSocketClient(), new InteractionServiceConfig { DefaultRunMode = RunMode.Sync, ThrowOnError = false });
        await interactions.AddModulesAsync(typeof(AppHost).Assembly, services);
        string? routedTo = null;
        interactions.InteractionExecuted += (command, _, _) =>
        {
            routedTo = command?.Name;
            return Task.CompletedTask;
        };

        async Task<string?> RouteAsync(IDiscordInteraction interaction)
        {
            routedTo = null;
            var result = await interactions.ExecuteCommandAsync(new FakeInteractionContext(interaction), services);
            return result.Error == InteractionCommandError.UnknownCommand ? null : routedTo;
        }

        Task<string?> Route(string kind, string id) => RouteAsync(kind == "modal" ? FakeInteraction.Modal(Owner, id) : FakeInteraction.Component(Owner, id));

        var lines = new List<string>();
        var served = Components.Select(id => (Kind: "component", Id: id)).Concat(Modals.Select(id => (Kind: "modal", Id: id))).ToList();
        foreach (var (kind, id) in served)
            lines.Add($"{kind} {id} -> {await Route(kind, id) ?? "NO HANDLER"}");
        foreach (var id in Unserved)
            lines.Add($"component {id} -> {await RouteAsync(FakeInteraction.Component(Owner, id)) ?? "(disabled, no handler)"}");

        foreach (var (kind, id) in served)
        {
            var segments = id.Split(':');
            var at = Array.IndexOf(segments, Habit.ToString());
            if (at < 0) continue;
            segments[at] = OldHabit;
            var legacy = string.Join(':', segments);
            var route = await Route(kind, legacy);
            route.Should().Be(await Route(kind, id), $"{legacy} must reach the handler of {id}");
            HabitRef.TryParse(segments[at], out var parsed).Should().BeTrue();
            parsed.Should().Be(Habit);
            lines.Add($"legacy {kind} {legacy} -> {route ?? "NO HANDLER"} habit {parsed}");
        }
        HabitRef.TryParse(OldHabit, out var fromValue).Should().BeTrue();
        fromValue.Should().Be(Habit);
        lines.Add($"legacy select value {OldHabit} -> habit {fromValue}");

        lines.Should().NotContain(line => line.Contains("NO HANDLER"), "every produced id needs a handler");
        served.Select(s => s.Id).Concat(Unserved).Should().OnlyContain(id => id.Length <= 100, "Discord rejects longer custom ids");
        GoldenFile.AssertMatches("bot-custom-ids.txt", string.Join('\n', lines) + "\n");
    }
}
