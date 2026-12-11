namespace Ember.Core.Rules;

/// <summary>The journal limits that the API checks and the database columns hold, in characters.</summary>
public static class JournalLimits
{
    /// <summary>Longest plaintext day note (<see cref="Models.DayNote.Text"/>).</summary>
    public const int TextLength = 2000;

    /// <summary>Longest plaintext mood label (<see cref="Models.Mood.Label"/>).</summary>
    public const int LabelLength = 24;

    /// <summary>Longest mood emoji (<see cref="Models.Mood.Emoji"/>).</summary>
    public const int EmojiLength = 32;

    /// <summary>Longest encrypted day note or mood, base64.</summary>
    public const int CipherTextLength = 16384;

    /// <summary>Longest plaintext habit note (<see cref="Models.HabitNote.Text"/>).</summary>
    public const int HabitNoteLength = 280;

    /// <summary>Longest encrypted habit note, base64.</summary>
    public const int HabitNoteCipherTextLength = 4096;

    /// <summary>Longest encrypted pill slot text of a habit (<see cref="Models.Habit.PillSlotsCipherText"/>), base64.</summary>
    public const int PillSlotsCipherTextLength = 8192;
}
