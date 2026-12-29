using System.Text.Json;
using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

public partial class HabitService
{
    private readonly EmberDbContext _db;
    private readonly TimeProvider _time;
    private readonly ConsentService _consent;
    private readonly UserSettingsService _settings;

    /// <param name="consent">Answers whether the user agreed to store health data.</param>
    /// <param name="settings">Gives the user's time zone and local day; must use the same database.</param>
    public HabitService(EmberDbContext db, TimeProvider time, ConsentService consent, UserSettingsService settings)
    {
        _db = db;
        _time = time;
        _consent = consent;
        _settings = settings;
    }

    /// <summary>
    /// Creates a habit for the user as <see cref="AddHabitAsync(Guid, HabitDefinition, IReadOnlyCollection{string}?, bool, bool)"/> does,
    /// from the definition's fields.
    /// </summary>
    /// <exception cref="ArgumentException">The definition fails <see cref="HabitValidation.Check"/>; nothing is written.</exception>
    public Task<(HabitWriteResult Result, Habit? Habit)> AddHabitAsync(Guid userId, string name, TimeOnly? reminderTime,
        FrequencyType frequency = FrequencyType.Daily, int? weeklyTarget = null, IReadOnlyCollection<string>? reminderExclusions = null,
        ScheduleDays? days = null, int timesPerDay = 1, IReadOnlyCollection<TimeOnly>? reminderTimes = null, HabitKind kind = HabitKind.Build,
        int? timerMinutes = null, HabitPicture? picture = null, int? portionAmount = null, PortionUnit? portionUnit = null,
        bool pictureOfferAnswered = false, IReadOnlyCollection<PillSlot?>? pillSlots = null, Guid? id = null, bool offerNote = true)
        => AddHabitAsync(userId, new HabitDefinition(name, kind, frequency, weeklyTarget, days, timesPerDay, reminderTime, reminderTimes,
            timerMinutes, picture, portionAmount, portionUnit, pillSlots, id), reminderExclusions, pictureOfferAnswered, offerNote);

    /// <summary>
    /// Creates the habit <paramref name="definition"/> makes (<see cref="HabitDefinition.ToHabit"/>) for the user. Needs the health-data
    /// consent (<see cref="HabitWriteResult.ConsentRequired"/>) and room under <see cref="Limits.HabitsPerUser"/>
    /// (<see cref="HabitWriteResult.LimitReached"/>). A chosen <see cref="HabitDefinition.Id"/> that is already the user's habit returns
    /// it unchanged (<see cref="HabitWriteResult.Exists"/>), so a retried create stores nothing twice; one another account holds is
    /// <see cref="HabitWriteResult.IdTaken"/>. A concurrent create with the same id ends the same way through the primary key. The habit
    /// comes back with <see cref="HabitWriteResult.Saved"/> and <see cref="HabitWriteResult.Exists"/> only. Sealed slot text
    /// (<paramref name="pillSlotText"/>) needs Private mode on and not turning off, checked with the key row locked
    /// (<see cref="HabitWriteResult.SlotTextChanged"/>).
    /// </summary>
    /// <exception cref="ArgumentException">The definition fails <see cref="HabitValidation.Check"/>; nothing is written.</exception>
    public async Task<(HabitWriteResult Result, Habit? Habit)> AddHabitAsync(Guid userId, HabitDefinition definition,
        IReadOnlyCollection<string>? reminderExclusions, bool pictureOfferAnswered, bool offerNote, JournalCipher? pillSlotText = null)
    {
        ThrowIfInvalid(HabitValidation.Check(definition));
        if (definition.StartedOn is not null)
        {
            var errors = new Dictionary<string, string[]>();
            HabitValidation.ValidateStartDate(definition.StartedOn, await _settings.GetLocalTodayAsync(userId), errors);
            ThrowIfInvalid(errors);
        }
        if (pillSlotText is not null)
            ThrowIfSealedTextInvalid(definition.PictureState.Picture, definition.PillSlotWrite.Slots, nameof(pillSlotText));
        if (!await _consent.HasHealthDataConsentAsync(userId))
            return (HabitWriteResult.ConsentRequired, null);
        if (definition.Id is { } chosen && await ChosenHabitIdInUseAsync(userId, chosen) is { } inUse)
            return inUse;
        if (await AtHabitLimitAsync(userId))
            return (HabitWriteResult.LimitReached, null);

        await using var transaction = pillSlotText is null ? null : await _db.Database.BeginTransactionAsync();
        if (transaction is not null && await LockPrivateModeKeyAsync(userId) != PrivateModeKeyState.On)
            return (HabitWriteResult.SlotTextChanged, null);

        var habit = definition.ToHabit();
        habit.UserId = userId;
        habit.PictureOfferAnswered = pictureOfferAnswered;
        habit.OfferNote = offerNote;
        SetPillSlotCipher(habit, pillSlotText);
        habit.ReminderExclusions = reminderExclusions?.Distinct().ToList() ?? [];
        habit.CreatedAt = _time.GetUtcNow().UtcDateTime;
        var settings = await _settings.GetAsync(userId);
        var tz = TimeZones.Find(settings.Timezone) ?? TimeZoneInfo.Utc;
        habit.StartedOn ??= TimeZones.LocalToday(settings, _time.GetUtcNow());
        if (habit.StartedOn == HabitRules.CreationDay(habit.CreatedAt, tz)) habit.StartedOn = null;
        if (habit.PeriodWeeks is not null) habit.PeriodAnchor ??= HabitRules.WeekStart(HabitRules.StartDate(habit, tz));
        habit.NextReminderUtc = HabitRules.NextReminderUtc(habit, tz, _time.GetUtcNow().UtcDateTime);
        _db.Habits.Add(habit);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException e) when (definition.Id is not null && DbErrors.IsPrimaryKeyTaken(e, "Habits"))
        {
            _db.ChangeTracker.Clear();
            if (transaction is not null) await transaction.RollbackAsync();
            return await ChosenHabitIdInUseAsync(userId, habit.Id) ?? (HabitWriteResult.IdTaken, null);
        }

