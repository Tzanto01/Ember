using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Moment;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Ember.Bot.Modules;

/// <summary>
/// <c>/moment</c>: slow breathing, 5-4-3-2-1 and crisis lines in one message that only the user sees. It needs no account and no consent,
/// asks for nothing, and stores nothing: where the user is stands in the button ids. It still answers when the database doesn't.
/// </summary>
[Quiet]
public class MomentModule : CardModule
{
    /// <summary>How long the account may take to load; Discord drops an interaction that isn't answered within 3 seconds.</summary>
    private static readonly TimeSpan AccountTimeout = TimeSpan.FromSeconds(1.5);

    private readonly IServiceScopeFactory _scopes;
    private readonly IConfiguration _config;
    private readonly ILogger<MomentModule> _logger;

    public MomentModule(IServiceScopeFactory scopes, IConfiguration config, ILogger<MomentModule> logger)
    {
        _scopes = scopes;
        _config = config;
        _logger = logger;
    }

    [SlashCommand("moment", "Breathe, ground yourself or find someone to talk to")]
    public async Task MomentAsync() => await SendAsync((await CardsAsync()).At(MomentIds.Home));

    [ComponentInteraction(MomentIds.Start)]
    public async Task OnStartAsync() => await MomentAsync();

    [ComponentInteraction(MomentIds.GoPattern)]
    public async Task OnGoAsync(string step) => await UpdateAsync((await CardsAsync()).At(step));

    [ComponentInteraction(MomentIds.HelpPattern)]
    public async Task OnHelpAsync(string step) => await UpdateAsync((await CardsAsync()).Help(step));

    [ComponentInteraction(MomentIds.RegionPattern)]
    public async Task OnRegionAsync(string step, string[] regions) => await UpdateAsync((await CardsAsync()).Help(step, regions[0]));

    private async Task<MomentCards> CardsAsync()
    {
        var settings = await AccountSettingsAsync();
        var t = BotTexts.For(settings?.Language ?? Languages.FromLocale(Context.Interaction.UserLocale));
        return new MomentCards(t, settings, WebLinks.Origin(_config));
    }

    private async Task<UserSettings?> AccountSettingsAsync()
    {
        try
        {
            return await FindSettingsAsync(Context.User.Id).WaitAsync(AccountTimeout);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not read an account's settings; answering in the Discord language.");
            return null;
        }
    }

    /// <summary>
    /// Reads the settings in a scope of its own, so a lookup that <see cref="AccountTimeout"/> gave up on can end by itself. Cancelling it
    /// would not be enough: Npgsql waits for a silent server to confirm the cancellation.
    /// </summary>
    internal virtual async Task<UserSettings?> FindSettingsAsync(ulong discordUserId)
    {
        await using var scope = _scopes.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<HabitService>().FindDiscordSettingsAsync(discordUserId);
    }
}
