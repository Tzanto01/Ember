using Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Discord.Messages;

/// <summary>The settings panel, one row per setting: what is either on or off is switched right there, the rest opens its choices.</summary>
internal sealed class SettingsCard(Texts t, UserSettings settings, bool reminders, string? webOrigin)
{
    internal const int MaxFlexDays = 3;

    /// <summary>Loads in a scope of its own, so it reads what is stored and never what an earlier write of the same interaction still has in memory.</summary>
    internal static async Task<SettingsCard> LoadAsync(Texts t, IServiceProvider services, Guid userId)
    {
        await using var scope = services.CreateAsyncScope();
        return new(t, await scope.ServiceProvider.GetRequiredService<UserSettingsService>().GetAsync(userId),
            await scope.ServiceProvider.GetRequiredService<ReminderService>().GetDiscordRemindersAsync(userId),
            WebLinks.Origin(services.GetRequiredService<IConfiguration>()));
    }

    internal Card Build(string? news = null)
    {
        var card = Heading(news).Divider()
            .Row(t.Get("settings.timezone"), settings.Timezone, Button("common.change", TimezoneIds.Open(TimezoneIds.Settings)));
        AddSwitch(card, "settings.reminders", SettingsIds.Reminders, reminders);
        card.Row(t.Get("settings.nudge"), settings.SecondReminderMinutes == 0 ? t.Get("settings.off") : t.Format("settings.nudge.after", Delay(settings.SecondReminderMinutes)),
            Button("common.change", SettingsIds.Open(SettingsIds.SecondReminder)));
        AddSwitch(card, "settings.recap", SettingsIds.WeeklyRecap, settings.DiscordWeeklySummary);
        AddSwitch(card, "settings.streaks", SettingsIds.Streaks, settings.ShowStreaks);
        if (settings.ShowStreaks)
            card.Row(t.Get("settings.flex"), t.Plural("settings.flex.count", settings.GraceDaysPerWeek), Button("common.change", SettingsIds.Open(SettingsIds.FlexDays)));

        var (name, other) = settings.Language == Languages.German ? ("Deutsch", ("English", Languages.English)) : ("English", ("Deutsch", Languages.German));
        card.Row(t.Get("settings.language"), name, ButtonBuilder.CreateSecondaryButton(other.Item1, SettingsIds.Set(SettingsIds.Language, other.Item2)));
        if (webOrigin is not null) card.Small(t.Get("settings.more")).Buttons(ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), $"{webOrigin}/settings"));
        return card.Build();
    }

    /// <summary>How long after a reminder the second one comes.</summary>
    internal Card BuildSecondReminder() => Heading(t.Get("settings.nudge.question")).Buttons(UserSettings.SecondReminderChoices.Order()
        .Select(m => Choice(m == 0 ? t.Get("settings.off") : Delay(m), SettingsIds.Set(SettingsIds.SecondReminder, m), m == settings.SecondReminderMinutes)))
        .Buttons(Button("common.back", SettingsIds.Home)).Build();

    /// <summary>How many days a week without a check-in a streak carries.</summary>
    internal Card BuildFlexDays() => Heading(t.Get("settings.flex.question")).Buttons(Enumerable.Range(0, MaxFlexDays + 1)
        .Select(n => Choice(t.Plural("settings.flex.count", n), SettingsIds.Set(SettingsIds.FlexDays, n), n == settings.GraceDaysPerWeek)))
        .Buttons(Button("common.back", SettingsIds.Home)).Build();

    private EmberCard Heading(string? line) => new EmberCard(CardColors.For(settings.Theme)).Heading(t.Get("settings.title"), line);

    private void AddSwitch(EmberCard card, string name, string setting, bool on)
        => card.Row(t.Get(name), t.Get(on ? "settings.on" : "settings.off"), Button(on ? "settings.turn-off" : "settings.turn-on", SettingsIds.Set(setting, !on)));

    private string Delay(int minutes) => t.Get(minutes switch { 15 => "duration.15m", 30 => "duration.30m", 60 => "duration.1h", _ => "duration.2h" });

    private static ButtonBuilder Choice(string label, string id, bool current) => ButtonBuilder.CreateSecondaryButton(current ? $"{label} ✓" : label, id);

    private ButtonBuilder Button(string key, string id) => ButtonBuilder.CreateSecondaryButton(t.Get(key), id);
}
