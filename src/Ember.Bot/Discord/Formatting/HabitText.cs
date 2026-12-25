using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;

namespace Ember.Bot.Discord.Formatting;

/// <summary>The habit text shared by the bot's commands, buttons and jobs.</summary>
internal static class HabitText
{
    /// <summary>The times as <c>08:00, 13:00, 20:00</c>.</summary>
    internal static string FormatTimes(IEnumerable<TimeOnly> times)
        => string.Join(", ", times.Select(t => t.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture)));

    /// <summary>"Streak: **1** day" or "Streak: **n** days".</summary>
    internal static string StreakText(Texts t, int streak) => t.Plural("habit.streak", streak);

    internal static string FrequencyLabel(Texts t, Habit h)
    {
        if (h.Kind == HabitKind.LetGo) return t.Get("habit.letgo.label");
        var times = h.TimesPerDay > 1 ? " · " + t.Format("habit.freq.per-day", h.TimesPerDay) : "";
        return h.FrequencyType switch
        {
            FrequencyType.Weekly when h.PeriodWeeks is >= 2 and var weeks => t.Format("habit.freq.every-weeks", weeks),
            FrequencyType.Weekly => t.Format("habit.freq.weekly", h.WeeklyTarget ?? HabitRules.DefaultWeeklyTarget),
            FrequencyType.Monthly => t.Get("habit.freq.monthly"),
            FrequencyType.Weekdays => string.Join(" ", ScheduleDayNames.ToNames(h.Days.GetValueOrDefault()).Select(n => DayName(t, n))) + times,
            _ => t.Get("habit.freq.daily") + times,
        };
    }

    /// <summary>
    /// The name of a periodic habit's current period (<see cref="HabitRules.PeriodOf"/>) as a label: "This week", "These 2 weeks" or
    /// "This month".
    /// </summary>
    internal static string PeriodLabel(Texts t, Habit h) => h.FrequencyType switch
    {
        FrequencyType.Monthly => t.Get("habit.period.month"),
        _ when h.PeriodWeeks is >= 2 and var weeks => t.Format("habit.period.weeks", weeks),
        _ => t.Get("habit.period.week"),
    };

    /// <summary>A periodic habit's progress in its current period (<see cref="HabitRules.PeriodProgress"/>): "This month: **0/1**".</summary>
    internal static string PeriodProgressText(Texts t, Habit h, DateOnly today)
    {
        var (_, _, done, target) = HabitRules.PeriodProgress(h, today);
        return t.Format("habit.progress.period", PeriodLabel(t, h), done, target);
    }

    /// <summary>The day of the month as an ordinal: "1st", "22nd", "31st" / "1.", "22.", "31.".</summary>
    internal static string DayOfMonth(Texts t, int day)
        => t.Format(day % 10 is >= 1 and <= 3 && day / 10 != 1 ? $"date.ordinal.{day % 10}" : "date.ordinal.other", day);

    /// <summary>The template's name with its emoji (<c>☀️ Morning start</c>) in the user's language.</summary>
    internal static string TemplateName(Texts t, HabitTemplates.Template template) => t.Get($"template.{template.Key}.name");

    /// <summary>The template's one-line description in the user's language.</summary>
    internal static string TemplateDescription(Texts t, HabitTemplates.Template template) => t.Get($"template.{template.Key}.description");

    /// <summary>The short name of a <see cref="ScheduleDayNames"/> day (<c>mon</c> → "Mon" / "Mo").</summary>
    internal static string DayName(Texts t, string name) => t.Get("weekday." + name);

    /// <summary><paramref name="text"/> in at most <paramref name="length"/> characters, a longer one cut with an ellipsis and never inside an emoji's pair.</summary>
    internal static string Shortened(string text, int length)
        => text.Length <= length ? text : text[..(char.IsHighSurrogate(text[length - 2]) ? length - 2 : length - 1)] + "…";

    /// <summary>"{n} days free" of a let-go habit.</summary>
    internal static string DaysFreeText(Texts t, int daysFree) => t.Plural("habit.letgo.days-free", daysFree);

    /// <summary>The gentle line after "I slipped": the longest stretch so far, or a new start while there was none.</summary>
    internal static string SlipNotedText(Texts t, int longestStretch)
        => longestStretch == 0 ? t.Get("habit.letgo.noted.first") : t.Plural("habit.letgo.noted", longestStretch);

    /// <summary>
    /// The reply after a check-in that added one: <paramref name="doneText"/> once the day is done (with the count for
    /// multi-count habits), else the count so far, for today or for <paramref name="dayLabel"/>.
    /// </summary>
    internal static string CheckInText(Texts t, Habit? habit, DateOnly day, string doneText, string? dayLabel = null)
    {
        if (habit is null || habit.TimesPerDay == 1) return doneText;
        var log = habit.Logs.FirstOrDefault(l => l.Date == day);
        var count = $"{log?.Count ?? 0}/{habit.TimesPerDay}";
        return log?.Completed == true
            ? $"{doneText} ({count})"
            : dayLabel is null ? t.Format("habit.checkin.count.today", count) : t.Format("habit.checkin.count.day", count, dayLabel);
    }

    /// <summary>
    /// One habit's stats on the user's local <paramref name="today"/>: days free for a let-go habit, the week's progress for a weekly
    /// one, the period's progress and total for one due every few weeks or monthly, else the last 7 and 30 days with the streak only
    /// when <paramref name="showStreaks"/>.
    /// </summary>
    internal static string StatsText(Texts t, Habit h, DateOnly today, int grace, IReadOnlySet<DateOnly> lowDays, TimeZoneInfo tz, bool showStreaks)
    {
        if (h.Kind == HabitKind.LetGo)
        {
            var stats = LetGoRules.StatsOn(h, today, tz);
            return t.Format("habit.letgo.stats", stats.DaysFree, stats.LongestStretch, stats.FreeDaysThisMonth);
        }

        var total = h.Logs.Count(l => l.Completed);
        if (HabitRules.IsEveryWeek(h))
        {
            var (_, _, done, target) = HabitRules.PeriodProgress(h, today);
            return t.Format("habit.stats.weekly", done, target, HabitRules.FlexibleStreak(h, today, 28, lowDays: null, TimeZoneInfo.Utc), total);
        }
        if (HabitRules.IsPeriodic(h)) return t.Format("habit.stats.period", PeriodProgressText(t, h, today), total);

        var last7 = HabitRules.FlexibleStreak(h, today, 7, lowDays, tz);
        var last30 = HabitRules.FlexibleStreak(h, today, 30, lowDays, tz);
        if (!showStreaks) return t.Format("habit.stats.flexible", last7, last30, total);

        var (streak, graceUsed) = HabitRules.ConsecutiveStreak(h, today, grace, lowDays);
        var graceText = graceUsed > 0 ? " " + t.Plural("habit.stats.grace-used", graceUsed) : "";
        return t.Format("habit.stats.streak", StreakText(t, streak), graceText, last7, last30, HabitRules.BestStreak(h, today, grace, lowDays), total);
    }
}
