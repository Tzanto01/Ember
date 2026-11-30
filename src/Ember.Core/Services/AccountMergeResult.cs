namespace Ember.Core.Services;

/// <summary>Outcome of <see cref="AccountService.MergeBotOnlyAccountAsync"/>.</summary>
public enum AccountMergeResult
{
    /// <summary>The bot-only account was merged into the target and deleted.</summary>
    Merged,

    /// <summary>
    /// Nothing changed: the source is no longer a bot-only account owning the Discord login, or the target is missing
    /// or already has a Discord login.
    /// </summary>
    Conflict,

    /// <summary>Nothing changed: both accounts have a private-journal key.</summary>
    JournalConflict,

    /// <summary>Nothing changed: the target hasn't agreed to the current health-data consent, which the moved health data needs.</summary>
    ConsentRequired,

    /// <summary>Nothing changed: the bot-only account's data breaks a rule its data document is checked against.</summary>
    Invalid,
}

/// <summary>
/// What <see cref="AccountService.MergeBotOnlyAccountAsync"/> did. <c>KeptNoteDates</c> are the days, in order, on which the target's
/// note stayed and the source's was dropped, because one of them is encrypted or the joined text would be too long.
/// </summary>
public sealed record AccountMerge(AccountMergeResult Result, IReadOnlyList<DateOnly> KeptNoteDates)
{
    internal static AccountMerge Of(AccountMergeResult result) => new(result, []);
}

/// <summary>
/// What a merge of a bot-only account would move. <c>FiresideDropped</c> counts the source's Fireside friends that would not come
/// along (already friends with the target, or over the cap); a link between the two accounts doesn't count. <c>KeptNoteDates</c> are the
/// days, in order, on which both accounts have a journal entry the merge would not join: the target's stays (null when not looked up).
/// </summary>
public sealed record MergePreview(int Habits, int Logs, int DayMarks, IReadOnlyList<string> HabitNames, int FiresideDropped = 0,
    IReadOnlyList<DateOnly>? KeptNoteDates = null);
