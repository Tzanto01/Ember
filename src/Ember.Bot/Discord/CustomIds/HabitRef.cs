using Ember.Core.Rules;

namespace Ember.Bot.Discord.CustomIds;

/// <summary>
/// Reads the habit id in a custom id or a select option value. Messages sent before UUID ids still carry the old int, which
/// becomes its derived <see cref="Ids.LegacyId"/>. The id says nothing about ownership: handlers still look it up among the
/// clicking user's habits.
/// </summary>
internal static class HabitRef
{
    /// <summary>A UUID, or the canonical digits of an id from before UUID ids. False for anything else.</summary>
    public static bool TryParse(string? text, out Guid habitId) => Ids.TryParse(IdKind.Habit, text, out habitId);
}
