using System.Globalization;
using Discord;
using Discord.Interactions;
using Discord.WebSocket;
using Ember.Bot.Discord;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace Ember.Bot.Modules;

/// <summary>
/// Handles the buttons on MissedDayReflectionJob DMs.
/// Custom IDs: reflect:dismiss:{userId}, reflect:log:{userId}:{yyyyMMdd}, reflect:low:{userId}:{yyyyMMdd},
/// and the chooser selects reflect:pick:{userId}:{yyyyMMdd} and, past 25 open habits, reflect:more:{userId}:{yyyyMMdd}:{part}
/// (habit id values), which replace the check-in's content when several habits are open, so picking closes the check-in itself.
/// </summary>
public class ReflectDismissModule : InteractionModuleBase<SocketInteractionContext>
{
    private readonly HabitService _habits;
    private readonly ConsentService _consent;
    private readonly UserSettingsService _settings;
    private readonly IConfiguration _config;
    private readonly ILogger<ReflectDismissModule> _logger;

    public ReflectDismissModule(HabitService habits, ConsentService consent, UserSettingsService settings, IConfiguration config, ILogger<ReflectDismissModule> logger)
    {
        _habits = habits;
        _consent = consent;
        _settings = settings;
        _config = config;
        _logger = logger;
    }

    [ComponentInteraction(ReflectIds.DismissPattern)]
    public async Task DismissAsync(string userId)
    {
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        await RespondAsync(t.Get("reflect.dismissed"), ephemeral: true);

        // Delete the original DM message so the user's DMs stay clean.
        try
        {
            if (Context.Interaction is SocketMessageComponent component)
                await component.Message.DeleteAsync();
        }
        catch (Exception ex) when (DiscordFailures.IsRequestFailure(ex))
        {
            _logger.LogDebug(ex, "Could not delete the missed-day DM for interaction {InteractionId}.", Context.Interaction.Id);
        }
    }

    [ComponentInteraction(ReflectIds.LogPattern)]
    public async Task LogAsync(string ownerIdStr, string dateStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!IsOwner(ownerIdStr)) { await NotYoursAsync(t); return; }
        if (!TryParseDate(dateStr, out var date)) { await BadIdAsync(t); return; }

        var open = await OpenHabitsAsync(_habits, _settings, userId, date);
        if (open.Count == 0)
        {
            await CloseAsync(t.Get("reflect.already-logged"));
            return;
        }

        if (open.Count == 1)
        {
            var result = await _habits.AddCheckInAsync(userId, open[0].Id, date);
            if (result == DayEditResult.ConsentRequired)
            {
                await ConsentPrompt.RespondAsync(Context, _config, _habits, _consent);
                return;
            }
            if (result != DayEditResult.Saved)
            {
                await RespondAsync(t.Get("common.not-found"), ephemeral: true);
                return;
            }
            await CloseAsync(t.Format("reflect.logged-one", open[0].Name, Label(t, date)));
            return;
        }

