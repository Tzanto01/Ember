using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>
/// Picking a time zone by region (<see cref="TimezoneIds"/>), from <c>/settings</c> or before a habit's first reminder, and back there
/// afterwards. A zone that isn't in the menus can be typed into <c>/settings</c>.
/// </summary>
public class TimezoneModule(IServiceProvider services) : HabitCardModule(services)
{
    /// <summary>The region picker's options.</summary>
    internal static readonly (string Id, string Emoji)[] Regions =
    [
        ("americas", "🌎"),
        ("europe",   "🌍"),
        ("asia",     "🌏"),
        ("pacific",  "🌏"),
        ("africa",   "🌍"),
        ("utc",      "🌐"),
    ];

    /// <summary>The timezone picker's options per region id.</summary>
    internal static readonly Dictionary<string, string[]> Timezones = new()
    {
        ["americas"] =
        [
            "America/New_York",
            "America/Chicago",
            "America/Denver",
            "America/Los_Angeles",
            "America/Anchorage",
            "Pacific/Honolulu",
            "America/Toronto",
            "America/Vancouver",
            "America/Mexico_City",
            "America/Bogota",
            "America/Lima",
            "America/Caracas",
            "America/Santiago",
            "America/Sao_Paulo",
            "America/Argentina/Buenos_Aires",
        ],
        ["europe"] =
        [
            "Europe/London",
            "Europe/Dublin",
            "Europe/Lisbon",
            "Europe/Paris",
            "Europe/Berlin",
            "Europe/Amsterdam",
            "Europe/Brussels",
            "Europe/Madrid",
            "Europe/Rome",
            "Europe/Zurich",
            "Europe/Stockholm",
            "Europe/Oslo",
            "Europe/Copenhagen",
            "Europe/Helsinki",
            "Europe/Warsaw",
            "Europe/Prague",
            "Europe/Vienna",
            "Europe/Athens",
            "Europe/Bucharest",
            "Europe/Kiev",
            "Europe/Istanbul",
            "Europe/Moscow",
        ],
        ["asia"] =
        [
            "Asia/Jerusalem",
            "Asia/Beirut",
            "Asia/Riyadh",
            "Asia/Dubai",
            "Asia/Tehran",
            "Asia/Karachi",
            "Asia/Kolkata",
            "Asia/Kathmandu",
            "Asia/Dhaka",
            "Asia/Bangkok",
            "Asia/Jakarta",
            "Asia/Singapore",
            "Asia/Kuala_Lumpur",
            "Asia/Manila",
            "Asia/Shanghai",
            "Asia/Hong_Kong",
            "Asia/Taipei",
            "Asia/Seoul",
            "Asia/Tokyo",
            "Asia/Vladivostok",
        ],
        ["pacific"] =
        [
            "Australia/Perth",
            "Australia/Adelaide",
            "Australia/Brisbane",
            "Australia/Sydney",
            "Australia/Melbourne",
            "Pacific/Auckland",
            "Pacific/Fiji",
            "Pacific/Guam",
        ],
        ["africa"] =
        [
            "Africa/Casablanca",
            "Africa/Accra",
            "Africa/Lagos",
            "Africa/Cairo",
            "Africa/Nairobi",
            "Africa/Johannesburg",
            "Indian/Mauritius",
        ],
        ["utc"] =
        [
            "UTC",
            "Etc/GMT+12",
            "Etc/GMT+11",
            "Etc/GMT+10",
            "Etc/GMT+9",
            "Etc/GMT+8",
            "Etc/GMT+7",
            "Etc/GMT+6",
            "Etc/GMT+5",
            "Etc/GMT+4",
            "Etc/GMT+3",
            "Etc/GMT+2",
            "Etc/GMT+1",
            "Etc/GMT-1",
            "Etc/GMT-2",
            "Etc/GMT-3",
            "Etc/GMT-4",
            "Etc/GMT-5",
            "Etc/GMT-6",
            "Etc/GMT-7",
            "Etc/GMT-8",
            "Etc/GMT-9",
            "Etc/GMT-10",
            "Etc/GMT-11",
            "Etc/GMT-12",
        ],
    };

