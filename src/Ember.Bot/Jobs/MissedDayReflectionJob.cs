using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Services;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Quartz;

namespace Ember.Bot.Jobs;

/// <summary>
/// Fires once per day at <see cref="LocalSendHour"/>:00 in each user's local time.
/// Checks whether any daily habits are neither done nor skipped yesterday, which is
/// still open (see <see cref="HabitRules.OpenDays"/> and <see cref="HabitRules.IsOpenDaily"/>), or weekly, every-few-weeks or monthly
/// habits are below target near their period's end and weren't done yesterday (<see cref="HabitRules.PeriodCatchUp"/>), and sends a low-pressure DM with
/// "Log yesterday" (only when a daily habit is open), "It was a low day" and dismiss buttons.
/// It follows the reminder destinations: only habits that remind in Discord DMs count
/// (<see cref="ReminderDestinations.RemindsOnDiscord"/>), so a user whose reminders all go elsewhere gets no reflection.
///
/// Scheduling: a sweep every 15 minutes picks the users whose local time is in the first
/// quarter hour of <see cref="LocalSendHour"/>, so half- and quarter-hour timezones get it at :00 too;
/// yesterday and the week start are computed in each user's own timezone. Nothing is sent while the Discord client isn't logged in.
/// </summary>
[DisallowConcurrentExecution]
public class MissedDayReflectionJob : IJob
{
    public static readonly JobKey Key = new("missed-day-reflection", "reflections");

    /// <summary>
    /// Local hour at which each user receives the reflection: when the reminders of the day before expire
    /// (<see cref="ReminderExpiry.LocalHour"/>).
    /// </summary>
    public const int LocalSendHour = ReminderExpiry.LocalHour;

    /// <summary>How many <c>missedday.closing.N</c> lines the reflection rotates through, one per day.</summary>
    private const int ClosingLineCount = 5;

    /// <summary>
    /// Most characters of the open and of the periodic habit lists, so the whole card stays inside a message's 4000
    /// characters; the rest of a list is counted in an "and N more" line.
    /// </summary>
    private const int OpenListLength = 2200;
    private const int PeriodicListLength = 1000;

    private readonly IServiceProvider _services;
    private readonly IDiscordDmSender _discord;
    private readonly ILogger<MissedDayReflectionJob> _logger;
    private readonly TimeProvider _time;

    public MissedDayReflectionJob(IServiceProvider services, IDiscordDmSender discord, ILogger<MissedDayReflectionJob> logger, TimeProvider time)
    {
        _services = services;
        _discord = discord;
        _logger = logger;
        _time = time;
    }

