using Ember.Core.Models;

namespace Ember.Core.Rules;

/// <summary>
/// What a new habit is made of, in Core types, as a create or an import gives it (<see cref="HabitValidation.ValidateNew"/> parses one
/// from the wire, <see cref="HabitValidation.Check"/> says whether it may be stored). <see cref="ToHabit"/> applies the defaults.
/// </summary>
/// <param name="ReminderTimes">When given, replaces <paramref name="ReminderTime"/>.</param>
/// <param name="PillSlots">The pill box slots, stored as <see cref="PillSlotWrite"/> says; only for the pills picture.</param>
/// <param name="Id">The id the creator chose; null gets a new <see cref="Ids.New">UUIDv7</see>.</param>
public sealed record HabitDefinition(
    string Name, HabitKind Kind = HabitKind.Build, FrequencyType Frequency = FrequencyType.Daily, int? WeeklyTarget = null,
    ScheduleDays? Days = null, int TimesPerDay = 1, TimeOnly? ReminderTime = null, IReadOnlyCollection<TimeOnly>? ReminderTimes = null,
    int? TimerMinutes = null, HabitPicture? Picture = null, int? PortionAmount = null, PortionUnit? PortionUnit = null,
    IReadOnlyCollection<PillSlot?>? PillSlots = null, Guid? Id = null)
{
    /// <summary>The picture and portion stored: <see cref="PictureRules.Apply"/> on a new habit, so a picture without a portion gets its default.</summary>
    public HabitPictureState PictureState => PictureRules.Apply(default, Picture, PortionAmount, PortionUnit);

    /// <summary>
    /// The pill slots and reminder times stored and the first slot rule they break: <see cref="PictureRules.ApplyPillSlots"/> on a new
    /// habit. Slots that carry a time give the reminder times (sent ones must match); slots without times get the reminder times from
    /// the top, as old files and clients from before slot times send them.
    /// </summary>
    public PillSlotWrite PillSlotWrite => PictureRules.ApplyPillSlots([], [], PictureState.Picture,
        Frequency == FrequencyType.Weekly ? 1 : TimesPerDay,
        new(PillSlots, PillSlots?.Any(s => s?.Time is not null) == true, ReminderTimes ?? (ReminderTime is { } time ? [time] : null), false));

    /// <summary>
    /// A new, unsaved habit of this definition, with <see cref="Id"/> or a new one. <see cref="Days"/> is kept for <see cref="FrequencyType.Weekdays"/> habits only and
    /// <see cref="WeeklyTarget"/> (default <see cref="HabitRules.DefaultWeeklyTarget"/>) for weekly ones, which always get
    /// <see cref="TimesPerDay"/> 1; the pill slots and <see cref="ReminderTimes"/> are kept as <see cref="PillSlotWrite"/> says.
    /// Owner, reminder destinations, timestamps and the routine are the caller's.
    /// </summary>
    public Habit ToHabit()
    {
        var weekly = Frequency == FrequencyType.Weekly;
        var (picture, portionAmount, portionUnit) = PictureState;
        var (pillSlots, reminderTimes, _) = PillSlotWrite;
        return new Habit
        {
            Id = Id ?? Ids.New(),
            Name = Name,
            Kind = Kind,
            ReminderTimes = reminderTimes,
            FrequencyType = Frequency,
            WeeklyTarget = weekly ? WeeklyTarget ?? HabitRules.DefaultWeeklyTarget : null,
            Days = Frequency == FrequencyType.Weekdays ? Days : null,
            TimesPerDay = weekly ? 1 : TimesPerDay,
            TimerMinutes = TimerMinutes,
            Picture = picture,
            PortionAmount = portionAmount,
            PortionUnit = portionUnit,
            PillSlots = pillSlots,
        };
    }
}
