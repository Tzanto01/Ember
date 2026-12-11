using Ember.Core.Models;
using Ember.Core.Services;

namespace Ember.Core.Rules;

/// <summary>The first failing picture rule: <c>Field</c> is <c>picture</c>, <c>portionAmount</c>, <c>portionUnit</c> or <c>pillSlots</c> (the API field names).</summary>
public sealed record PictureError(string Field, string Message);

/// <summary>A habit's picture and portion as stored (<see cref="Habit.Picture"/>, <see cref="Habit.PortionAmount"/>, <see cref="Habit.PortionUnit"/>).</summary>
public readonly record struct HabitPictureState(HabitPicture? Picture, int? PortionAmount, PortionUnit? PortionUnit)
{
    /// <summary>The picture state of <paramref name="habit"/>.</summary>
    public static HabitPictureState Of(Habit habit) => new(habit.Picture, habit.PortionAmount, habit.PortionUnit);
}

/// <summary>
/// Habit picture rules (habit-visuals-v1.md): which units each picture's portion allows, their ranges, the default portions, the wire
/// names and the checks every write path runs, so no path stores an invalid combination.
/// </summary>
public static class PictureRules
{
    /// <summary>Message for a picture name that isn't one of the five.</summary>
    public const string PictureMessage = "Must be one of bottle, pills, kindling, shelf, trail.";

    /// <summary>Message for a portion unit name that isn't one of the four.</summary>
    public const string UnitMessage = "Must be one of ml, min, pages, m.";

    /// <summary>Message for a picture or portion on a let-go habit.</summary>
    public const string LetGoMessage = "Never set for let-go habits.";

    /// <summary>The export file's name of <paramref name="picture"/>; the API spells it as <see cref="WireFormat"/> does.</summary>
    public static string Name(HabitPicture picture) => picture.ToString().ToLowerInvariant();

    /// <summary>The export file's name of <paramref name="unit"/>; the API spells it as <see cref="WireFormat"/> does.</summary>
    public static string Name(PortionUnit unit) => unit switch
    {
        PortionUnit.Milliliters => "ml",
        PortionUnit.Minutes => "min",
        PortionUnit.Pages => "pages",
        PortionUnit.Meters => "m",
        _ => throw new ArgumentOutOfRangeException(nameof(unit), unit, null),
    };

    /// <summary>The units a portion of <paramref name="picture"/> may use; empty for pills and kindling, which take no portion.</summary>
    public static IReadOnlyList<PortionUnit> AllowedUnits(HabitPicture picture) => picture switch
    {
        HabitPicture.Bottle => [PortionUnit.Milliliters],
        HabitPicture.Shelf => [PortionUnit.Minutes, PortionUnit.Pages],
        HabitPicture.Trail => [PortionUnit.Minutes, PortionUnit.Meters],
        _ => [],
    };

    /// <summary>The inclusive range of a portion amount in <paramref name="unit"/>.</summary>
    public static (int Min, int Max) Range(PortionUnit unit) => unit switch
    {
        PortionUnit.Milliliters => (50, 2000),
        PortionUnit.Minutes => (1, 240),
        PortionUnit.Pages => (1, 500),
        PortionUnit.Meters => (100, 50000),
        _ => throw new ArgumentOutOfRangeException(nameof(unit), unit, null),
    };

    /// <summary>The portion <paramref name="picture"/> gets when it is set without one; null for pills and kindling.</summary>
    public static (int Amount, PortionUnit Unit)? DefaultPortion(HabitPicture picture) => picture switch
    {
        HabitPicture.Bottle => (250, PortionUnit.Milliliters),
        HabitPicture.Shelf => (15, PortionUnit.Minutes),
        HabitPicture.Trail => (10, PortionUnit.Minutes),
        _ => null,
    };