        await ShowPickerAsync(t.Format("reflect.pick.question", Label(t, date)), Picker(t, Context.User.Id, dateStr, open));
    }

    /// <summary>
    /// The chooser of <paramref name="open"/> habits: one multi-select per 25 habits (<see cref="ReflectIds.Pick"/>, then
    /// <see cref="ReflectIds.PickMore"/>), numbered once there are several, and the low-day and move-on buttons on the row below.
    /// </summary>
    internal static MessageComponent Picker(Texts t, ulong ownerId, string dateStr, IReadOnlyList<Habit> open)
    {
        var builder = new ComponentBuilder();
        var menus = open.Chunk(SelectMenuBuilder.MaxOptionCount).Take(ComponentBuilder.MaxActionRowCount - 1).ToList();
        for (var part = 0; part < menus.Count; part++)
        {
            var from = part * SelectMenuBuilder.MaxOptionCount + 1;
            var placeholder = t.Get("reflect.pick.placeholder");
            var menu = new SelectMenuBuilder()
                .WithCustomId(part == 0 ? ReflectIds.Pick(ownerId, dateStr) : ReflectIds.PickMore(ownerId, dateStr, part + 1))
                .WithPlaceholder(menus.Count > 1 ? $"{placeholder} ({from}–{from + menus[part].Length - 1})" : placeholder)
                .WithMinValues(1)
                .WithMaxValues(menus[part].Length);
            foreach (var habit in menus[part])
                menu.AddOption(habit.Name.Length > 100 ? habit.Name[..100] : habit.Name, habit.Id.ToString());
            builder.WithSelectMenu(menu, row: part);
        }

        return builder
            .WithButton(t.Get("reflect.low-button"), ReflectIds.Low(ownerId, dateStr), ButtonStyle.Secondary, new Emoji("🌙"), row: menus.Count)
            .WithButton(t.Get("reflect.move-on"), ReflectIds.Dismiss(ownerId), ButtonStyle.Secondary, row: menus.Count)
            .Build();
    }

    [ComponentInteraction(ReflectIds.PickMorePattern)]
    public Task PickMoreAsync(string ownerIdStr, string dateStr, string part, string[] values) => PickAsync(ownerIdStr, dateStr, values);

    /// <summary>
    /// Logs the picked habits for the day and closes the check-in. When the chooser had more than one menu and habits are still open,
    /// it stays with those, so habits from another menu can be logged too.
    /// </summary>
    [ComponentInteraction(ReflectIds.PickPattern)]
    public async Task PickAsync(string ownerIdStr, string dateStr, string[] values)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!IsOwner(ownerIdStr)) { await NotYoursAsync(t); return; }
        if (!TryParseDate(dateStr, out var date)) { await BadIdAsync(t); return; }

        var severalMenus = (await OpenHabitsAsync(_habits, _settings, userId, date)).Count > SelectMenuBuilder.MaxOptionCount;
        var logged = 0;
        foreach (var value in values)
        {
            if (!HabitRef.TryParse(value, out var habitId)) continue;
            var result = await _habits.AddCheckInAsync(userId, habitId, date);
            if (result == DayEditResult.ConsentRequired)
            {
                await ConsentPrompt.RespondAsync(Context, _config, _habits, _consent);
                return;
            }
            if (result == DayEditResult.Saved) logged++;
        }

        var loggedText = t.Plural("reflect.logged", logged, Label(t, date));
        if (severalMenus && await OpenHabitsAsync(_habits, _settings, userId, date) is { Count: > 0 } stillOpen)
        {
            await ShowPickerAsync($"{loggedText}\n{t.Format("reflect.pick.more", Label(t, date))}", Picker(t, Context.User.Id, dateStr, stillOpen));
            return;
        }

        await CloseAsync(loggedText);
    }

    [ComponentInteraction(ReflectIds.LowPattern)]
    public async Task LowDayAsync(string ownerIdStr, string dateStr)
    {
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);
        if (!IsOwner(ownerIdStr)) { await NotYoursAsync(t); return; }
        if (!TryParseDate(dateStr, out var date)) { await BadIdAsync(t); return; }

        if (await _habits.SetLowDayAsync(userId, date) == DayEditResult.ConsentRequired)
        {
            await ConsentPrompt.RespondAsync(Context, _config, _habits, _consent);
            return;
        }

        await CloseAsync(t.Format("reflect.low-marked", Label(t, date)));
    }

    /// <summary>
    /// The user's daily and weekdays habits that are still open to log as done on <paramref name="date"/> (neither done nor skipped,
    /// <see cref="HabitRules.IsOpenDaily"/>), in creation order.
    /// </summary>
    internal static async Task<List<Habit>> OpenHabitsAsync(HabitService habits, UserSettingsService settings, Guid userId, DateOnly date)
    {
        var tz = await settings.GetTimeZoneAsync(userId);
        return (await habits.GetHabitsWithLogsOnAsync(userId, date)).Where(h => HabitRules.IsOpenDaily(h, date, tz)).ToList();
    }

    private async Task ShowPickerAsync(string text, MessageComponent picker) =>
        await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
        {
            m.Content = text;
            m.Embed = null;
            m.Components = picker;
        });

    private async Task CloseAsync(string text) =>
        await ((SocketMessageComponent)Context.Interaction).UpdateAsync(m =>
        {
            m.Content = text;
            m.Embed = null;
            m.Components = new ComponentBuilder().Build();
        });

    private static string Label(Texts t, DateOnly date) => date.ToString(t.Get("date.long"), t.Culture);

    private bool IsOwner(string ownerIdStr) => ulong.TryParse(ownerIdStr, out var ownerId) && ownerId == Context.User.Id;

    private static bool TryParseDate(string value, out DateOnly date) =>
        DateOnly.TryParseExact(value, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);

    private async Task NotYoursAsync(Texts t) =>
        await RespondAsync(t.Get("common.not-yours"), ephemeral: true);

    private async Task BadIdAsync(Texts t) =>
        await RespondAsync(t.Get("common.retry.comma"), ephemeral: true);
}
