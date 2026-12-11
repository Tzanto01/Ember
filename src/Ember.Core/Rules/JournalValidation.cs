using System.Buffers;
using System.Globalization;
using System.Text;
using Ember.Core.Document;
using Ember.Core.Models;
using Ember.Core.Services;

namespace Ember.Core.Rules;

/// <summary>The field checks of journal writes (day notes, habit notes, moods, the journal key), shared by the journal endpoints, the import and the data document.</summary>
public static class JournalValidation
{
    public static readonly HashSet<string> BuiltInMoods = ["low", "meh", "okay", "good", "great"];

    /// <summary>
    /// The validated blob of an encrypted write, or null for a plaintext one. Adds an error when the form isn't allowed now:
    /// encrypted needs a key, plaintext (<paramref name="plaintextWrite"/>) is refused while a key exists and isn't turning off.
    /// Errors are keyed by <paramref name="field"/> (<c>encrypted</c> for a note or mood).
    /// </summary>
    public static JournalCipher? WriteForm(EncryptedValue? encrypted, bool plaintextGiven, bool plaintextWrite,
        JournalKey? key, Dictionary<string, string[]> errors, int maxCipherTextLength = JournalLimits.CipherTextLength,
        string field = "encrypted")
    {
        if (encrypted is null)
        {
            if (plaintextWrite && key is { TurningOff: false }) errors[field] = ["The private journal is on. Send this encrypted."];
            return null;
        }

        if (plaintextGiven) errors[field] = ["Can't be combined with plaintext fields."];
        else if (key is null) errors[field] = ["The private journal is off. Send this as plaintext."];
        else
        {
            var count = errors.Count;
            if (encrypted.V != 1) errors[$"{field}.v"] = ["Must be 1."];
            ExpectBase64(encrypted.Iv, 12, $"{field}.iv", errors);
            if (encrypted.Ct is null || encrypted.Ct.Length > maxCipherTextLength || Base64Length(encrypted.Ct) is not >= 16)
                errors[$"{field}.ct"] = [$"Must be base64 of at least 16 bytes and at most {maxCipherTextLength} characters."];
            if (errors.Count == count) return new JournalCipher(1, encrypted.Iv, encrypted.Ct!);
        }
        return null;
    }

    /// <summary>
    /// The validated blob of an encrypted pill slot text (<c>pillSlotText</c>) written next to <paramref name="sent"/> slots, or null when
    /// none is sent. The text of a habit with the picture <paramref name="picture"/> is held in one form only: a blob is refused for
    /// a habit that isn't a pills habit, when sent slots carry plaintext text and when no slots are sent while <paramref name="stored"/>
    /// still holds plaintext text (that text is sealed through <c>POST /api/habits/{id}/pill-slot-text</c>). While Private mode is on,
    /// plaintext text that differs from what <paramref name="stored"/> holds is refused when <paramref name="refusePlaintext"/> (an
    /// account merge allows it, as it does for notes, so the client seals it later), under <c>pillSlots</c>, where a client from before
    /// the sealed text shows it; slots that merely repeat the stored text, or change only their times, stay writable before the
    /// habit's text is sealed.
    /// </summary>
    public static JournalCipher? PillSlotTextForm(EncryptedValue? encrypted, HabitPicture? picture, IReadOnlyList<PillSlot> stored,
        IReadOnlyCollection<PillSlot?>? sent, JournalKey? key, Dictionary<string, string[]> errors, bool refusePlaintext = true)
    {
        if (encrypted is null)
        {
            if (refusePlaintext && key is { TurningOff: false } && PictureRules.WritesPillSlotText(stored, HabitPicture.Pills, sent))
                errors["pillSlots"] = ["Update Ember to save pill box text privately."];
            return null;
        }

        if (picture != HabitPicture.Pills)
        {
            errors["pillSlotText"] = ["Only for the pills picture."];
            return null;
        }
        if (sent is null && PictureRules.HoldsText(stored))
        {
            errors["pillSlotText"] = ["The slots hold plaintext text. Seal it with POST /api/habits/{id}/pill-slot-text or send the slots."];
            return null;
        }

        var sentText = sent is not null && PictureRules.HoldsText(PictureRules.NormalizePillSlots(sent));
        return WriteForm(encrypted, sentText, false, key, errors, JournalLimits.PillSlotsCipherTextLength, "pillSlotText");
    }