    /// <summary>
    /// The picture state a write leads to from <paramref name="current"/> (all null for a new habit). <paramref name="clear"/> removes
    /// the picture and portion. A sent portion (either field) replaces the portion as sent. Without one, a sent picture equal to the
    /// current one keeps the current portion and a different one gets its <see cref="DefaultPortion"/>. Nothing sent keeps
    /// <paramref name="current"/>. The result still needs <see cref="Validate"/>.
    /// </summary>
    public static HabitPictureState Apply(HabitPictureState current, HabitPicture? picture, int? portionAmount, PortionUnit? portionUnit,
        bool clear = false)
    {
        if (clear) return default;
        var target = picture ?? current.Picture;
        if (portionAmount is not null || portionUnit is not null) return new(target, portionAmount, portionUnit);
        if (picture is null || picture == current.Picture) return current;
        return DefaultPortion(picture.Value) is { } portion ? new(picture, portion.Amount, portion.Unit) : new(picture, null, null);
    }

    /// <summary>
    /// The first rule <paramref name="state"/> breaks for a habit of <paramref name="kind"/>, or null when it may be stored. In order:
    /// let-go (on <c>picture</c> when one is set, else on <c>portionAmount</c>); a portion for pills or kindling; only one of amount and
    /// unit; a portion without a picture; a unit the picture doesn't allow; an amount outside the unit's <see cref="Range"/>.
    /// </summary>
    public static PictureError? Validate(HabitKind kind, HabitPictureState state)
    {
        var (picture, amount, unit) = state;
        var anyPortion = amount is not null || unit is not null;
        if (kind == HabitKind.LetGo)
        {
            if (picture is not null) return new("picture", LetGoMessage);
            return anyPortion ? new("portionAmount", LetGoMessage) : null;
        }
        if (picture is HabitPicture.Pills or HabitPicture.Kindling && anyPortion)
            return new("portionAmount", "Pills and kindling have no portion.");
        if ((amount is null) != (unit is null)) return new("portionAmount", "Send portionAmount and portionUnit together.");
        if (amount is not { } value || unit is not { } portionUnit) return null;
        if (picture is not { } p) return new("portionAmount", "Choose a picture first.");
        if (!AllowedUnits(p).Contains(portionUnit))
            return new("portionUnit", $"Must be {string.Join(" or ", AllowedUnits(p).Select(WireFormat.Name))} for {WireFormat.Name(p)}.");
        var (min, max) = Range(portionUnit);
        return value < min || value > max ? new("portionAmount", $"Must be between {min} and {max}.") : null;
    }

    /// <summary>
    /// Pill box slots as stored: name and note trimmed (a null entry counts as empty), times kept, and trailing slots with an empty name,
    /// an empty note and no time dropped, so all-empty is the empty list.
    /// </summary>
    public static List<PillSlot> NormalizePillSlots(IEnumerable<PillSlot?> slots)
    {
        var normalized = slots.Select(s => new PillSlot(s?.Name.Trim() ?? "", s?.Note.Trim() ?? "", s?.Time)).ToList();
        while (normalized.Count > 0 && normalized[^1] is { Name: "", Note: "", Time: null }) normalized.RemoveAt(normalized.Count - 1);
        return normalized;
    }

