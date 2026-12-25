using System.Globalization;
using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Localization;
using Ember.Core.Models;
using Ember.Core.Rules;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Ember.Bot.Modules;

/// <summary>
/// <c>/today</c>, the day at a glance with one tap per habit, and <c>/done</c>, which logs a habit by its name and answers with the same
/// card. Every button turns the message into the card as it is afterwards.
/// </summary>
public class TodayModule(IServiceProvider services) : HabitCardModule(services)
{
    [SlashCommand("today", "See your day and check things off with one tap")]
    public async Task TodayAsync()
    {
        var (t, userId) = await UserAsync();
        await SendAsync((await LoadAsync(t, userId)).Build());
    }

    [SlashCommand("done", "Check off a habit by its name")]
    public async Task DoneAsync([Summary("habit", "Start typing its name"), Autocomplete(typeof(OpenHabits)), MaxLength(Limits.HabitNameLength)] string name)
    {
        var (t, userId) = await UserAsync();
        var card = await LoadAsync(t, userId);
        if (Find(card.Habits, name) is not { } habit)
        {
            await SendAsync(card.Build(news: new TodayNews(t.Format("today.done.unknown", EmberCard.Plain(name)))));
            return;
        }

        string? news;
        if (habit.Kind == HabitKind.LetGo)
        {
            var result = await Habits.MarkMadeItAsync(userId, habit.Id, card.Today);
            if (result == MadeItResult.ConsentRequired) { await AskConsentAsync(); return; }
            news = t.Get(result == MadeItResult.Saved ? "habit.letgo.made-it.ack" : "habit.letgo.made-it.not-free");
        }
        else if (card.IsDone(habit)) news = t.Format("today.done.already", EmberCard.Plain(habit.Name));
        else
        {
            var count = card.CountOf(habit) + 1;
            var result = await Habits.SetCountAsync(userId, habit.Id, card.Today, count, Context.Guild?.Id);
            if (result == DayEditResult.ConsentRequired) { await AskConsentAsync(); return; }
            news = result != DayEditResult.Saved ? t.Get("common.not-found")
                : count == habit.TimesPerDay ? t.Format("today.done.finished", EmberCard.Plain(habit.Name))
                : t.Format("today.done.counted", EmberCard.Plain(habit.Name), count, habit.TimesPerDay);
        }

        card = await LoadAsync(t, userId);
        await SendAsync(card.Build(card.PageOf(habit.Id), new TodayNews(news, habit.Id)));
    }

    [ComponentInteraction(TodayIds.PagePattern)]
    public async Task OnPageAsync(int page)
    {
        var (t, userId) = await UserAsync();
        await UpdateAsync((await LoadAsync(t, userId)).Build(page));
    }

    [ComponentInteraction(TodayIds.CountPattern)]
    public Task OnCountAsync(string habitIdStr, string day, int from, int to, int page) => ChangeAsync(day, page, async (t, userId, today) =>
    {
        if (!Guid.TryParse(habitIdStr, out var habitId) || await Habits.GetHabitAsync(userId, habitId) is not { } habit) return new(t.Get("common.not-found"));
        if (TodayCard.CountOn(habit, today) != from || to < 0 || to > habit.TimesPerDay) return new(Undo: habitId);
        var result = to == 0
            ? await Habits.ClearDayAsync(userId, habitId, today)
            : await Habits.SetCountAsync(userId, habitId, today, to, Context.Guild?.Id);
        return result == DayEditResult.ConsentRequired ? null : new TodayNews(Undo: habitId);
    });

    [ComponentInteraction(TodayIds.MadeItPattern)]
    public Task OnMadeItAsync(string habitIdStr, string day, string on, int page) => ChangeAsync(day, page, async (t, userId, today) =>
    {
        if (!Guid.TryParse(habitIdStr, out var habitId)) return new(t.Get("common.not-found"));
        var result = TodayIds.IsOn(on)
            ? await Habits.MarkMadeItAsync(userId, habitId, today)
            : await Habits.RemoveMadeItAsync(userId, habitId, today);
        return result switch
        {
            MadeItResult.ConsentRequired => null,
            MadeItResult.Saved => new(t.Get(TodayIds.IsOn(on) ? "habit.letgo.made-it.ack" : "habit.letgo.made-it.undone")),
            MadeItResult.HabitNotFound => new(t.Get("common.not-found")),
            _ => new(t.Get("habit.letgo.made-it.not-free")),
        };
    });

