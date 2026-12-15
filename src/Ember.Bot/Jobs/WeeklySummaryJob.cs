using Discord;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Services;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Quartz;

namespace Ember.Bot.Jobs;

/// <summary>
/// Runs every 15 minutes and sends to every user with at least one habit whose local time is in the first quarter hour of
/// Sunday <see cref="LocalSendHour"/>:00, unless their DMs are paused or they turned the summary off (<see cref="UserSettings.DiscordWeeklySummary"/>).
/// Sends a DM recapping the 7-day window ending the user's local yesterday (the last complete day):
/// per-habit check-in counts, current streaks (only with <see cref="UserSettings.ShowStreaks"/>), a tone-appropriate line and, with <c>Ember:WebOrigin</c> set, a link to the web app.
/// Let-go habits add one "{name}: {n} days free" line each (<see cref="WeeklySummary.LetGoLine"/>), never slip counts.
///
/// Users with zero check-ins in the window still get a DM (only the soft headline and footer, no per-habit numbers) — a gentle nudge, not
/// silence: Ember's philosophy is soft re-engagement, and going quiet at exactly the
/// moment someone disengages is the failure mode to avoid. Users with nothing to
/// summarise (no habits, or every habit created today / paused all week) are skipped —
/// a 0/0 recap is noise, and paused users asked for quiet. Nothing is sent while the Discord client isn't logged in.
/// </summary>
[DisallowConcurrentExecution]
public class WeeklySummaryJob : IJob
{
    public static readonly JobKey Key = new("weekly-summary", "summaries");

    private readonly IServiceProvider _services;
    private readonly IDiscordDmSender _discord;
    private readonly ILogger<WeeklySummaryJob> _logger;
    private readonly TimeProvider _time;
    private readonly IConfiguration _config;

    /// <summary>Local hour on Sunday at which each user receives their summary.</summary>
    public const int LocalSendHour = 9;

    public WeeklySummaryJob(IServiceProvider services, IDiscordDmSender discord, ILogger<WeeklySummaryJob> logger, TimeProvider time,
        IConfiguration config)
    {
        _services = services;
        _discord = discord;
        _logger = logger;
        _time = time;
        _config = config;
    }

    public async Task Execute(IJobExecutionContext context)
    {
        if (!_discord.IsLoggedIn) return;
        using var scope = _services.CreateScope();
        var habits = scope.ServiceProvider.GetRequiredService<HabitService>();
        var accounts = scope.ServiceProvider.GetRequiredService<AccountService>();

        var candidates = await habits.GetUserTimezonesWithHabitsAsync(context.CancellationToken);

        var dueIds = candidates
            .Where(u => TimeZones.LocalNow(u.Timezone, _time.GetUtcNow()) is { DayOfWeek: DayOfWeek.Sunday, Hour: LocalSendHour, Minute: < 15 })
            .Select(u => u.UserId)
            .ToList();

        if (dueIds.Count == 0) return;

        var users = await habits.GetUsersWithHabitsAsync(dueIds, context.CancellationToken);

        _logger.LogInformation("WeeklySummaryJob: evaluating {Count} users.", users.Count);

        foreach (var user in users)
        {
            try
            {
                // Only Discord users get the summary DM; a web-only user has nowhere to receive it yet.
                if (user.DiscordId() is not { } discordId
                    || !user.Settings.DiscordWeeklySummary
                    || user.DmRemindersPausedAt is not null
                    || !await accounts.UserExistsAsync(user.Id, context.CancellationToken))
                    continue;

                var weekEnd = TimeZones.LocalToday(user.Settings.Timezone, _time.GetUtcNow()).AddDays(-1);
                await SendSummaryAsync(user, discordId, weekEnd);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to send weekly summary to user {UserId}.", user.Id);
            }
        }
    }

    private async Task SendSummaryAsync(User user, ulong discordId, DateOnly weekEnd)
    {
        var summary = WeeklySummary.Build(user, weekEnd);
        if (!summary.HasSummarableWeek)
        {
            _logger.LogDebug("WeeklySummaryJob: nothing to summarise for user {UserId}, skipping.", user.Id);
            return;
        }

        var t = BotTexts.For(user.Settings.Language);
        await _discord.SendMessageAsync(discordId, embed: SummaryEmbed(t, summary, user.Settings.ShowStreaks, weekEnd, WebLinks.Origin(_config)));
    }

