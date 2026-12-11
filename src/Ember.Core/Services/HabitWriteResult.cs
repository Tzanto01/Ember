using Ember.Core.Rules;

namespace Ember.Core.Services;

/// <summary>Outcome of creating or editing a habit.</summary>
public enum HabitWriteResult
{
    /// <summary>The habit was stored.</summary>
    Saved,

    /// <summary>The habit doesn't exist or belongs to someone else. Nothing was written.</summary>
    NotFound,

    /// <summary>The user already tracks <see cref="Limits.HabitsPerUser"/> habits. Nothing was written.</summary>
    LimitReached,

    /// <summary>The user hasn't agreed to the current health-data consent. Nothing was written.</summary>
    ConsentRequired,

    /// <summary>A create whose chosen id is already one of the user's habits, which comes back as stored. Nothing was written.</summary>
    Exists,

    /// <summary>A create whose chosen id belongs to another account. Nothing was written.</summary>
    IdTaken,

    /// <summary>
    /// The pill slot text changed meanwhile (another device sealed it) or Private mode stopped being on, so the write would have stored
    /// plaintext slot text next to a key or a sealed blob without one. Nothing was written.
    /// </summary>
    SlotTextChanged,
}

/// <summary>Outcome of <see cref="HabitService.SetStartDateAsync"/>.</summary>
public enum StartDateResult
{
    /// <summary>The start day was stored.</summary>
    Saved,

    /// <summary>The habit doesn't exist or belongs to someone else. Nothing was written.</summary>
    NotFound,

    /// <summary>The habit is a let-go habit, which has no start day to set. Nothing was written.</summary>
    LetGoHabit,

    /// <summary>The day lies after the user's local today. Nothing was written.</summary>
    InFuture,

    /// <summary>The day lies before <see cref="Limits.EarliestDate"/>. Nothing was written.</summary>
    BeforeEarliestDate,

    /// <summary>An entry of the habit, or a low day or day note no other habit covers, lies before the day. Nothing was written.</summary>
    AfterFirstEntry,
}

/// <summary>Outcome of <see cref="HabitService.SealPillSlotsAsync"/>.</summary>
public enum PillSlotSealResult
{
    /// <summary>The slot text is sealed and the plaintext names and notes are gone.</summary>
    Sealed,

    /// <summary>The habit doesn't exist or belongs to someone else. Nothing was written.</summary>
    NotFound,

    /// <summary>Private mode is off or turning off. Nothing was written.</summary>
    PrivateModeOff,

    /// <summary>The habit isn't a pills habit, already holds sealed text, or its names and notes differ from what the client read. Nothing was written.</summary>
    Mismatch,
}
