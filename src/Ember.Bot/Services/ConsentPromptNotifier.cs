using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.Messages;
using Ember.Bot.Modules;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace Ember.Bot.Services;

/// <summary>
/// After any successful interaction outside a <see cref="QuietAttribute"/> module, asks a user who already has habits but hasn't agreed to the
/// health-data consent yet, with an ephemeral follow-up, at most once per local day until they agree, and not for
/// <see cref="ConsentService.ConsentDeclineBackoffDays"/> after they decline.
/// </summary>
public class ConsentPromptNotifier
{
    private readonly IServiceProvider _services;
    private readonly ILogger<ConsentPromptNotifier> _logger;

    public ConsentPromptNotifier(IServiceProvider services, ILogger<ConsentPromptNotifier> logger)
    {
        _services = services;
        _logger = logger;
    }

    public async Task OnInteractionExecutedAsync(ICommandInfo command, IInteractionContext context, IResult result)
    {
        if (!QuietAttribute.AllowsNoticeAfter(command, context, result))
            return;

        using var scope = _services.CreateScope();
        var habits = scope.ServiceProvider.GetRequiredService<HabitService>();
        var consent = scope.ServiceProvider.GetRequiredService<ConsentService>();
        Guid userId;
        try
        {
            userId = await habits.FindDiscordUserAsync(context.User.Id);
            if (!await consent.ClaimConsentPromptAsync(userId))
                return;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not check health-data consent for user {UserId}.", context.User.Id);
            return;
        }

        try
        {
            var t = await BotTexts.ForAsync(habits, context.Interaction);
            var card = ConsentPrompt.Prompt(t, await CardColors.ForAsync(habits, context.User.Id),
                scope.ServiceProvider.GetRequiredService<IConfiguration>(), context.User.Id);
            await context.Interaction.FollowupAsync(components: card.Components, allowedMentions: AllowedMentions.None, ephemeral: true);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not show the consent prompt to user {UserId}.", context.User.Id);
            try { await consent.ReleaseConsentPromptAsync(userId); }
            catch (Exception releaseEx) { _logger.LogWarning(releaseEx, "Could not re-arm the consent prompt for user {UserId}.", context.User.Id); }
        }
    }
}
