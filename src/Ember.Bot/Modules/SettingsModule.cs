using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary><c>/settings</c>: the account's settings that matter in Discord, on one card (<see cref="SettingsCard"/>, <see cref="SettingsIds"/>).</summary>
public class SettingsModule(IServiceProvider services) : HabitCardModule(services)
{
    [SlashCommand("settings", "Time zone, reminders, streaks and language")]
    public async Task SettingsAsync([Summary("timezone", "Start typing your city or region"), Autocomplete(typeof(TimezoneModule.Suggestions))] string? timezone = null)
    {
        var news = timezone is null ? null : await TimezoneModule.SetAsync(Services, Context.User.Id, Context.Interaction, timezone);
        var (t, userId) = await UserAsync();
        if (timezone is not null) news ??= t.Format("timezone.not-found", EmberCard.Plain(timezone));
        await SendAsync((await SettingsCard.LoadAsync(t, Services, userId)).Build(news));
    }

    [ComponentInteraction(SettingsIds.Home)]
    public Task OnHomeAsync() => ShowAsync();

    [ComponentInteraction(SettingsIds.OpenPattern)]
    public async Task OnOpenAsync(string setting)
    {
        var (t, userId) = await UserAsync();
        var card = await SettingsCard.LoadAsync(t, Services, userId);
        await UpdateAsync(setting switch
        {
            SettingsIds.SecondReminder => card.BuildSecondReminder(),
            SettingsIds.FlexDays => card.BuildFlexDays(),
            _ => card.Build(),
        });
    }

    [ComponentInteraction(SettingsIds.SetPattern)]
    public async Task OnSetAsync(string setting, string value)
    {
        bool? on = value switch { "on" => true, "off" => false, _ => null };
        var number = int.TryParse(value, out var n) ? n : -1;
        var change = setting switch
        {
            SettingsIds.Reminders or SettingsIds.WeeklyRecap when on is not null => new SettingsChange(DiscordWeeklySummary: setting == SettingsIds.WeeklyRecap ? on : null),
            SettingsIds.Streaks when on is not null => new SettingsChange(ShowStreaks: on),
            SettingsIds.SecondReminder when UserSettings.SecondReminderChoices.Contains(number) => new SettingsChange(SecondReminderMinutes: number),
            SettingsIds.FlexDays when number is >= 0 and <= SettingsCard.MaxFlexDays => new SettingsChange(GraceDaysPerWeek: number),
            SettingsIds.Language when value is Languages.English or Languages.German => new SettingsChange(Language: value),
            _ => null,
        };
        if (change is null) { await AnswerAsync((await UserAsync()).Texts.Get("common.retry")); return; }

        var userId = await Habits.ResolveOrCreateDiscordUserAsync(Context.User.Id, Languages.FromLocale(Context.Interaction.UserLocale));
        if (setting == SettingsIds.Reminders) await Services.GetRequiredService<ReminderService>().SetDiscordRemindersAsync(userId, on == true);
        else await Settings.UpdateAsync(userId, change);
        await ShowAsync();
    }

    private async Task ShowAsync()
    {
        var (t, userId) = await UserAsync();
        await UpdateAsync((await SettingsCard.LoadAsync(t, Services, userId)).Build());
    }
}
