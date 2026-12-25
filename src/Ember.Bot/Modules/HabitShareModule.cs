using Discord;
using Discord.Interactions;
using Discord.Net;
using Discord.WebSocket;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>Posts the habit picked in <c>/habit share</c>: the only message of Ember others can see, and only after a pick.</summary>
public class HabitShareModule(IServiceProvider services) : HabitCardModule(services)
{
    [ComponentInteraction(HabitIds.SelectShare + HabitIds.More)]
    public Task OnPickMoreAsync(string part, string[] values) => OnPickAsync(values);

    [ComponentInteraction(HabitIds.SelectShare)]
    public async Task OnPickAsync(string[] values)
    {
        if (await HabitAsync(values[0]) is not var (t, userId, habit)) return;

        var component = (SocketMessageComponent)Context.Interaction;
        var card = new ShareCard(t, Services.GetRequiredService<DayMarks>(), await Settings.GetAsync(userId), await Settings.GetLocalTodayAsync(userId), await Habits.GetLowDaysAsync(userId))
            .Build(habit, Context.User.Username, picture: component.Permissions.AttachFiles);

        await component.DeferAsync();
        string news;
        try
        {
            if (card.Files.Count == 0) await component.FollowupAsync(components: card.Components, allowedMentions: AllowedMentions.None);
            else await component.FollowupWithFilesAsync(card.Files, components: card.Components, allowedMentions: AllowedMentions.None);
            news = t.Get("habit.share.posted");
        }
        catch (HttpException)
        {
            news = t.Get("habit.share.failed");
        }
        finally
        {
            card.Release();
        }

        var done = EmberCard.Notice(SentMessage.EdgeOf(component.Message), news);
        await component.ModifyOriginalResponseAsync(m => done.ApplyTo(m, component.Message));
    }
}
