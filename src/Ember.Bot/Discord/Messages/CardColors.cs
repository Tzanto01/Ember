using Discord;
using Ember.Core.Models;
using Ember.Core.Services;

namespace Ember.Bot.Discord.Messages;

/// <summary>The edge colour of an <see cref="EmberCard"/>: the accent of the account's app theme, as the web app's theme files have it.</summary>
internal static class CardColors
{
    /// <summary>Hearthlight's flame, the app's default theme.</summary>
    private static readonly Color Hearthlight = new(0xF69835);

    /// <summary>The colour of <paramref name="theme"/> (one of <see cref="UserSettings.Themes"/>); Hearthlight's while the user picked none.</summary>
    internal static Color For(string? theme) => theme switch
    {
        "fieldnotes" => new Color(0xA9D29C),
        "tidepool" => new Color(0x7DD5D8),
        "marigold" => new Color(0xF6C755),
        _ => Hearthlight,
    };

    /// <summary>The colour of the account linked to this Discord user; Hearthlight's without one.</summary>
    internal static async Task<Color> ForAsync(HabitService habits, ulong discordUserId)
        => For((await habits.FindDiscordSettingsAsync(discordUserId))?.Theme);
}