    /// <summary>
    /// The first rule normalized slots (<see cref="NormalizePillSlots"/>) break for a habit whose picture after the write is
    /// <paramref name="picture"/> and whose check-ins per day are <paramref name="timesPerDay"/>, or null when they may be stored. In
    /// order: slots for a habit without the pills picture; more than <see cref="Limits.TimesPerDay"/> slots; a name longer than
    /// <see cref="Limits.PillSlotNameLength"/>; a note longer than <see cref="Limits.PillSlotNoteLength"/>; a time on a slot at or past
    /// <paramref name="timesPerDay"/>; a time not later than every time above it (gaps are fine). The empty list is always valid.
    /// </summary>
    public static PictureError? ValidatePillSlots(HabitPicture? picture, IReadOnlyList<PillSlot> slots, int timesPerDay = Limits.TimesPerDay)
    {
        if (slots.Count == 0) return null;
        if (picture != HabitPicture.Pills) return new("pillSlots", "Only for the pills picture.");
        if (slots.Count > Limits.TimesPerDay) return new("pillSlots", $"At most {Limits.TimesPerDay} slots.");
        if (slots.Any(s => s.Name.Length > Limits.PillSlotNameLength))
            return new("pillSlots", $"Each name is at most {Limits.PillSlotNameLength} characters.");
        if (slots.Any(s => s.Note.Length > Limits.PillSlotNoteLength))
            return new("pillSlots", $"Each note is at most {Limits.PillSlotNoteLength} characters.");
        if (slots.Skip(timesPerDay).Any(s => s.Time is not null))
            return new("pillSlots", $"Only the first {timesPerDay} slots can have a time, one per check-in.");
        return Increasing(slots) ? null : new("pillSlots", "Each time must be later than the slot times above it.");
    }

    /// <summary>The reminder times the pill <paramref name="slots"/> give a habit with <paramref name="timesPerDay"/> check-ins a day: the times of its first slots, in order.</summary>
    public static List<TimeOnly> DeriveReminderTimes(IEnumerable<PillSlot> slots, int timesPerDay)
        => HabitRules.NormalizeReminderTimes(slots.Take(timesPerDay).Where(s => s.Time is not null).Select(s => s.Time!.Value), timesPerDay);

    /// <summary>
    /// The pill <paramref name="slots"/> with <paramref name="times"/> (kept as <see cref="HabitRules.NormalizeReminderTimes"/> does) as
    /// their times, for a habit with <paramref name="timesPerDay"/> check-ins a day, normalized. When as many times are given as the
    /// first <paramref name="timesPerDay"/> slots hold, they replace those times in order, so a slot keeps its place. Otherwise a slot
    /// whose time is still given keeps it and the other times fill the free slots from the top, or, when that would break the order,
    /// all times fill the slots from the top. Times on slots at or past <paramref name="timesPerDay"/> are cleared. The slots' derived
    /// times (<see cref="DeriveReminderTimes"/>) are then the given ones.
    /// </summary>
    public static List<PillSlot> AssignTimes(IReadOnlyList<PillSlot> slots, IEnumerable<TimeOnly> times, int timesPerDay)
    {
        timesPerDay = Math.Clamp(timesPerDay, 0, Limits.TimesPerDay);
        var target = HabitRules.NormalizeReminderTimes(times, timesPerDay);
        var padded = slots.Concat(Enumerable.Repeat(new PillSlot("", ""), Math.Max(0, timesPerDay - slots.Count)))
            .Select((s, i) => i < timesPerDay ? s : s with { Time = null })
            .ToList();
        var timed = Enumerable.Range(0, timesPerDay).Where(i => padded[i].Time is not null).ToList();
        if (timed.Count == target.Count)
        {
            for (var k = 0; k < timed.Count; k++) padded[timed[k]] = padded[timed[k]] with { Time = target[k] };
            return NormalizePillSlots(padded);
        }

        var kept = padded.Select(s => s.Time is { } time && target.Contains(time) ? s : s with { Time = null }).ToList();
        var assigned = FillFromTop(kept, target.Except(kept.Select(s => s.Time).OfType<TimeOnly>()), timesPerDay);
        return NormalizePillSlots(Increasing(assigned)
            ? assigned
            : FillFromTop(padded.Select(s => s with { Time = null }).ToList(), target, timesPerDay));
    }

    /// <summary>
    /// The pill slots of <paramref name="habit"/> with their times as its <see cref="Habit.ReminderTimes"/> say
    /// (<see cref="AssignTimes"/>): the stored slots when they agree, which every write in this version keeps, else the stored reminder
    /// times placed on the slots. Rows from before slot times and rows an older version edited are read this way. Empty unless the
    /// picture is pills.
    /// </summary>
    public static List<PillSlot> PillSlotsOf(Habit habit)
        => habit.Picture == HabitPicture.Pills ? AssignTimes(habit.PillSlots, habit.ReminderTimes, habit.TimesPerDay) : [];

