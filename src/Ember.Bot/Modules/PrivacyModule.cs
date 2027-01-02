using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;

namespace Ember.Bot.Modules;

[Group("privacy", "Control your privacy settings")]
public class PrivacyModule : CardModule
{
    private readonly HabitService _habits;
    private readonly ConsentService _consent;
    private readonly UserSettingsService _settings;
    private readonly AccountService _accounts;
    private readonly IConfiguration _config;

    public PrivacyModule(HabitService habits, ConsentService consent, UserSettingsService settings, AccountService accounts, IConfiguration config)
    {
        _habits = habits;
        _consent = consent;
        _settings = settings;
        _accounts = accounts;
        _config = config;
    }

    /// <summary>What <see cref="TryDeleteAsync"/> did.</summary>
    internal enum DeleteOutcome
    {
        /// <summary>Someone other than the button's owner clicked; nothing was deleted.</summary>
        NotYours,

        /// <summary>The account has a password or two-step sign-in, so it is deleted only in the web app; nothing was deleted.</summary>
        NeedsWebApp,

        /// <summary>The owner's data is deleted (or there was none).</summary>
        Deleted,
    }

    [SlashCommand("delete", "Permanently delete all your Ember data")]
    public async Task DeleteAsync()
    {
        var userId = Context.User.Id;
        var t = await TextsAsync();
        if (await _accounts.IsProtectedAccountAsync(await _habits.FindDiscordUserAsync(userId)))
            await AskAsync(WebAppDeleteText(t, _config));
        else
            await AskAsync(t.Get("privacy.delete.confirm"),
                ButtonBuilder.CreateSecondaryButton(t.Get("privacy.delete.button"), PrivacyIds.DeleteConfirm(userId)),
                ButtonBuilder.CreateSecondaryButton(t.Get("common.cancel"), PrivacyIds.DeleteCancel(userId)));
    }

    [ComponentInteraction(PrivacyIds.DeleteStartPattern, ignoreGroupNames: true)]
    public async Task OnStartDeleteAsync(string ownerIdStr)
    {
        if (await IsOwnerAsync(ownerIdStr)) await DeleteAsync();
    }

    [ComponentInteraction(PrivacyIds.DeleteConfirmPattern, ignoreGroupNames: true)]
    public async Task OnConfirmDeleteAsync(string ownerIdStr)
    {
        if (!await IsOwnerAsync(ownerIdStr)) return;

        var t = await TextsAsync();
        var outcome = await TryDeleteAsync(_habits, _accounts, ownerIdStr, Context.User.Id);
        await ShowAsync(outcome == DeleteOutcome.Deleted ? t.Get("privacy.delete.done") : WebAppDeleteText(t, _config));
    }

    [ComponentInteraction(PrivacyIds.DeleteCancelPattern, ignoreGroupNames: true)]
    public async Task OnCancelDeleteAsync(string ownerIdStr)
    {
        if (await IsOwnerAsync(ownerIdStr)) await ShowAsync((await TextsAsync()).Get("privacy.delete.cancelled"));
    }

    [SlashCommand("withdraw", "Withdraw your health-data consent: nothing new is saved, reminders stop")]
    public async Task WithdrawAsync()
    {
        var userId = Context.User.Id;
        var t = await TextsAsync();
        await AskAsync(t.Get("privacy.withdraw.confirm"),
            ButtonBuilder.CreateSecondaryButton(t.Get("privacy.withdraw.button"), PrivacyIds.WithdrawConfirm(userId)),
            ButtonBuilder.CreateSecondaryButton(t.Get("common.cancel"), PrivacyIds.WithdrawCancel(userId)));
    }

    [ComponentInteraction(PrivacyIds.WithdrawConfirmPattern, ignoreGroupNames: true)]
    public async Task OnConfirmWithdrawAsync(string ownerIdStr)
    {
        if (!await IsOwnerAsync(ownerIdStr)) return;

        var t = await TextsAsync();
        var userId = await _habits.FindDiscordUserAsync(Context.User.Id);
        if (!await _consent.WithdrawHealthDataConsentAsync(userId))
        {
            await ShowAsync(t.Get("privacy.withdraw.none"));
            return;
        }

        var deletesOn = (await _settings.GetCalendarTodayAsync(userId)).AddDays(ConsentService.WithdrawnDataLifetime.Days);
        await ShowAsync(t.Format("privacy.withdraw.done", deletesOn.ToString(t.Get("date.full"), t.Culture)),
            ButtonBuilder.CreateSecondaryButton(t.Get("consent.delete-button"), PrivacyIds.DeleteStart(Context.User.Id)));
    }

    [ComponentInteraction(PrivacyIds.WithdrawCancelPattern, ignoreGroupNames: true)]
    public async Task OnCancelWithdrawAsync(string ownerIdStr)
    {
        if (await IsOwnerAsync(ownerIdStr)) await ShowAsync((await TextsAsync()).Get("privacy.withdraw.cancelled"));
    }

    /// <summary>
    /// Deletes the owner's data only when the person clicking is that owner and the account has no password and no two-step sign-in
    /// (checked again here, so an older confirmation message can't skip it).
    /// </summary>
    internal static async Task<DeleteOutcome> TryDeleteAsync(HabitService habits, AccountService accounts, string ownerIdStr, ulong clickerId)
    {
        if (!IsOwner(ownerIdStr, clickerId)) return DeleteOutcome.NotYours;
        return await accounts.DeleteUnprotectedUserDataAsync(await habits.FindDiscordUserAsync(clickerId))
            ? DeleteOutcome.Deleted
            : DeleteOutcome.NeedsWebApp;
    }

    /// <summary>Where a protected account is deleted: the web app's settings, linked when the web origin is configured.</summary>
    internal static string WebAppDeleteText(Texts t, IConfiguration config)
        => WebLinks.Origin(config) is { } origin
            ? t.Format("privacy.delete.web.link", origin)
            : t.Get("privacy.delete.web.app");

    private Task<Texts> TextsAsync() => BotTexts.ForAsync(_habits, Context.Interaction);

    private async Task AskAsync(string text, params ButtonBuilder[] buttons)
        => await SendAsync(EmberCard.Notice(await CardColors.ForAsync(_habits, Context.User.Id), text, buttons));

    private Task ShowAsync(string text, params ButtonBuilder[] buttons)
        => UpdateAsync(EmberCard.Notice(SentMessage.EdgeOf(Clicked), text, buttons));

    /// <summary>Whether the button belongs to the person who clicked it; answers them when it doesn't.</summary>
    private async Task<bool> IsOwnerAsync(string ownerIdStr)
    {
        if (IsOwner(ownerIdStr, Context.User.Id)) return true;
        await RespondAsync((await TextsAsync()).Get("common.not-yours"), ephemeral: true);
        return false;
    }

    private static bool IsOwner(string ownerIdStr, ulong clickerId)
        => ulong.TryParse(ownerIdStr, out var ownerId) && ownerId == clickerId;
}