    /// <summary>Room kept free for a closing "and N more" line, more than any such line needs.</summary>
    private const int OverflowReserve = 200;

    /// <summary>
    /// The recap of the week ending <paramref name="weekEnd"/>: the tone line, the web link when <paramref name="origin"/> is set, a
    /// days-free line per let-go habit, and a field per habit once anything was done. Discord refuses an embed past
    /// <see cref="EmbedBuilder.MaxFieldCount"/> fields, <see cref="EmbedBuilder.MaxDescriptionLength"/> description characters or
    /// <see cref="EmbedBuilder.MaxEmbedLength"/> characters in all, and the user would silently get no DM; what does not fit is
    /// counted in an "and N more" line instead.
    /// </summary>
    internal static Embed SummaryEmbed(Texts t, WeeklySummary.UserSummary summary, bool showStreaks, DateOnly weekEnd, string? origin)
    {
        var (headline, footer) = WeeklySummary.ToneLines(summary.TotalDone, summary.TotalPossible, t);

        if (origin is not null)
            headline += "\n\n" + t.Format("weekly.link", $"{origin}/today");

        if (summary.LetGo.Count > 0)
        {
            var lines = new List<string>();
            var length = headline.Length + 2;
            foreach (var line in summary.LetGo.Select(l => "🌿 " + WeeklySummary.LetGoLine(l.Habit.Name, l.DaysFree, t)))
            {
                if (length + line.Length + 1 > EmbedBuilder.MaxDescriptionLength - OverflowReserve) break;
                lines.Add(line);
                length += line.Length + 1;
            }
            if (lines.Count < summary.LetGo.Count) lines.Add("🌿 " + t.Format("weekly.letgo.more", summary.LetGo.Count - lines.Count));
            headline += "\n\n" + string.Join("\n", lines);
        }

        var embed = new EmbedBuilder()
            .WithColor(0xE8873A)
            .WithTitle(t.Get("weekly.title"))
            .WithDescription(headline)
            .WithFooter(footer);

        var habits = summary.TotalDone == 0 ? [] : summary.Habits;
        var shown = 0;
        foreach (var h in habits)
        {
            var line = FormatHabitLine(t, h, showStreaks, weekEnd);
            var last = shown == habits.Count - 1;
            if (embed.Fields.Count >= EmbedBuilder.MaxFieldCount - (last ? 0 : 1)
                || embed.Length + h.Habit.Name.Length + line.Length > EmbedBuilder.MaxEmbedLength - (last ? 0 : OverflowReserve))
                break;
            embed.AddField(h.Habit.Name, line, inline: false);
            shown++;
        }

        if (shown < habits.Count)
            embed.AddField(t.Get("weekly.overflow.title"), t.Format("weekly.overflow", habits.Count - shown), inline: false);

        return embed.Build();
    }

    /// <summary>
    /// The habit's field in the recap of the week ending <paramref name="weekEnd"/>: its dots with the week's count, then the weekly goal
    /// for a weekly habit, the progress in the period holding <paramref name="weekEnd"/> for one due every few weeks or monthly, or the
    /// streak when <paramref name="showStreaks"/>.
    /// </summary>
    private static string FormatHabitLine(Texts t, WeeklySummary.HabitSummary h, bool showStreaks, DateOnly weekEnd)
    {
        if (HabitRules.IsEveryWeek(h.Habit))
            return t.Format("weekly.goal", h.DotString, h.Done, h.Possible, h.Habit.WeeklyTarget ?? HabitRules.DefaultWeeklyTarget);
        if (HabitRules.IsPeriodic(h.Habit))
            return $"{h.DotString} · {HabitText.PeriodProgressText(t, h.Habit, weekEnd)}";
        if (!showStreaks)
            return $"{h.DotString} **{h.Done}/{h.Possible}**";

        var graceStr = h.GraceUsed > 0 ? " " + t.Plural("weekly.grace", h.GraceUsed) : "";
        return $"{h.DotString} **{h.Done}/{h.Possible}** · {HabitText.StreakText(t, h.CurrentStreak)}{graceStr}";
    }
}
