using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>
/// <c>/fireside</c> and the buttons of the Fireside DMs (<see cref="FiresideCard"/>, <see cref="FiresideIds"/>). Turning Fireside on and
/// choosing the name happen in the app. A link id in a button counts only when it is one of the clicking user's own.
/// </summary>
public class FiresideModule(IServiceProvider services) : HabitCardModule(services)
{
    private readonly FiresideService _fireside = services.GetRequiredService<FiresideService>();

    [SlashCommand("fireside", "Send and get warmth from friends at your fireside")]
    public async Task FiresideAsync()
    {
        var (t, userId) = await UserAsync();
        await SendAsync(await HomeAsync(t, userId));
    }

    [ComponentInteraction(FiresideIds.Home)]
    public async Task OnHomeAsync()
    {
        var (t, userId) = await UserAsync();
        await UpdateAsync(await HomeAsync(t, userId));
    }

    [ComponentInteraction(FiresideIds.Code)]
    public async Task OnCodeAsync()
    {
        var (t, userId) = await UserAsync();
        var code = userId == Guid.Empty ? null : await _fireside.CreateCodeAsync(userId);
        await UpdateAsync(await HomeAsync(t, userId, code is null ? null : t.Format("fireside.code", FiresideService.DisplayCode(code.Code))));
    }

    [ComponentInteraction(FiresideIds.Join)]
    public async Task OnJoinAsync() => await RespondWithModalAsync(JoinForm((await UserAsync()).Texts));

    /// <summary>The <see cref="FiresideJoinModal"/> form with its labels in the user's language.</summary>
    internal static Modal JoinForm(Texts t) => new ModalBuilder()
        .WithTitle(t.Get("fireside.join.modal.title"))
        .WithCustomId(FiresideIds.JoinModal)
        .AddTextInput(t.Get("fireside.join.modal.label"), "fireside_code", TextInputStyle.Short,
            minLength: 1, maxLength: FiresideService.MaxCodeInputLength, required: true)
        .Build();

    [ModalInteraction(FiresideIds.JoinModal)]
    public async Task OnJoinSubmittedAsync(FiresideJoinModal form)
    {
        var (t, userId) = await UserAsync();
        if (userId == Guid.Empty)
        {
            await UpdateAsync(await HomeAsync(t, userId));
            return;
        }

        var (result, friend, _) = await _fireside.JoinAsync(userId, form.Code);
        await UpdateAsync(await HomeAsync(t, userId, result switch
        {
            FiresideJoinResult.Joined when friend is not null => t.Format("fireside.joined", EmberCard.Plain(friend.Name)),
            FiresideJoinResult.Off => t.Get("fireside.off"),
            FiresideJoinResult.Full => t.Get("fireside.full"),
            FiresideJoinResult.RateLimited => t.Get("fireside.too-many"),
            _ => t.Get("fireside.invalid-code"),
        }));
    }

    [ComponentInteraction(FiresideIds.To)]
    public async Task OnPickFriendAsync(string[] values)
    {
        var (t, userId) = await UserAsync();
        await UpdateAsync(await OwnLinkAsync(userId, values.FirstOrDefault()) is { } linkId
            ? FiresideCard.Messages(t, await EdgeAsync(), linkId)
            : await HomeAsync(t, userId, t.Get("fireside.unavailable")));
    }

    [ComponentInteraction(FiresideIds.MessagePattern)]
    public async Task OnPickMessageAsync(string link, string[] values)
    {
        var (t, userId) = await UserAsync();
        var result = int.TryParse(link, out var linkId) && userId != Guid.Empty
            ? await _fireside.SendWarmthAsync(userId, linkId, values.FirstOrDefault())
            : FiresideSendResult.NotFound;
        await UpdateAsync(await HomeAsync(t, userId, t.Get(result switch
        {
            FiresideSendResult.Sent => "fireside.sent",
            FiresideSendResult.Limit => "fireside.limit",
            _ => "fireside.unavailable",
        })));
    }

    /// <summary>"Send some back" on a Fireside DM; the DM stays as it is.</summary>
    [ComponentInteraction(FiresideIds.BackPattern)]
    public async Task OnSendBackAsync(string link)
    {
        var (t, userId) = await UserAsync();
        if (await OwnLinkAsync(userId, link) is { } linkId) await SendAsync(FiresideCard.Messages(t, await EdgeAsync(), linkId));
        else await AnswerAsync(t.Get("fireside.unavailable"));
    }

    /// <summary>"Okay" on a Fireside DM: the buttons go, and so does the user's own warmth named in the button.</summary>
    [ComponentInteraction(FiresideIds.OkPattern)]
    public async Task OnOkayAsync(string link)
    {
        if (link.Split(':') is [_, var warmth] && int.TryParse(warmth, out var warmthId)
            && await Habits.FindDiscordUserAsync(Context.User.Id) is var userId && userId != Guid.Empty)
            await _fireside.DismissWarmthAsync(userId, warmthId);
        await UpdateAsync(SentMessage.Edited(Clicked, _ => null));
    }

    private Task<Color> EdgeAsync() => CardColors.ForAsync(Habits, Context.User.Id);

    private async Task<Card> HomeAsync(Texts t, Guid userId, string? news = null)
        => FiresideCard.Home(t, await EdgeAsync(), userId == Guid.Empty ? null : await _fireside.GetStateAsync(userId), WebOrigin, news);

    /// <summary>The link id when <paramref name="value"/> is one of the user's own links, else null.</summary>
    private async Task<int?> OwnLinkAsync(Guid userId, string? value)
        => userId != Guid.Empty && int.TryParse(value, out var linkId) && await _fireside.GetFriendAsync(userId, linkId) is not null ? linkId : null;
}
