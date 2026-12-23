using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Bot.Discord.Messages;

/// <summary>The <c>/habit list</c> reply, shared by the command and its page buttons (<see cref="HabitIds.ListPage"/>).</summary>
internal static class ListReply
{
    /// <summary>Habits per page, so one page stays inside an embed's size and its let-go buttons inside four rows (<see cref="LetGoButtons.List"/>).</summary>
    internal const int PageSize = 8;

    /// <summary>
    /// Page <paramref name="page"/> (from 0, clamped to the last page) of the user's habits as one embed, with the let-go buttons of
    /// its habits and back and next once there is more than one page. Null without habits.
    /// </summary>
    internal static async Task<(Embed Page, MessageComponent Components)?> RenderAsync(Texts t, HabitService service, UserSettingsService settings,
        Guid userId, int page)
    {
        var habits = await service.GetHabitsAsync(userId);
        if (habits.Count == 0) return null;

        var grace = await settings.GetGraceDaysAsync(userId);
        var today = await settings.GetLocalTodayAsync(userId);
        var lowDays = await service.GetLowDaysAsync(userId);
        var tz = await settings.GetTimeZoneAsync(userId);
        var showStreaks = await settings.GetShowStreaksAsync(userId);

        (page, var pages) = PageButtons.Clamp(page, habits.Count, PageSize);
        var slice = habits.Skip(page * PageSize).Take(PageSize).ToList();

        var embed = new EmbedBuilder()
            .WithColor(0xF4845F)
            .WithTitle(pages > 1 ? t.Format("habit.list.title.paged", page + 1, pages) : t.Get("habit.list.title"));

        foreach (var h in slice)
        {
            var todayMark = h.Kind == HabitKind.LetGo ? HabitText.LetGoMark(LetGoRules.DayOn(h, today, tz)) : HabitText.DayMark(h, today);
            var reminderStr = HabitText.FormatReminder(t, h.ReminderTimes);
            var pauseStr = HabitText.PausedSuffix(t, h, today);
            var progressStr = HabitText.ListProgress(t, h, today, grace, lowDays, tz, showStreaks);

            embed.AddField(
                $"{todayMark} {h.Name}{pauseStr} _({HabitText.FrequencyLabel(t, h)})_",
                $"{progressStr}\n{reminderStr}",
                inline: false);
        }

        embed.WithFooter(t.Get("habit.list.footer"));
        var components = PageButtons.Add(LetGoButtons.List(t, slice, today, tz), t, page, pages, HabitIds.ListPage);
        return (embed.Build(), components.Build());
    }
}