    public async Task Execute(IJobExecutionContext context)
    {
        if (!_discord.IsLoggedIn) return;
        using var scope = _services.CreateScope();
        var habits = scope.ServiceProvider.GetRequiredService<HabitService>();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();

        var candidates = await habits.GetUserTimezonesWithHabitsAsync(context.CancellationToken);

        var dueIds = candidates
            .Where(u => TimeZones.LocalNow(u.Timezone, _time.GetUtcNow()) is { Hour: LocalSendHour, Minute: < 15 })
            .Select(u => u.UserId)
            .ToList();

        if (dueIds.Count == 0) return;

        var users = await habits.GetUsersWithHabitsAsync(dueIds, context.CancellationToken,
            logsSince: HabitRules.PeriodLogsFrom(DateOnly.FromDateTime(_time.GetUtcNow().UtcDateTime).AddDays(-2)));

        foreach (var user in users)
        {
            try
            {
                // Only users whose reminders may go to Discord DMs get the reflection DM.
                if (user.DiscordId() is not { } discordId
                    || !ReminderDestinations.RemindsOnDiscord(user, [])
                    || !await accounts.UserExistsAsync(user.Id, context.CancellationToken))
                    continue;

                var yesterday = TimeZones.LocalToday(user.Settings.Timezone, _time.GetUtcNow()).AddDays(-1);
                await ProcessUserAsync(user, discordId, yesterday);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "MissedDayReflectionJob failed for user {UserId}", user.Id);
            }
        }
    }

    private async Task ProcessUserAsync(Ember.Core.Models.User user, ulong discordId, DateOnly yesterday)
    {
        if (user.DayMarks.Any(m => m.Kind == Ember.Core.Models.DayMarkKind.LowDay && m.Date == yesterday)) return;

        var open = new List<string>();
        var periodic = new List<(Habit Habit, string Progress)>();
        var tz = TimeZones.Find(user.Settings.Timezone) ?? TimeZoneInfo.Utc;

        foreach (var habit in user.Habits.Where(h => ReminderDestinations.RemindsOnDiscord(user, h.ReminderExclusions)))
        {
            if (!HabitRules.IsPeriodic(habit))
            {
                if (HabitRules.IsOpenDaily(habit, yesterday, tz))
                    open.Add(EmberCard.Plain(habit.Name));
            }
            else if (HabitRules.PeriodCatchUp(habit, yesterday, tz) is (var doneCount, var target))
            {
                periodic.Add((habit, $"{doneCount}/{target}"));
            }
        }

        if (open.Count == 0 && periodic.Count == 0) return;

        var t = BotTexts.For(user.Settings.Language);
        var parts = new List<string>();
        if (open.Count == 1)
            parts.Add(t.Format("missedday.open.one", open[0]));
        else if (open.Count > 1)
            parts.Add(t.Format("missedday.open.many", LineBudget.Join(t, open.Select(m => $"• **{m}**").ToList(), OpenListLength, prefix: "• ")));
        if (periodic.Count == 1)
            parts.Add(t.Format($"missedday.{PeriodKey(periodic[0].Habit)}.one", periodic[0].Progress, EmberCard.Plain(periodic[0].Habit.Name), periodic[0].Habit.PeriodWeeks));
        else if (periodic.Count > 1)
            parts.Add(t.Format(periodic.All(p => HabitRules.IsEveryWeek(p.Habit)) ? "missedday.weekly.many" : "missedday.period.many",
                LineBudget.Join(t, periodic.Select(p => t.Format($"missedday.{PeriodKey(p.Habit)}.line", EmberCard.Plain(p.Habit.Name), p.Progress, p.Habit.PeriodWeeks)).ToList(),
                    PeriodicListLength)));
        var opening = string.Join("\n\n", parts);

        var closing = t.Get($"missedday.closing.{yesterday.DayNumber % ClosingLineCount}");

        var date = yesterday.ToString("yyyyMMdd", System.Globalization.CultureInfo.InvariantCulture);
        var buttons = new List<ButtonBuilder>();
        if (open.Count > 0) buttons.Add(ButtonBuilder.CreateSuccessButton(t.Get("missedday.log"), ReflectIds.Log(discordId, date)));
        buttons.Add(ButtonBuilder.CreateSecondaryButton(t.Get("missedday.low"), ReflectIds.Low(discordId, date)));
        buttons.Add(ButtonBuilder.CreateSecondaryButton(t.Get("missedday.dismiss"), ReflectIds.Dismiss(discordId)));

        await _discord.SendAsync(discordId, new EmberCard(CardColors.For(user.Settings.Theme))
            .Heading(t.Get(open.Count > 0 ? "missedday.title.open" : "missedday.title"))
            .Text($"{opening}\n\n{closing}")
            .Small(t.Get(open.Count > 0 ? "missedday.footer.open" : "missedday.footer"))
            .Buttons(buttons)
            .Build());
    }

    /// <summary>The text family naming the habit's period: "weekly" (this week), "weeks" (these N weeks) or "month" (this month).</summary>
    private static string PeriodKey(Habit habit)
        => habit.FrequencyType == FrequencyType.Monthly ? "month" : HabitRules.IsEveryWeek(habit) ? "weekly" : "weeks";
}
