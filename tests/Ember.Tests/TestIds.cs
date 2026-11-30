using Ember.Core.Rules;

namespace Ember.Tests;

/// <summary>Fixed ids for seeded habits, routines and moods: the derived id of a small number, so a test can name a record by it.</summary>
internal static class TestIds
{
    public static Guid Habit(int n) => Ids.LegacyId(IdKind.Habit, n);

    public static Guid Routine(int n) => Ids.LegacyId(IdKind.Routine, n);

    public static Guid Mood(int n) => Ids.LegacyId(IdKind.Mood, n);
}
