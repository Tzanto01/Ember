using System.Collections.Frozen;
using Discord;
using Ember.Core.Rules;
using Microsoft.Extensions.Logging;

namespace Ember.Bot.Discord.Art;

/// <summary>One day of a habit as Ember draws it.</summary>
internal enum DayMark
{
    /// <summary>Done.</summary>
    Done,

    /// <summary>Some of the day's check-ins, not all.</summary>
    Partly,

    /// <summary>No check-in: an empty ring, never a mark for something missed.</summary>
    Open,

    /// <summary>A low day.</summary>
    Low,

    /// <summary>A day the habit isn't scheduled on.</summary>
    Rest,

    /// <summary>Paused.</summary>
    Paused,

    /// <summary>A day without, of a let-go habit.</summary>
    Without,
}

/// <summary>
/// Ember's day marks as emoji owned by the bot's application, which work in every server and DM. <see cref="SyncAsync"/> uploads the
/// missing ones after the bot connects; until then, and where an upload fails, <see cref="Text"/> gives a plain emoji.
/// </summary>
public sealed class DayMarks(ILogger<DayMarks> logger)
{
    /// <summary>Each mark's emoji name, also its picture's file name, and its plain fallback. A redrawn mark needs a new name to reach Discord.</summary>
    private static readonly FrozenDictionary<DayMark, (string Name, string Fallback)> Known = new Dictionary<DayMark, (string, string)>
    {
        [DayMark.Done] = ("ember_done", "🟠"),
        [DayMark.Partly] = ("ember_partly", "🔸"),
        [DayMark.Open] = ("ember_open", "⚪"),
        [DayMark.Low] = ("ember_low", "🌙"),
        [DayMark.Rest] = ("ember_rest", "▫️"),
        [DayMark.Paused] = ("ember_paused", "⏸️"),
        [DayMark.Without] = ("ember_without", "🌿"),
    }.ToFrozenDictionary();

    private volatile FrozenDictionary<DayMark, string> _uploaded = FrozenDictionary<DayMark, string>.Empty;

    /// <summary>The mark of a build habit's day. A check-in shows whatever else the day is.</summary>
    internal static DayMark Of(HabitDay day) => day switch
    {
        { Completed: true } => DayMark.Done,
        { Count: > 0 } => DayMark.Partly,
        { State: DayState.LowDay } => DayMark.Low,
        { State: DayState.Paused } => DayMark.Paused,
        { State: DayState.Offday or DayState.BeforeStart } => DayMark.Rest,
        _ => DayMark.Open,
    };

    /// <summary>The mark as message text.</summary>
    internal string Text(DayMark mark) => _uploaded.GetValueOrDefault(mark) ?? Known[mark].Fallback;

    /// <summary>The mark on a button.</summary>
    internal IEmote Emote(DayMark mark) => _uploaded.TryGetValue(mark, out var uploaded) ? global::Discord.Emote.Parse(uploaded) : new Emoji(Known[mark].Fallback);

    /// <summary>The marks of consecutive days in one line, oldest first.</summary>
    internal string Row(IEnumerable<DayMark> days) => string.Concat(days.Select(Text));

    /// <summary>
    /// Takes over the marks the application already owns (<paramref name="listAsync"/>) and uploads the others with
    /// <paramref name="createAsync"/>. A failed upload is logged and leaves that mark on its fallback until the next start.
    /// </summary>
    internal async Task SyncAsync(Func<Task<IReadOnlyCollection<Emote>>> listAsync, Func<string, Image, Task<Emote>> createAsync)
    {
        var owned = (await listAsync()).ToLookup(e => e.Name);
        var marks = new Dictionary<DayMark, string>();
        foreach (var (mark, (name, _)) in Known)
        {
            try
            {
                if (owned[name].FirstOrDefault() is not { } emote)
                {
                    using var picture = new Image(BotArt.Open(name + ".png"));
                    emote = await createAsync(name, picture);
                }
                marks[mark] = emote.ToString();
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not upload the day mark {Name}; using its plain emoji.", name);
            }
        }
        _uploaded = marks.ToFrozenDictionary();
    }
}
