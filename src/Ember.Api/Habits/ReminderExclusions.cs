using Ember.Core.Services;

namespace Ember.Api.Habits;

/// <summary>The <c>reminderExclusions</c> field of a habit or routine write, shared by the habit and routine endpoints.</summary>
internal static class ReminderExclusions
{
    /// <summary>
    /// The distinct <paramref name="values"/>, or null when <paramref name="values"/> is null or invalid: each must be the id of one of
    /// the user's current reminder destinations.
    /// </summary>
    internal static async Task<List<string>?> ParseAsync(string?[]? values, ReminderService reminders, Guid userId,
        Dictionary<string, string[]> errors)
    {
        if (values is null) return null;
        var ids = await reminders.GetUserWithDestinationsAsync(userId) is { } user ? ReminderDestinations.Ids(user) : [];
        if (values.All(v => v is not null && ids.Contains(v))) return values.Select(v => v!).Distinct().ToList();
        errors["reminderExclusions"] = ["Each must be the id of one of your reminder destinations."];
        return null;
    }
}