    /// <summary>
    /// Whether writing <paramref name="sent"/> stores slot text the habit doesn't hold yet. Slot names and notes are free
    /// text (often medication), so such a write needs health-data consent; clearing slots, resending the same
    /// slots or changing only their times doesn't.
    /// </summary>
    public static bool WritesPillSlotText(IReadOnlyList<PillSlot> current, HabitPicture? picture, IEnumerable<PillSlot?>? sent)
    {
        if (sent is null || picture != HabitPicture.Pills) return false;
        return NormalizePillSlots(sent)
            .Where((slot, i) => (slot.Name.Length > 0 || slot.Note.Length > 0)
                && (i >= current.Count || current[i].Name != slot.Name || current[i].Note != slot.Note))
            .Any();
    }

    /// <summary>Whether some of <paramref name="slots"/> holds a name or a note.</summary>
    public static bool HoldsText(IEnumerable<PillSlot?> slots) => slots.Any(s => s is { Name.Length: > 0 } or { Note.Length: > 0 });

    /// <summary>Whether sealing <paramref name="sent"/> stores slot text the habit doesn't hold yet, which needs the health-data consent like new plaintext text.</summary>
    public static bool WritesPillSlotCipher(Habit habit, JournalCipher? sent)
        => sent is not null
            && (habit.PillSlotsCipherVersion != sent.Version || habit.PillSlotsCipherIv != sent.Iv || habit.PillSlotsCipherText != sent.Text);

    /// <summary>
    /// <paramref name="slots"/> with the names and notes of <paramref name="kept"/> where they are empty, normalized: a write that
    /// sends no slot text can't blank the text a habit still holds in plaintext (<see cref="Habit.PillSlotsCipherVersion"/>).
    /// </summary>
    public static List<PillSlot> KeepSlotText(IReadOnlyList<PillSlot> slots, IReadOnlyList<PillSlot> kept)
        => NormalizePillSlots(Enumerable.Range(0, Math.Max(slots.Count, kept.Count)).Select(i =>
        {
            var slot = i < slots.Count ? slots[i] : new PillSlot("", "");
            if (i >= kept.Count) return slot;
            return slot with { Name = slot.Name.Length > 0 ? slot.Name : kept[i].Name, Note = slot.Note.Length > 0 ? slot.Note : kept[i].Note };
        }));

