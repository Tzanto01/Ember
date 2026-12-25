using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>A module whose cards show the user's own habits or settings. A habit id in a button is always looked up among the user's habits.</summary>
public abstract class HabitCardModule(IServiceProvider services) : CardModule
{
    private protected IServiceProvider Services { get; } = services;
    private protected HabitService Habits { get; } = services.GetRequiredService<HabitService>();
    private protected ConsentService Consent { get; } = services.GetRequiredService<ConsentService>();
    private protected UserSettingsService Settings { get; } = services.GetRequiredService<UserSettingsService>();
    private protected IConfiguration Config { get; } = services.GetRequiredService<IConfiguration>();

    private protected string? WebOrigin => WebLinks.Origin(Config);

    /// <summary>The user's texts and account id, <see cref="Guid.Empty"/> without an account.</summary>
    private protected async Task<(Texts Texts, Guid UserId)> UserAsync()
        => (await BotTexts.ForAsync(Habits, Context.Interaction), await Habits.FindDiscordUserAsync(Context.User.Id));

    /// <summary>
    /// The user's habit in <paramref name="habitId"/>. Without one it answers why and gives null; a let-go habit counts as none when only a
    /// <paramref name="build"/> habit will do.
    /// </summary>
    private protected async Task<(Texts Texts, Guid UserId, Habit Habit)?> HabitAsync(string habitId, bool build = false)
    {
        var (t, userId) = await UserAsync();
        if (!HabitRef.TryParse(habitId, out var id)) await AnswerAsync(t.Get("common.retry"));
        else if (await Habits.GetHabitAsync(userId, id) is not { } habit) await AnswerAsync(t.Get("common.not-found"));
        else if (build && habit.Kind == HabitKind.LetGo) await AnswerAsync(t.Get("habit.letgo.web-only"));
        else return (t, userId, habit);
        return null;
    }

    /// <summary>Turns the message into the habit's card as it is now, with <paramref name="news"/> on it.</summary>
    private protected async Task ShowHabitAsync(Texts t, Guid userId, Guid habitId, string? news = null)
    {
        if (await HabitCard.LoadAsync(t, Services, userId, habitId) is { } card) await UpdateAsync(card.Build(news));
        else await AnswerAsync(t.Get("common.not-found"));
    }

    /// <summary>Answers with a plain text and leaves the card as it is.</summary>
    private protected Task AnswerAsync(string text) => RespondAsync(text, ephemeral: true);

    /// <summary>Answers with the consent question and leaves the card as it is.</summary>
    internal virtual Task AskConsentAsync() => ConsentPrompt.RespondAsync(Context, Config, Habits, Consent);
}