        if (transaction is not null) await transaction.CommitAsync();
        return (HabitWriteResult.Saved, habit);
    }

    /// <summary>
    /// <see cref="HabitWriteResult.Exists"/> with the habit when <paramref name="id"/> is already one of the user's,
    /// <see cref="HabitWriteResult.IdTaken"/> when another account has it, null when it is free.
    /// </summary>
    private async Task<(HabitWriteResult Result, Habit? Habit)?> ChosenHabitIdInUseAsync(Guid userId, Guid id)
    {
        var owner = await _db.Habits.Where(h => h.Id == id).Select(h => (Guid?)h.UserId).FirstOrDefaultAsync();
        if (owner is null) return null;
        if (owner != userId) return (HabitWriteResult.IdTaken, null);
        return await GetHabitAsync(userId, id) is { } own ? (HabitWriteResult.Exists, own) : null;
    }

    public async Task<Habit?> GetHabitAsync(Guid userId, Guid habitId)
    {
        return await _db.Habits
            .Include(h => h.Logs)
            .Include(h => h.Slips)
            .Include(h => h.MadeItDays)
            .AsSplitQuery()
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);
    }

    /// <summary>The user's habits in creation order with their slips, made-it days and logs, all of them or only those from the local <paramref name="logsFrom"/> on.</summary>
    public async Task<List<Habit>> GetHabitsAsync(Guid userId, DateOnly logsFrom = default)
    {
        return await _db.Habits
            .Where(h => h.UserId == userId)
            .Include(h => h.Logs.Where(l => l.Date >= logsFrom))
            .Include(h => h.Slips)
            .Include(h => h.MadeItDays)
            .AsSplitQuery()
            .OrderBy(h => h.CreatedAt).ThenBy(h => h.Id)
            .ToListAsync();
    }

    /// <summary>
    /// The user's habits in creation order with their slips but no logs or made-it days: enough to list them by name and schedule,
    /// with <see cref="LetGoRules.StatsOn"/> for let-go habits.
    /// </summary>
    public Task<List<Habit>> GetHabitsWithSlipsAsync(Guid userId)
        => _db.Habits
            .Where(h => h.UserId == userId)
            .Include(h => h.Slips)
            .OrderBy(h => h.CreatedAt).ThenBy(h => h.Id)
            .ToListAsync();

    /// <summary>The user's habits in creation order with only their logs of the local <paramref name="date"/> loaded.</summary>
    public Task<List<Habit>> GetHabitsWithLogsOnAsync(Guid userId, DateOnly date)
        => _db.Habits
            .Where(h => h.UserId == userId)
            .Include(h => h.Logs.Where(l => l.Date == date))
            .OrderBy(h => h.CreatedAt).ThenBy(h => h.Id)
            .ToListAsync();

    /// <summary>
    /// The user's habits in creation order with only their logs from the local <paramref name="from"/> on, without slips or
    /// made-it days: for <see cref="WidgetDays.On"/> with <paramref name="from"/> the start of today's longest period
    /// (<see cref="HabitRules.PeriodLogsFrom"/>).
    /// </summary>
    public Task<List<Habit>> GetHabitsWithLogsFromAsync(Guid userId, DateOnly from)
        => _db.Habits
            .Where(h => h.UserId == userId)
            .Include(h => h.Logs.Where(l => l.Date >= from))
            .OrderBy(h => h.CreatedAt).ThenBy(h => h.Id)
            .ToListAsync();

    /// <summary>How many habits the user has.</summary>
    public Task<int> CountHabitsAsync(Guid userId) => _db.Habits.CountAsync(h => h.UserId == userId);

    /// <summary>Whether the user already has <see cref="Limits.HabitsPerUser"/> habits, so a new one would be <see cref="HabitWriteResult.LimitReached"/>.</summary>
    public async Task<bool> AtHabitLimitAsync(Guid userId) => await CountHabitsAsync(userId) >= Limits.HabitsPerUser;

    /// <summary>
    /// Logs the habit as done (<see cref="HabitLog.Count"/> = <see cref="Habit.TimesPerDay"/>) or explicitly not done (count 0,
    /// <see cref="HabitLog.Skipped"/>, also on a partly done day) on the user's local <paramref name="date"/>, replacing any earlier log
    /// of that day; <see cref="SkipDayAsync"/> skips and keeps the count.
    /// Any day from the habit's local start day (<see cref="HabitRules.StartDate"/>) to the user's local today can be logged,
    /// so past days can be backfilled or corrected; future days are refused. Needs the health-data consent, like every check-in write
    /// (<see cref="DayEditResult.ConsentRequired"/>); <see cref="ClearDayAsync"/> doesn't. A skip (not done) on the local today ends that
    /// day's reminders whichever channel it came from (<see cref="SkipTodayRemindersAsync"/>); any other write of today takes such a skip back.
    /// </summary>
    public Task<DayEditResult> CheckInAsync(Guid userId, Guid habitId, DateOnly date, bool completed, ulong? guildId = null)
        => WriteSlotsAsync(userId, habitId, date, guildId, (habit, _) => completed ? DaySlots.First(habit.TimesPerDay) : 0, skip: !completed);

    /// <summary>
    /// Skips the user's local <paramref name="date"/> by the same day rules as <see cref="CheckInAsync"/>: keeps the day's check-in count
    /// (0 without a log) and marks it <see cref="HabitLog.Skipped"/>, so it stays not done. A day already done stays done and isn't marked.
    /// On the local today it ends that day's reminders either way.
    /// </summary>
    public Task<DayEditResult> SkipDayAsync(Guid userId, Guid habitId, DateOnly date, ulong? guildId = null)
        => WriteSlotsAsync(userId, habitId, date, guildId, (_, current) => current, skip: true);

    /// <summary>
    /// Sets the day's check-in count to the absolute <paramref name="count"/> (0 to <see cref="Habit.TimesPerDay"/>),
    /// by the same day rules as <see cref="CheckInAsync"/>. The day is done once the count reaches the habit's target.
    /// This is never a skip, not even for a count of 0: it clears <see cref="HabitLog.Skipped"/>. More check-ins fill the lowest open slots,
    /// fewer take back the highest ticked ones (<see cref="DaySlots.Resize"/>); <see cref="SetSlotsAsync"/> names the slots.
    /// </summary>
    /// <exception cref="ArgumentOutOfRangeException"><paramref name="count"/> is outside 0 to the habit's <see cref="Habit.TimesPerDay"/>; nothing is written.</exception>
    public Task<DayEditResult> SetCountAsync(Guid userId, Guid habitId, DateOnly date, int count, ulong? guildId = null)
        => WriteSlotsAsync(userId, habitId, date, guildId, (habit, current) => count >= 0 && count <= habit.TimesPerDay
            ? DaySlots.Resize(current, count, habit.TimesPerDay)
            : throw new ArgumentOutOfRangeException(nameof(count), count, $"Must be between 0 and {habit.TimesPerDay}."));

    /// <summary>
    /// Sets the slots the day's check-ins ticked to exactly <paramref name="slots"/> (distinct, each from 0 to the habit's
    /// <see cref="Habit.TimesPerDay"/> - 1), by the same day rules as <see cref="CheckInAsync"/>; the count is how many there are. Never a skip.
    /// </summary>
    /// <exception cref="ArgumentOutOfRangeException"><paramref name="slots"/> repeat a slot or name one outside the habit's slots; nothing is written.</exception>
    public Task<DayEditResult> SetSlotsAsync(Guid userId, Guid habitId, DateOnly date, IReadOnlyCollection<int> slots, ulong? guildId = null)
        => WriteSlotsAsync(userId, habitId, date, guildId, (habit, _) => DaySlots.AreValid(slots, habit.TimesPerDay)
            ? DaySlots.Mask(slots)
            : throw new ArgumentOutOfRangeException(nameof(slots), slots, $"Must be distinct slots from 0 to {habit.TimesPerDay - 1}."));

    /// <summary>
    /// Adds one check-in to the day, in the lowest open slot, capped at the habit's <see cref="Habit.TimesPerDay"/>, by the same day rules as
    /// <see cref="CheckInAsync"/>. Clears <see cref="HabitLog.Skipped"/>.
    /// </summary>
    public Task<DayEditResult> AddCheckInAsync(Guid userId, Guid habitId, DateOnly date, ulong? guildId = null)
        => WriteSlotsAsync(userId, habitId, date, guildId, (habit, current) => DaySlots.Resize(current, DaySlots.Count(current) + 1, habit.TimesPerDay));

    private async Task<DayEditResult> WriteSlotsAsync(Guid userId, Guid habitId, DateOnly date, ulong? guildId, Func<Habit, int, int> nextMask,
        bool skip = false)
    {
        var (habit, result) = await FindEditableHabitAsync(userId, habitId, date);
        if (habit is null) return result;
        if (!await _consent.HasHealthDataConsentAsync(userId)) return DayEditResult.ConsentRequired;
        if (skip) SkipToday(habit, date);
        else UnskipToday(habit, date);

        var existing = await _db.HabitLogs
            .FirstOrDefaultAsync(l => l.HabitId == habitId && l.Date == date);

        if (existing is null)
        {
            var log = new HabitLog
            {
                HabitId = habitId,
                Date = date,
                GuildId = guildId.HasValue ? (long)guildId.Value : null
            };
            ApplySlots(log, nextMask(habit, 0), habit, skip);
            _db.HabitLogs.Add(log);
            try
            {
                await _db.SaveChangesAsync();
                return DayEditResult.Saved;
            }
            catch (DbUpdateException)
            {
                _db.Entry(log).State = EntityState.Detached;
                existing = await _db.HabitLogs
                    .FirstOrDefaultAsync(l => l.HabitId == habitId && l.Date == date);
                if (existing is null) throw;
            }
        }

        ApplySlots(existing, nextMask(habit, DaySlots.MaskOf(existing)), habit, skip);
        if (guildId.HasValue) existing.GuildId = (long)guildId.Value;
        await _db.SaveChangesAsync();
        return DayEditResult.Saved;
    }

    private static void ApplySlots(HabitLog log, int mask, Habit habit, bool skip)
    {
        var count = DaySlots.Count(mask);
        log.Completed = count >= habit.TimesPerDay || (log.Completed && count > 0 && count >= log.Count);
        log.Count = count;
        log.SlotMask = mask;
        log.Skipped = skip && !log.Completed;
    }

    /// <summary>
    /// Removes the habit's log for the user's local <paramref name="date"/>, so the day is unlogged again.
    /// Same day range as <see cref="CheckInAsync"/>; clearing a day without a log is a no-op that still returns <see cref="DayEditResult.Saved"/>.
    /// </summary>
    public async Task<DayEditResult> ClearDayAsync(Guid userId, Guid habitId, DateOnly date)
    {
        var (habit, result) = await FindEditableHabitAsync(userId, habitId, date);
        if (habit is null) return result;

        await _db.HabitLogs.Where(l => l.HabitId == habitId && l.Date == date).ExecuteDeleteAsync();
        UnskipToday(habit, date);
        await _db.SaveChangesAsync();
        return DayEditResult.Saved;
    }

    /// <summary>
    /// Ends the habit's reminders for the user's local today, as a skip does: drops its pending second reminder and moves its next
    /// reminder to the first one after today (<see cref="HabitRules.NextReminderAfterDayUtc"/>). For a skip that keeps a day already done.
    /// </summary>
    public async Task SkipTodayRemindersAsync(Guid userId, Guid habitId)
    {
        var habit = await _db.Habits
            .Include(h => h.User)
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);
        if (habit is null) return;

        SkipToday(habit, TimeZones.LocalToday(habit.User.Settings, _time.GetUtcNow()));
        await _db.SaveChangesAsync();
    }

    private void SkipToday(Habit habit, DateOnly date)
    {
        if (date != TimeZones.LocalToday(habit.User.Settings, _time.GetUtcNow())) return;
        habit.SecondReminderUtc = null;
        habit.NextReminderUtc = HabitRules.NextReminderAfterDayUtc(habit, TimeZones.Find(habit.User.Settings.Timezone) ?? TimeZoneInfo.Utc,
            habit.User.Settings.DayEndHour, date, _time.GetUtcNow().UtcDateTime);
        var entry = _db.Entry(habit);
        entry.Property(h => h.SecondReminderUtc).IsModified = true;
        entry.Property(h => h.NextReminderUtc).IsModified = true;
    }

    /// <summary>Brings back the rest of today's reminders that a skip of the local today moved past it.</summary>
    private void UnskipToday(Habit habit, DateOnly date)
    {
        if (date != TimeZones.LocalToday(habit.User.Settings, _time.GetUtcNow())) return;
        var tz = TimeZones.Find(habit.User.Settings.Timezone) ?? TimeZoneInfo.Utc;
        if (habit.NextReminderUtc is { } next && TimeZones.LocalDay(next, tz, habit.User.Settings.DayEndHour) > date)
            habit.NextReminderUtc = HabitRules.NextReminderUtc(habit, tz, _time.GetUtcNow().UtcDateTime);
    }

    /// <summary>
    /// Marks the user's local <paramref name="date"/> as a low day for all their habits (see <see cref="HabitRules.ConsecutiveStreak"/>
    /// and <see cref="HabitRules.FlexibleStreak"/>). Any day up to the user's local today can be marked; marking it again is a no-op.
    /// Needs the health-data consent, since a low day can say something about the user's health.
    /// </summary>
    public async Task<DayEditResult> SetLowDayAsync(Guid userId, DateOnly date)
    {
        if (!await _consent.HasHealthDataConsentAsync(userId)) return DayEditResult.ConsentRequired;
        if (date > await _settings.GetLocalTodayAsync(userId)) return DayEditResult.InFuture;

        if (await IsLowDayStoredAsync(userId, date)) return DayEditResult.Saved;

        var mark = new DayMark { UserId = userId, Date = date, Kind = DayMarkKind.LowDay };
        _db.DayMarks.Add(mark);
        try
        {
            await _db.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            _db.Entry(mark).State = EntityState.Detached;
            if (!await IsLowDayStoredAsync(userId, date)) throw;
        }
        return DayEditResult.Saved;
    }

    /// <summary>Removes the low-day mark from the user's local <paramref name="date"/>, if there is one.</summary>
    public async Task ClearLowDayAsync(Guid userId, DateOnly date)
    {
        await _db.DayMarks
            .Where(m => m.UserId == userId && m.Date == date && m.Kind == DayMarkKind.LowDay)
            .ExecuteDeleteAsync();
    }

    /// <summary>All of the user's low days (local dates), for <see cref="HabitRules.ConsecutiveStreak"/>, <see cref="HabitRules.BestStreak"/> and <see cref="HabitRules.FlexibleStreak"/>.</summary>
    public async Task<HashSet<DateOnly>> GetLowDaysAsync(Guid userId)
        => (await _db.DayMarks
            .Where(m => m.UserId == userId && m.Kind == DayMarkKind.LowDay)
            .Select(m => m.Date)
            .ToListAsync()).ToHashSet();

    /// <summary>The earliest local start day (<see cref="HabitRules.StartDate"/>) of the user's habits, or null when they have none. Loads no logs.</summary>
    public Task<DateOnly?> GetEarliestHabitStartAsync(Guid userId) => EarliestStartAsync(userId, null);

    private async Task<DateOnly?> EarliestStartAsync(Guid userId, Guid? except)
    {
        var starts = await _db.Habits
            .Where(h => h.UserId == userId && h.Id != except)
            .Select(h => new { h.CreatedAt, h.StartedOn })
            .ToListAsync();
        if (starts.Count == 0) return null;
        var tz = await _settings.GetTimeZoneAsync(userId);
        return starts.Min(h => h.StartedOn ?? HabitRules.CreationDay(h.CreatedAt, tz));
    }

    /// <summary>
    /// Sets the local day the habit counts from (<see cref="Habit.StartedOn"/>; the habit's creation day is stored as null) to
    /// <paramref name="date"/>, between <see cref="Limits.EarliestDate"/> and the user's local today. Moving it earlier always works; later is refused
    /// (<see cref="StartDateResult.AfterFirstEntry"/>, with that day) when an entry would then lie before the start: a check-in, slip, made-it
    /// day or note of the habit, or a low day or day note of the account that no other habit's start covers. The habit's row is locked
    /// meanwhile, so an entry being written is seen. A period anchor stays.
    /// </summary>
    public async Task<(StartDateResult Result, DateOnly? FirstEntry)> SetStartDateAsync(Guid userId, Guid habitId, DateOnly date)
    {
        var habit = await _db.Habits.FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);
        if (habit is null) return (StartDateResult.NotFound, null);
        if (date > await _settings.GetLocalTodayAsync(userId)) return (StartDateResult.InFuture, null);
        if (date < Limits.EarliestDate) return (StartDateResult.BeforeEarliestDate, null);

        await using var transaction = await _db.Database.BeginTransactionAsync();
        await LockRowAsync(habit);
        if (_db.Entry(habit).State == EntityState.Detached) return (StartDateResult.NotFound, null);
        var tz = await _settings.GetTimeZoneAsync(userId);
        if (date > HabitRules.StartDate(habit, tz))
        {
            var firstEntry = new[]
            {
                await _db.HabitLogs.Where(l => l.HabitId == habitId).MinAsync(l => (DateOnly?)l.Date),
                await _db.HabitSlips.Where(s => s.HabitId == habitId).MinAsync(s => (DateOnly?)s.Date),
                await _db.MadeItDays.Where(m => m.HabitId == habitId).MinAsync(m => (DateOnly?)m.Date),
                await _db.HabitNotes.Where(n => n.HabitId == habitId).MinAsync(n => (DateOnly?)n.Date),
            }.Min();
            if (firstEntry < date) return (StartDateResult.AfterFirstEntry, firstEntry);

            var accountDay = new[]
            {
                await _db.DayMarks.Where(m => m.UserId == userId).MinAsync(m => (DateOnly?)m.Date),
                await _db.DayNotes.Where(n => n.UserId == userId).MinAsync(n => (DateOnly?)n.Date),
            }.Min();
            var otherStart = await EarliestStartAsync(userId, habitId);
            if (accountDay < date && accountDay < (otherStart ?? DateOnly.MaxValue)) return (StartDateResult.AfterFirstEntry, accountDay);
        }

        habit.StartedOn = date == HabitRules.CreationDay(habit.CreatedAt, tz) ? null : date;
        await _db.SaveChangesAsync();
        await transaction.CommitAsync();
        return (StartDateResult.Saved, null);
    }

    /// <summary>
    /// Returns the habit's last <paramref name="days"/> local days, oldest first and ending at the user's local today,
    /// with each day's <see cref="DayState"/> and raw log. Null when the habit doesn't exist or isn't the user's.
    /// State precedence: before start, paused, low day, done, partial, offday, pending (open), not done.
    /// </summary>
    public async Task<IReadOnlyList<HabitDay>?> GetHabitDaysAsync(Guid userId, Guid habitId, int days)
    {
        var today = await _settings.GetLocalTodayAsync(userId);
        return await GetHabitDaysAsync(userId, habitId, today.AddDays(1 - days), today);
    }

    /// <summary>
    /// Returns the habit's local days from <paramref name="from"/> through <paramref name="to"/>, oldest first (empty when
    /// <paramref name="from"/> is after <paramref name="to"/>), by the rules of <see cref="HabitRules.DayOn"/>.
    /// Null when the habit doesn't exist or isn't the user's.
    /// </summary>
    public async Task<IReadOnlyList<HabitDay>?> GetHabitDaysAsync(Guid userId, Guid habitId, DateOnly from, DateOnly to)
    {
        var habit = await _db.Habits
            .Include(h => h.User)
            .Include(h => h.Logs.Where(l => l.Date >= from && l.Date <= to))
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);

        if (habit is null) return null;

        var tz = TimeZones.Find(habit.User.Settings.Timezone) ?? TimeZoneInfo.Utc;
        var today = TimeZones.LocalToday(habit.User.Settings, _time.GetUtcNow());
        var lowDays = await GetLowDaysAsync(userId);

        var result = new List<HabitDay>();
        for (var date = from; date <= to; date = date.AddDays(1))
            result.Add(HabitRules.DayOn(habit, date, today, tz, lowDays));
        return result;
    }

    /// <summary>
    /// Per local day from <paramref name="from"/> through <paramref name="to"/> (oldest first), across all the user's habits,
    /// by the rules of <see cref="HabitRules.DayStatsOn"/>. Empty when <paramref name="from"/> is after <paramref name="to"/>.
    /// </summary>
    public async Task<IReadOnlyList<DayStats>> GetDayStatsAsync(Guid userId, DateOnly from, DateOnly to)
    {
        var tz = await _settings.GetTimeZoneAsync(userId);
        var habits = await _db.Habits
            .AsNoTracking()
            .Where(h => h.UserId == userId)
            .Include(h => h.Logs.Where(l => l.Date >= from && l.Date <= to))
            .ToListAsync();

        var result = new List<DayStats>();
        for (var date = from; date <= to; date = date.AddDays(1))
            result.Add(HabitRules.DayStatsOn(habits, date, tz));
        return result;
    }

    /// <summary>Whether <paramref name="date"/> is a stored low day for the user.</summary>
    public Task<bool> IsLowDayStoredAsync(Guid userId, DateOnly date)
        => _db.DayMarks.AnyAsync(m => m.UserId == userId && m.Date == date && m.Kind == DayMarkKind.LowDay);

    private async Task<(Habit? Habit, DayEditResult Result)> FindEditableHabitAsync(Guid userId, Guid habitId, DateOnly date)
    {
        var habit = await _db.Habits
            .Include(h => h.User)
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);

        if (habit is null) return (null, DayEditResult.HabitNotFound);
        if (habit.Kind == HabitKind.LetGo) return (null, DayEditResult.LetGoHabit);
        if (date > TimeZones.LocalToday(habit.User.Settings, _time.GetUtcNow())) return (null, DayEditResult.InFuture);
        if (date < HabitRules.StartDate(habit, TimeZones.Find(habit.User.Settings.Timezone) ?? TimeZoneInfo.Utc)) return (null, DayEditResult.BeforeHabitStart);
        return (habit, DayEditResult.Saved);
    }

    /// <summary>
    /// Sets the habit's schedule: <paramref name="periodWeeks"/> of 2 or more is kept for weekly habits only (null or 1 is every week),
    /// <paramref name="weeklyTarget"/> (default 3) for weekly habits due every week only, <paramref name="days"/> for
    /// <see cref="FrequencyType.Weekdays"/> habits only, <paramref name="reminderDay"/> for periodic habits only, and periodic habits
    /// always get <paramref name="timesPerDay"/> 1. An every-few-weeks habit starts counting its periods (<see cref="Habit.PeriodAnchor"/>)
    /// from the Monday of the user's local today when it becomes one or its weeks change, and keeps counting otherwise.
    /// A day that was done stays done: when the target per day changes, days whose count reaches the new target become done, counts
    /// above a lowered target are clamped to it, and only the user's local today is recomputed against it. Reminder times beyond the
    /// new target are dropped, keeping the earliest; a pills habit's slot times follow (<see cref="PictureRules.ApplyPillSlots"/>).
    /// Null when the habit isn't the user's.
    /// </summary>
    /// <exception cref="ArgumentException">The schedule fails <see cref="HabitValidation.CheckSchedule"/>; nothing is written.</exception>
    public async Task<Habit?> SetScheduleAsync(Guid userId, Guid habitId, FrequencyType type, int? weeklyTarget, ScheduleDays? days,
        int timesPerDay, int? periodWeeks = null, int? reminderDay = null)
    {
        var habit = await _db.Habits
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);

        if (habit is null) return null;
        await using var transaction = await _db.Database.BeginTransactionAsync();
        await LockAndReloadAsync(habit);
        ThrowIfInvalid(HabitValidation.CheckSchedule(habit.Kind, type, weeklyTarget, days, timesPerDay, periodWeeks, reminderDay));

        var target = HabitRules.IsPeriodic(type) ? 1 : timesPerDay;
        var recompute = target != habit.TimesPerDay;
        var weeks = type == FrequencyType.Weekly && periodWeeks >= 2 ? periodWeeks : null;
        if (weeks is null)
            habit.PeriodAnchor = null;
        else if (type != habit.FrequencyType || weeks != habit.PeriodWeeks || habit.PeriodAnchor is null)
            habit.PeriodAnchor = HabitRules.WeekStart(await _settings.GetLocalTodayAsync(userId));
        habit.FrequencyType = type;
        habit.PeriodWeeks = weeks;
        habit.WeeklyTarget = type == FrequencyType.Weekly && weeks is null ? (weeklyTarget ?? HabitRules.DefaultWeeklyTarget) : null;
        habit.ReminderDay = HabitRules.IsPeriodic(type) ? reminderDay : null;
        habit.Days = type == FrequencyType.Weekdays ? days : null;
        habit.TimesPerDay = target;
        await ApplyPillSlotsAsync(habit, PictureRules.ApplyPillSlots(habit.PillSlots, habit.ReminderTimes, habit.Picture, target,
            new(null, false, null, false)), false);

        await _db.SaveChangesAsync();
        if (recompute)
        {
            var today = await _settings.GetLocalTodayAsync(userId);
            var logs = await _db.HabitLogs.Where(l => l.HabitId == habitId && (l.Date == today || l.Count >= target)).ToListAsync();
            foreach (var log in logs)
            {
                var count = Math.Min(log.Count, target);
                log.SlotMask = DaySlots.Resize(DaySlots.MaskOf(log), count, target);
                log.Completed = log.Count >= target;
                log.Skipped = log.Skipped && log.Count < target;
                log.Count = count;
            }
            await _db.SaveChangesAsync();
        }
        await transaction.CommitAsync();
        return habit;
    }

    public async Task<bool> DeleteHabitAsync(Guid userId, Guid habitId)
    {
        var habit = await _db.Habits
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);

        if (habit is null) return false;

        _db.Habits.Remove(habit);
        await _db.SaveChangesAsync();
        return true;
    }

    /// <summary>
    /// Edits the user's habit; null arguments keep the current value. <paramref name="newReminderTime"/> replaces all reminder times
    /// with that one; <paramref name="newReminderTimes"/> replaces them with those (empty clears the reminder), kept as
    /// <see cref="HabitRules.NormalizeReminderTimes"/> does; <paramref name="clearReminder"/> also clears <see cref="Habit.ReminderDay"/>. <paramref name="reminderExclusions"/> replaces <see cref="Habit.ReminderExclusions"/>.
    /// <paramref name="timerMinutes"/> sets <see cref="Habit.TimerMinutes"/>, <paramref name="clearTimer"/> removes it.
    /// <paramref name="offerNote"/> sets <see cref="Habit.OfferNote"/>.
    /// <see cref="HabitWriteResult.NotFound"/> when the habit isn't the user's; <see cref="HabitWriteResult.ConsentRequired"/>, writing
    /// nothing, for a new name without the current health-data consent. <see cref="HabitWriteResult.SlotTextChanged"/>, writing nothing,
    /// when the write would store plaintext slot text next to a Private mode key (another device sealed the text since the caller
    /// looked), or a sealed blob while the key is gone or turning off.
    /// </summary>
    /// <exception cref="ArgumentException">The result fails <see cref="HabitValidation.CheckEdit"/>, or <paramref name="clearPicture"/>
    /// comes with a picture or portion; nothing is written.</exception>
    /// <remarks>
    /// The picture changes as <see cref="PictureRules.Apply"/> says: <paramref name="picture"/>, <paramref name="portionAmount"/> and
    /// <paramref name="portionUnit"/> set it, <paramref name="clearPicture"/> removes it. <paramref name="pictureOfferAnswered"/> true
    /// sets <see cref="Habit.PictureOfferAnswered"/>; false changes nothing. <paramref name="pillSlots"/> (with
    /// <paramref name="pillSlotTimesSent"/> when some carried a time) and the reminder arguments change <see cref="Habit.PillSlots"/>
    /// and <see cref="Habit.ReminderTimes"/> as <see cref="PictureRules.ApplyPillSlots"/> says, which also clears the slots when the
    /// picture is no longer pills; for a pills habit a single <paramref name="newReminderTime"/> replaces all slot times with that one.
    /// Writing slot text the habit doesn't hold yet (<see cref="PictureRules.WritesPillSlotText"/>) needs the health-data consent, as a
    /// new name does.
    /// </remarks>
    public async Task<(HabitWriteResult Result, Habit? Habit)> EditHabitAsync(Guid userId, Guid habitId, string? newName,
        TimeOnly? newReminderTime, bool clearReminder, IReadOnlyCollection<string>? reminderExclusions = null,
        IReadOnlyCollection<TimeOnly>? newReminderTimes = null, int? timerMinutes = null, bool clearTimer = false,
        HabitPicture? picture = null, int? portionAmount = null, PortionUnit? portionUnit = null, bool clearPicture = false,
        bool pictureOfferAnswered = false, IReadOnlyCollection<PillSlot?>? pillSlots = null, bool pillSlotTimesSent = false,
        bool? offerNote = null, PillSlotTextChange? pillSlotText = null)
    {
        if (clearPicture && (picture is not null || portionAmount is not null || portionUnit is not null))
            throw new ArgumentException("Can't be combined with clearPicture.", nameof(picture));
        var habit = await _db.Habits
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);

        if (habit is null) return (HabitWriteResult.NotFound, null);
        var sealing = pillSlotText?.Cipher is not null;
        await using var transaction = habit.Picture == HabitPicture.Pills || picture == HabitPicture.Pills || sealing
            ? await _db.Database.BeginTransactionAsync()
            : null;
        var keyState = transaction is null ? PrivateModeKeyState.Absent : await LockPrivateModeKeyAsync(userId);
        await LockAndReloadAsync(habit);
        var pictureState = PictureRules.Apply(HabitPictureState.Of(habit), picture, portionAmount, portionUnit, clearPicture);
        IReadOnlyCollection<TimeOnly>? sentTimes = clearReminder ? null : newReminderTimes ?? (newReminderTime is { } time ? [time] : null);
        var slotWrite = PictureRules.ApplyPillSlots(habit.PillSlots, habit.ReminderTimes, pictureState.Picture, habit.TimesPerDay,
            new(pillSlots, pillSlotTimesSent, sentTimes, clearReminder));
        if (sealing && keyState != PrivateModeKeyState.On) return (HabitWriteResult.SlotTextChanged, null);
        if (!sealing && pillSlots is not null && pictureState.Picture == HabitPicture.Pills && keyState == PrivateModeKeyState.On)
        {
            if (PictureRules.WritesPillSlotText(habit.PillSlots, pictureState.Picture, pillSlots))
                return (HabitWriteResult.SlotTextChanged, null);
            if (pillSlotText is null) slotWrite = slotWrite with { Slots = PictureRules.KeepSlotText(slotWrite.Slots, habit.PillSlots) };
        }
        if (pillSlotText?.Cipher is not null) ThrowIfSealedTextInvalid(pictureState.Picture, slotWrite.Slots, nameof(pillSlotText));
        ThrowIfInvalid(HabitValidation.CheckEdit(habit.Kind, newName, clearReminder ? 0 : newReminderTimes?.Distinct().Count() ?? 0,
            clearTimer ? null : timerMinutes, pictureState, slotWrite));
        if (((newName is not null && newName != habit.Name) || PictureRules.WritesPillSlotText(habit.PillSlots, pictureState.Picture, pillSlots)
                || PictureRules.WritesPillSlotCipher(habit, pillSlotText?.Cipher))
            && !await _consent.HasHealthDataConsentAsync(userId))
            return (HabitWriteResult.ConsentRequired, null);

        if (newName is not null) habit.Name = newName;
        if (reminderExclusions is not null) habit.ReminderExclusions = reminderExclusions.Distinct().ToList();
        if (clearTimer) habit.TimerMinutes = null;
        else if (timerMinutes is not null) habit.TimerMinutes = timerMinutes;
        if (pictureState != HabitPictureState.Of(habit))
        {
            (habit.Picture, habit.PortionAmount, habit.PortionUnit) = pictureState;
            var entry = _db.Entry(habit);
            entry.Property(h => h.Picture).IsModified = true;
            entry.Property(h => h.PortionAmount).IsModified = true;
            entry.Property(h => h.PortionUnit).IsModified = true;
        }
        if (pictureOfferAnswered) habit.PictureOfferAnswered = true;
        if (offerNote is { } offer) habit.OfferNote = offer;
        if (clearReminder) habit.ReminderDay = null;
        await ApplyPillSlotsAsync(habit, slotWrite, clearReminder || sentTimes is not null);
        if (pillSlotText is { } sealedText) SetPillSlotCipher(habit, sealedText.Cipher);

        await _db.SaveChangesAsync();
        if (transaction is not null) await transaction.CommitAsync();
        return (HabitWriteResult.Saved, habit);
    }

    /// <summary>
    /// For a pills habit, locks its row until the caller's transaction ends and reloads it, so a write that follows works on the slot
    /// text as it is now: <see cref="SealPillSlotsAsync"/> may have sealed it since the habit was read, and the write would otherwise
    /// put plaintext text back next to the sealed text.
    /// </summary>
    private async Task LockAndReloadAsync(Habit habit)
    {
        if (habit.Picture == HabitPicture.Pills) await LockRowAsync(habit);
    }

    /// <summary>
    /// Locks the habit's row until the caller's transaction ends and reloads it. A check-in or other entry being written holds a share
    /// lock on the row through its foreign key, so this waits for it and the caller then sees it.
    /// </summary>
    private async Task LockRowAsync(Habit habit)
    {
        await _db.Database.ExecuteSqlAsync($"""SELECT 1 FROM "Habits" WHERE "Id" = {habit.Id} FOR UPDATE""");
        await _db.Entry(habit).ReloadAsync();
    }

    /// <summary>
    /// Seals the pill slot text of the user's habit <paramref name="habitId"/> as <paramref name="cipher"/> and blanks the names and notes
    /// of its slots, in one conditional <c>UPDATE</c> that applies only while the stored names and notes still equal
    /// <paramref name="was"/> (slot i for entry i; trailing empty entries don't count), so a habit edited on another device meanwhile is
    /// <see cref="PillSlotSealResult.Mismatch"/>. Runs only while Private mode is on and not turning off (the key row is locked
    /// meanwhile) and doesn't need the health-data consent: it seals text the server already holds. The habit must be a pills habit
    /// that holds plaintext slot text and no sealed text yet (a habit without text has nothing to seal, so the consent exemption never
    /// stores new text). <paramref name="was"/> is plaintext, so it is never logged or stored.
    /// </summary>
    public async Task<PillSlotSealResult> SealPillSlotsAsync(Guid userId, Guid habitId, JournalCipher cipher, IReadOnlyList<PillSlot> was)
    {
        await using var transaction = await _db.Database.BeginTransactionAsync();
        var keyOn = await _db.Database
            .SqlQuery<int>($"""SELECT 1 AS "Value" FROM "JournalKeys" WHERE "UserId" = {userId} AND NOT "TurningOff" FOR UPDATE""")
            .ToListAsync();
        if (keyOn.Count == 0) return PillSlotSealResult.PrivateModeOff;

        var wasJson = JsonSerializer.Serialize(was.Select(s => new { name = s.Name, note = s.Note }));
        var pills = (int)HabitPicture.Pills;
        var changed = await _db.Database.ExecuteSqlAsync($$"""
            UPDATE "Habits" AS h
            SET "PillSlots" = COALESCE(
                    (SELECT jsonb_agg(jsonb_set(jsonb_set(s.e, '{name}', '""'::jsonb), '{note}', '""'::jsonb) ORDER BY s.ord)
                     FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS s(e, ord)),
                    '[]'::jsonb),
                "PillSlotsCipherVersion" = {{cipher.Version}}, "PillSlotsCipherIv" = {{cipher.Iv}}, "PillSlotsCipherText" = {{cipher.Text}}
            WHERE h."Id" = {{habitId}} AND h."UserId" = {{userId}} AND h."Picture" = {{pills}} AND h."PillSlotsCipherVersion" IS NULL
              AND EXISTS (
                  SELECT 1 FROM jsonb_array_elements(h."PillSlots") AS t(e) WHERE t.e ->> 'name' <> '' OR t.e ->> 'note' <> '')
              AND NOT EXISTS (
                  SELECT 1
                  FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS s(e, ord)
                  FULL JOIN jsonb_array_elements({{wasJson}}::jsonb) WITH ORDINALITY AS w(e, ord) ON w.ord = s.ord
                  WHERE COALESCE(s.e ->> 'name', '') <> COALESCE(w.e ->> 'name', '')
                     OR COALESCE(s.e ->> 'note', '') <> COALESCE(w.e ->> 'note', ''))
            """);
        if (changed == 1)
        {
            await transaction.CommitAsync();
            return PillSlotSealResult.Sealed;
        }
        return await _db.Habits.AnyAsync(h => h.Id == habitId && h.UserId == userId) ? PillSlotSealResult.Mismatch : PillSlotSealResult.NotFound;
    }

    private enum PrivateModeKeyState { Absent, TurningOff, On }

    /// <summary>
    /// Takes the user's Private mode key row <c>FOR SHARE</c> until the caller's transaction ends and returns its state, so a key delete or
    /// a seal (both lock the row <c>FOR UPDATE</c> first, then the habit rows) can't run between the check and the write. Lock the key
    /// before any habit row, as they do.
    /// </summary>
    private async Task<PrivateModeKeyState> LockPrivateModeKeyAsync(Guid userId)
    {
        var turningOff = await _db.Database
            .SqlQuery<bool>($"""SELECT "TurningOff" AS "Value" FROM "JournalKeys" WHERE "UserId" = {userId} FOR SHARE""")
            .ToListAsync();
        return turningOff.Count == 0 ? PrivateModeKeyState.Absent : turningOff[0] ? PrivateModeKeyState.TurningOff : PrivateModeKeyState.On;
    }

    /// <exception cref="ArgumentException">Sealed slot text for a habit that isn't a pills habit or whose slots still hold plaintext text.</exception>
    private static void ThrowIfSealedTextInvalid(HabitPicture? picture, IEnumerable<PillSlot> slots, string parameter)
    {
        if (picture != HabitPicture.Pills || PictureRules.HoldsText(slots))
            throw new ArgumentException("Sealed slot text needs the pills picture and slots without plaintext text.", parameter);
    }

    private static void SetPillSlotCipher(Habit habit, JournalCipher? cipher)
    {
        habit.PillSlotsCipherVersion = cipher?.Version;
        habit.PillSlotsCipherIv = cipher?.Iv;
        habit.PillSlotsCipherText = cipher?.Text;
    }

    /// <summary>
    /// Stores <paramref name="write"/>'s slots and reminder times on <paramref name="habit"/> where they differ, and recomputes the next
    /// reminder when the times changed or <paramref name="reminderSent"/> (a sent reminder resets a snooze, as it always has). A habit
    /// holds slot text in one form only: sealed text goes when the habit is no longer a pills habit or its slots carry plaintext text.
    /// </summary>
    private async Task ApplyPillSlotsAsync(Habit habit, PillSlotWrite write, bool reminderSent)
    {
        if (!write.Slots.SequenceEqual(habit.PillSlots)) habit.PillSlots = write.Slots;
        if (habit.Picture != HabitPicture.Pills || PictureRules.HoldsText(write.Slots)) SetPillSlotCipher(habit, null);
        if (!reminderSent && write.ReminderTimes.SequenceEqual(habit.ReminderTimes)) return;
        habit.ReminderTimes = write.ReminderTimes;
        habit.NextReminderUtc = HabitRules.NextReminderUtc(habit, await _settings.GetTimeZoneAsync(habit.UserId), _time.GetUtcNow().UtcDateTime);
    }

    /// <summary>Throws on the first error of a <see cref="HabitValidation"/> check: callers send only what the API, the bot or an import already validated.</summary>
    /// <exception cref="ArgumentException">The first broken rule, its field as the parameter name.</exception>
    private static void ThrowIfInvalid(Dictionary<string, string[]> errors)
    {
        if (errors.Count == 0) return;
        var (field, messages) = errors.First();
        throw new ArgumentException(messages[0], field);
    }

    /// <summary>
    /// Pauses the habit through the local day <paramref name="pausedUntil"/>, or resumes it when null.
    /// A new pause starts today; extending a running pause keeps its start. Resuming ends the pause yesterday,
    /// so the days already paused stay protected; a pause that started today is removed entirely.
    /// </summary>
    public async Task<Habit?> PauseHabitAsync(Guid userId, Guid habitId, DateOnly? pausedUntil)
    {
        var habit = await _db.Habits
            .FirstOrDefaultAsync(h => h.Id == habitId && h.UserId == userId);

        if (habit is null) return null;

        var today = await _settings.GetLocalTodayAsync(userId);
        if (pausedUntil is not null)
        {
            if (!HabitRules.IsPausedOn(habit, today)) habit.PausedFrom = today;
            habit.PausedUntil = pausedUntil;
        }
        else if (habit.PausedUntil is { } until && (habit.PausedFrom is null || habit.PausedFrom < today))
        {
            habit.PausedUntil = until < today ? until : today.AddDays(-1);
        }
        else
        {
            habit.PausedFrom = null;
            habit.PausedUntil = null;
        }

        await _db.SaveChangesAsync();
        return habit;
    }

    /// <summary>Id, timezone and day end (<see cref="UserSettings.DayEndHour"/>) of every user with at least one habit whose consent isn't withdrawn.</summary>
    public async Task<List<(Guid UserId, string Timezone, int DayEndHour)>> GetUserTimezonesWithHabitsAsync(CancellationToken cancellationToken = default)
    {
        var rows = await _db.Users
            .Where(u => u.Habits.Any() && u.ConsentWithdrawnAt == null)
            .Select(u => new { u.Id, u.Settings.Timezone, u.Settings.DayEndHour })
            .ToListAsync(cancellationToken);
        return rows.Select(r => (r.Id, r.Timezone, r.DayEndHour)).ToList();
    }

    /// <summary>
    /// The given users (tracked) with their logins, habits, logs, slips and day marks; with <paramref name="logsSince"/> only the logs on or
    /// after that day (slips are always all loaded, since days free can reach back to a habit's start).
    /// </summary>
    public Task<List<User>> GetUsersWithHabitsAsync(List<Guid> userIds, CancellationToken cancellationToken = default,
        DateOnly? logsSince = null)
    {
        IQueryable<User> users = logsSince is { } since
            ? _db.Users.Include(u => u.Logins).Include(u => u.Habits).ThenInclude(h => h.Logs.Where(l => l.Date >= since))
            : _db.Users.Include(u => u.Logins).Include(u => u.Habits).ThenInclude(h => h.Logs);
        return users
            .Include(u => u.Habits).ThenInclude(h => h.Slips)
            .Include(u => u.DayMarks)
            .AsSplitQuery()
            .Where(u => userIds.Contains(u.Id))
            .ToListAsync(cancellationToken);
    }
}