    /// <summary>
    /// The pill slots and reminder times a write leads to for a habit whose slots and reminder times are <paramref name="slots"/> and
    /// <paramref name="reminderTimes"/>, whose picture after the write is <paramref name="picture"/> and whose check-ins per day after
    /// the write are <paramref name="timesPerDay"/>, with the first rule the result breaks.
    /// </summary>
    /// <remarks>
    /// Without the pills picture there are no slots (sent slots must be empty) and the reminder times are edited directly, as for any
    /// habit. With it, the slot times are the reminder schedule. The write starts from the current slots with the current reminder
    /// times placed on them (<see cref="AssignTimes"/>), which also clears the times of slots past a lowered count and gives a habit
    /// that just became pills its times from the top. Then, when some sent slot carries a time (<see cref="PillSlotChange.TimesSent"/>),
    /// the sent slots are the whole new state; sent reminder times must equal what the slots give, and clearing the reminder allows no
    /// slot time. Otherwise (a client from before slot times, the bot, or no slots sent) sent names and notes replace the current ones
    /// by index, each slot keeps its time, also past the end of the sent list, and then sent reminder times are placed with
    /// <see cref="AssignTimes"/> or clearing the reminder removes every slot time. The reminder times are always the ones the result's
    /// slots give (<see cref="DeriveReminderTimes"/>).
    /// </remarks>
    public static PillSlotWrite ApplyPillSlots(IReadOnlyList<PillSlot> slots, IReadOnlyList<TimeOnly> reminderTimes, HabitPicture? picture,
        int timesPerDay, PillSlotChange change)
    {
        var sent = change.Slots is null ? null : NormalizePillSlots(change.Slots);
        var times = change.ReminderTimes is null ? null : HabitRules.NormalizeReminderTimes(change.ReminderTimes, timesPerDay);
        if (picture != HabitPicture.Pills)
            return new([], change.ClearReminder ? [] : times ?? HabitRules.NormalizeReminderTimes(reminderTimes, timesPerDay),
                sent is null ? null : ValidatePillSlots(picture, sent, timesPerDay));

        var current = AssignTimes(slots, reminderTimes, timesPerDay);
        List<PillSlot> result;
        PictureError? error = null;
        if (change.TimesSent && sent is not null)
        {
            result = sent;
            var derived = DeriveReminderTimes(result, timesPerDay);
            if (change.ClearReminder && derived.Count > 0) error = new("pillSlots", "Can't hold times with clearReminder.");
            else if (times is not null && !times.SequenceEqual(derived)) error = new("reminderTimes", "Must be the pill slots' times.");
        }
        else
        {
            var merged = sent is null
                ? current
                : Enumerable.Range(0, Math.Max(sent.Count, current.Count))
                    .Select(i => new PillSlot(i < sent.Count ? sent[i].Name : "", i < sent.Count ? sent[i].Note : "",
                        i < current.Count ? current[i].Time : null))
                    .ToList();
            result = NormalizePillSlots(change.ClearReminder ? merged.Select(s => s with { Time = null })
                : times is not null ? AssignTimes(merged, times, timesPerDay)
                : merged);
        }

        return new(result, DeriveReminderTimes(result, timesPerDay), error ?? ValidatePillSlots(picture, result, timesPerDay));
    }

    private static bool Increasing(IEnumerable<PillSlot> slots)
    {
        TimeOnly? last = null;
        foreach (var time in slots.Select(s => s.Time).OfType<TimeOnly>())
        {
            if (last >= time) return false;
            last = time;
        }
        return true;
    }

    private static List<PillSlot> FillFromTop(List<PillSlot> slots, IEnumerable<TimeOnly> times, int timesPerDay)
    {
        using var next = times.GetEnumerator();
        var more = next.MoveNext();
        for (var i = 0; i < timesPerDay && more; i++)
        {
            if (slots[i].Time is not null) continue;
            slots[i] = slots[i] with { Time = next.Current };
            more = next.MoveNext();
        }
        return slots;
    }
}

/// <summary>
/// A write's pill slot fields: the sent <c>Slots</c> (null when none were sent), whether some sent slot carried a time
/// (<c>TimesSent</c>, the shape of a client that knows slot times), the sent reminder times (null when none were sent; one
/// <c>reminderTime</c> is a list of one) and whether the reminder is cleared.
/// </summary>
public sealed record PillSlotChange(IReadOnlyCollection<PillSlot?>? Slots, bool TimesSent, IReadOnlyCollection<TimeOnly>? ReminderTimes,
    bool ClearReminder);

/// <summary>
/// A write's sealed pill slot text: <c>Cipher</c> replaces the stored one, null removes it. A write without a
/// <c>PillSlotTextChange</c> keeps it.
/// </summary>
public sealed record PillSlotTextChange(JournalCipher? Cipher);

/// <summary>
/// What <see cref="PictureRules.ApplyPillSlots"/> leads to: the slots and reminder times to store, and the first rule the write breaks
/// (null when it may be stored).
/// </summary>
public sealed record PillSlotWrite(List<PillSlot> Slots, List<TimeOnly> ReminderTimes, PictureError? Error);
