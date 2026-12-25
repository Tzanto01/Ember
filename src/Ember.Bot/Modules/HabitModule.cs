using Discord.Interactions;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Messages;
using Ember.Core.Rules;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>The <c>/habit</c> commands; what follows them is in <see cref="HabitAddModule"/>, <see cref="HabitManageModule"/>, <see cref="HabitProgressModule"/> and <see cref="HabitShareModule"/>.</summary>
[Group("habit", "Track your habits")]
public class HabitModule(IServiceProvider services) : HabitCardModule(services)
{
    [SlashCommand("add", "Add a habit: your own, or one from the list")]
    public async Task AddAsync()
    {
        var (t, userId) = await UserAsync();
        if (!await Consent.HasHealthDataConsentAsync(userId)) await AskConsentAsync();
        else if (await Habits.AtHabitLimitAsync(userId)) await AnswerAsync(t.Format("habit.limit", Limits.HabitsPerUser));
        else await RespondWithModalAsync(HabitAddModule.Form(t));
    }

    [SlashCommand("manage", "Change a habit: name, days, reminder, pause or delete")]
    public async Task ManageAsync()
    {
        var (t, userId) = await UserAsync();
        await SendAsync(await HabitManageModule.StartAsync(t, Services, userId));
    }

    [SlashCommand("progress", "See how your habits are going, and fill in past days")]
    public async Task ProgressAsync()
    {
        var (t, userId) = await UserAsync();
        await SendAsync(await ProgressCard.StartAsync(t, Services, userId));
    }

    [SlashCommand("share", "Share a habit card publicly in this channel")]
    public async Task ShareAsync()
    {
        var (t, userId) = await UserAsync();
        var habits = await Habits.GetHabitsWithSlipsAsync(userId);
        var settings = await Settings.GetAsync(userId);
        await SendAsync(habits.Count == 0
            ? EmberCard.Notice(CardColors.For(settings.Theme), t.Get("habit.none"))
            : HabitPicker.Build(t, settings, await Settings.GetLocalTodayAsync(userId), habits, HabitIds.SelectShare, t.Get("habit.share.question"), t.Get("habit.share.hint")));
    }
}
