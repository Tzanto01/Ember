using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;

namespace Ember.Bot.Discord.Messages;

/// <summary>Asks which habit: one menu per 25 habits, enough for all <see cref="Limits.HabitsPerUser"/>.</summary>
internal static class HabitPicker
{
    private const int MaxMenus = Limits.HabitsPerUser / SelectMenuBuilder.MaxOptionCount;

    /// <summary>
    /// The first menu has <paramref name="selectId"/>, the next ones <see cref="HabitIds.SelectMore"/>. With more than one menu each names the
    /// habits it holds by number. A let-go habit shows its days free, any other how often it is due.
    /// </summary>
    internal static Card Build(Texts t, UserSettings settings, DateOnly today, IReadOnlyList<Habit> habits, string selectId, string question, string? news = null)
    {
        var tz = TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc;
        var card = new EmberCard(CardColors.For(settings.Theme)).Heading(question, news);
        var menus = habits.Chunk(SelectMenuBuilder.MaxOptionCount).Take(MaxMenus).ToList();
        for (var part = 0; part < menus.Count; part++)
        {
            var from = part * SelectMenuBuilder.MaxOptionCount + 1;
            var placeholder = t.Get("habit.pick.placeholder");
            var options = menus[part].Select(h => new SelectMenuOptionBuilder(HabitText.Shortened(h.Name, SelectMenuOptionBuilder.MaxSelectLabelLength), h.Id.ToString(),
                h.Kind == HabitKind.LetGo ? HabitText.DaysFreeText(t, LetGoRules.StatsOn(h, today, tz).DaysFree) : HabitText.FrequencyLabel(t, h)));
            card.Menu(new SelectMenuBuilder(part == 0 ? selectId : HabitIds.SelectMore(selectId, part + 1), [.. options],
                menus.Count > 1 ? $"{placeholder} ({from}–{from + menus[part].Length - 1})" : placeholder));
        }
        return card.Build();
    }
}