    /// <summary>The id of a <c>custom:&lt;id&gt;</c> mood key in its canonical form.</summary>
    public static bool TryParseCustomMood(string mood, out Guid id)
    {
        id = Guid.Empty;
        return mood.StartsWith("custom:", StringComparison.Ordinal)
            && Guid.TryParseExact(mood.AsSpan(7), "D", out id)
            && mood == $"custom:{id}";
    }

    /// <summary>The trimmed journal text, null when empty; adds an error when it is longer than <paramref name="maxLength"/>.</summary>
    public static string? ValidText(string? text, Dictionary<string, string[]> errors, int maxLength = JournalLimits.TextLength)
    {
        var trimmed = text?.Trim() is { Length: > 0 } t ? t : null;
        if (trimmed?.Length > maxLength) errors["text"] = [$"Must be at most {maxLength} characters."];
        return trimmed;
    }

    public static string? ValidLabel(string? label, Dictionary<string, string[]> errors)
    {
        var trimmed = label?.Trim();
        if (trimmed is { Length: >= 1 and <= JournalLimits.LabelLength }) return trimmed;
        errors["label"] = [$"Must be 1 to {JournalLimits.LabelLength} characters."];
        return null;
    }

    public static string? ValidEmoji(string? emoji, Dictionary<string, string[]> errors)
    {
        if (emoji is null || IsEmoji(emoji)) return emoji;
        errors["emoji"] = ["Must be a single emoji."];
        return null;
    }

    private static bool IsEmoji(string value)
    {
        if (value.Length is 0 or > JournalLimits.EmojiLength || new StringInfo(value).LengthInTextElements != 1) return false;
        if (value[0] is (>= '0' and <= '9') or '#' or '*' && value.EndsWith('⃣')) return true;
        return Rune.DecodeFromUtf16(value, out var first, out _) == OperationStatus.Done
            && Rune.GetUnicodeCategory(first) is UnicodeCategory.OtherSymbol or UnicodeCategory.ModifierSymbol;
    }

    /// <summary>
    /// The key a request describes: the recovery wrap is required, the passphrase wrap optional (null: none), and a passphrase wrap
    /// that is sent holds all of its fields.
    /// </summary>
    public static JournalKey? ValidKey(PassphraseWrap? passphrase, RecoveryWrap? recovery, Dictionary<string, string[]> errors)
    {
        if (passphrase is not null)
        {
            ExpectBase64(passphrase.Salt, 16, "passphrase.salt", errors);
            if (passphrase.Iterations is not (>= 600_000 and <= 10_000_000))
                errors["passphrase.iterations"] = ["Must be between 600000 and 10000000."];
            ExpectBase64(passphrase.Iv, 12, "passphrase.iv", errors);
            ExpectBase64(passphrase.Wrapped, 48, "passphrase.wrapped", errors);
        }
        ExpectBase64(recovery?.Salt, 16, "recovery.salt", errors);
        ExpectBase64(recovery?.Iv, 12, "recovery.iv", errors);
        ExpectBase64(recovery?.Wrapped, 48, "recovery.wrapped", errors);
        if (errors.Count > 0) return null;

        return new JournalKey
        {
            PassphraseSalt = passphrase?.Salt,
            PassphraseIterations = passphrase?.Iterations,
            PassphraseIv = passphrase?.Iv,
            PassphraseWrapped = passphrase?.Wrapped,
            RecoverySalt = recovery!.Salt,
            RecoveryIv = recovery.Iv,
            RecoveryWrapped = recovery.Wrapped,
        };
    }

    private static void ExpectBase64(string? value, int bytes, string field, Dictionary<string, string[]> errors)
    {
        if (value?.Length != (bytes + 2) / 3 * 4 || Base64Length(value) != bytes) errors[field] = [$"Must be base64 of {bytes} bytes."];
    }

    /// <summary>The decoded length of strict (padded, no whitespace) base64, or null when it isn't.</summary>
    private static int? Base64Length(string value)
    {
        if (value.Length % 4 != 0 || value.Any(char.IsWhiteSpace)) return null;
        var bytes = new byte[value.Length / 4 * 3];
        return Convert.TryFromBase64String(value, bytes, out var written) ? written : null;
    }
}