    [ComponentInteraction(TimezoneIds.OpenPattern)]
    public async Task OnOpenAsync(string from)
    {
        var (t, _) = await UserAsync();
        await UpdateAsync(await MenuAsync(t, from, "onboard.region.question", "onboard.region.placeholder", TimezoneIds.Region(from),
            Regions.Select(r => new SelectMenuOptionBuilder(t.Get($"onboard.region.{r.Id}"), r.Id, emote: new Emoji(r.Emoji)))));
    }

    [ComponentInteraction(TimezoneIds.RegionPattern)]
    public async Task OnRegionAsync(string from, string[] values)
    {
        var (t, _) = await UserAsync();
        if (!Timezones.TryGetValue(values[0], out var zones)) { await AnswerAsync(t.Get("common.retry")); return; }
        await UpdateAsync(await MenuAsync(t, from, "onboard.tz.question", "onboard.tz.placeholder", TimezoneIds.Pick(from),
            zones.Select(id => new SelectMenuOptionBuilder(t.Get($"onboard.tz.{id}"), id))));
    }

    [ComponentInteraction(TimezoneIds.PickPattern)]
    public async Task OnPickAsync(string from, string[] values)
    {
        var news = await SetAsync(Services, Context.User.Id, Context.Interaction, values[0]);
        var (t, userId) = await UserAsync();
        if (news is null) await AnswerAsync(t.Get("common.retry"));
        else if (HabitRef.TryParse(from, out var habitId)) await ShowHabitAsync(t, userId, habitId, news);
        else await UpdateAsync((await SettingsCard.LoadAsync(t, Services, userId)).Build(news));
    }

    /// <summary>
    /// Stores the zone, creating the account when there is none, and moves the reminders to it. Gives the news for the card, or null for a
    /// zone Ember doesn't know.
    /// </summary>
    internal static async Task<string?> SetAsync(IServiceProvider services, ulong discordUserId, IDiscordInteraction interaction, string zone)
    {
        if (TimeZones.Find(zone) is not { HasIanaId: true } tz) return null;
        var habits = services.GetRequiredService<HabitService>();
        var userId = await habits.ResolveOrCreateDiscordUserAsync(discordUserId, Languages.FromLocale(interaction.UserLocale));
        await services.GetRequiredService<UserSettingsService>().UpdateAsync(userId, new SettingsChange(Timezone: tz.Id));
        var moved = await services.GetRequiredService<ReminderService>().RescheduleRemindersAsync(userId);
        var t = await BotTexts.ForAsync(habits, interaction);
        return t.Format("timezone.set", tz.Id) + (moved == 0 ? "" : " " + t.Plural("timezone.rescheduled", moved));
    }

    private async Task<Card> MenuAsync(Texts t, string from, string question, string placeholder, string menuId, IEnumerable<SelectMenuOptionBuilder> options)
        => new EmberCard(await CardColors.ForAsync(Habits, Context.User.Id)).Text(t.Get(question))
            .Menu(new SelectMenuBuilder(menuId, [.. options], t.Get(placeholder)))
            .Buttons(ButtonBuilder.CreateSecondaryButton(t.Get("common.back"), HabitRef.TryParse(from, out var habitId) ? HabitActionIds.Open(habitId) : SettingsIds.Home))
            .Build();

    /// <summary>Suggests every time zone the server knows whose name holds what was typed.</summary>
    public class Suggestions : AutocompleteHandler
    {
        public override Task<AutocompletionResult> GenerateSuggestionsAsync(IInteractionContext context, IAutocompleteInteraction autocompleteInteraction,
            IParameterInfo parameter, IServiceProvider services)
        {
            var typed = autocompleteInteraction.Data.Current.Value?.ToString() ?? "";
            return Task.FromResult(AutocompletionResult.FromSuccess(TimeZoneInfo.GetSystemTimeZones()
                .Where(tz => tz.Id.Contains(typed, StringComparison.OrdinalIgnoreCase) || tz.DisplayName.Contains(typed, StringComparison.OrdinalIgnoreCase))
                .Take(SlashCommandOptionBuilder.MaxChoiceCount)
                .Select(tz => new AutocompleteResult(tz.Id, tz.Id))));
        }
    }
}