    [ComponentInteraction(TodayIds.SlipPattern)]
    public Task OnSlipAsync(string day, int page, string[] habitIds) => ChangeAsync(day, page, async (t, userId, today) =>
    {
        if (!Guid.TryParse(habitIds[0], out var habitId)) return new(t.Get("common.not-found"));
        var result = await Habits.AddSlipAsync(userId, habitId, today);
        if (result == SlipResult.ConsentRequired) return null;
        if (result != SlipResult.Saved || await Habits.GetHabitAsync(userId, habitId) is not { } habit) return new(t.Get("common.not-found"));
        return new(HabitText.SlipNotedText(t, LetGoRules.StatsOn(habit, today, await Settings.GetTimeZoneAsync(userId)).LongestStretch));
    });

    [ComponentInteraction(TodayIds.LowDayPattern)]
    public Task OnLowDayAsync(string day, string on, int page) => ChangeAsync(day, page, async (t, userId, today) =>
    {
        if (!TodayIds.IsOn(on))
        {
            await Habits.ClearLowDayAsync(userId, today);
            return new(t.Get("today.low.cleared"));
        }
        return await Habits.SetLowDayAsync(userId, today) == DayEditResult.ConsentRequired ? null : new(t.Get("today.low.marked"));
    });

    /// <summary>
    /// Runs <paramref name="change"/> and shows page <paramref name="page"/> of the card as it is afterwards. A card from an earlier
    /// <paramref name="day"/> changes nothing and turns into today's. A change that gives null needs the health-data consent, which is asked for.
    /// </summary>
    private async Task ChangeAsync(string day, int page, Func<Texts, Guid, DateOnly, Task<TodayNews?>> change)
    {
        var (t, userId) = await UserAsync();
        var today = await Settings.GetLocalTodayAsync(userId);
        TodayNews? news;
        if (!TodayIds.IsDay(day, today)) (page, news) = (0, new TodayNews(t.Get("today.new-day")));
        else news = await change(t, userId, today);

        if (news is null) await AskConsentAsync();
        else await UpdateAsync((await LoadAsync(t, userId)).Build(page, news));
    }

    /// <summary>
    /// The habit <paramref name="typed"/> means: the id a suggestion carries, else the only one with that name, else the only one with it in its name.
    /// </summary>
    internal static Habit? Find(IReadOnlyList<Habit> habits, string typed)
    {
        typed = typed.Trim();
        if (Guid.TryParse(typed, out var id)) return habits.FirstOrDefault(h => h.Id == id);
        var matches = habits.Where(h => Matches(h, typed)).ToList();
        var named = matches.Where(h => h.Name.Equals(typed, StringComparison.OrdinalIgnoreCase)).ToList();
        return named.Count == 1 ? named[0] : matches.Count == 1 ? matches[0] : null;
    }

    private static bool Matches(Habit habit, string typed) => CultureInfo.InvariantCulture.CompareInfo
        .IndexOf(habit.Name, typed, CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace) >= 0;

    private Task<TodayCard> LoadAsync(Texts t, Guid userId) => TodayCard.LoadAsync(t, Services, userId, WebOrigin);

    /// <summary>Suggests the habits still open today whose name holds what was typed, in the card's order.</summary>
    public class OpenHabits : AutocompleteHandler
    {
        public override async Task<AutocompletionResult> GenerateSuggestionsAsync(IInteractionContext context, IAutocompleteInteraction autocompleteInteraction,
            IParameterInfo parameter, IServiceProvider services)
        {
            var userId = await services.GetRequiredService<HabitService>().FindDiscordUserAsync(context.User.Id);
            var card = await TodayCard.LoadAsync(BotTexts.English, services, userId, webOrigin: null);
            return AutocompletionResult.FromSuccess(Suggest(card, autocompleteInteraction.Data.Current.Value?.ToString() ?? ""));
        }

        internal static List<AutocompleteResult> Suggest(TodayCard card, string typed)
            => [.. card.Rows.Where(h => !card.IsDone(h) && Matches(h, typed.Trim()))
                .Take(SlashCommandOptionBuilder.MaxChoiceCount)
                .Select(h => new AutocompleteResult(h.Name, h.Id.ToString()))];
    }
}
