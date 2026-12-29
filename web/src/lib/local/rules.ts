import { explicitSlots, firstSlots, resizeSlots, slotsOf } from '../day-slots';
import { t } from '../i18n';
import { addDays, fromParts, startOfWeek, toParts, weekdayIndex } from '../local-date';
import { offersNote, reminderTimesOf, weekdays } from '../models';
import type {
  AnyHabit,
  DayEntry,
  DayStat,
  DayState,
  HabitStats,
  LetGoDayState,
  LetGoStats,
  LetGoToday,
  LocalDateString,
  PeriodStats,
  WeeklyStats,
} from '../models';
import { isEveryWeek, isPeriodic, periodOf, periodTarget } from '../periods';
import { pillSlotsOf } from './picture-rules';
import type { LocalData, LocalHabit, LocalLog, LocalSlip } from './types';

const OPEN_DAYS = 2;
const SWITCHOVER = '2026-10-11';
const DAY_MS = 86_400_000;

function dayNumber(date: LocalDateString): number {
  const { year, month, day } = toParts(date);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function zonedDate(instant: Date, timeZone: string): LocalDateString {
  const parts = (zone: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(instant);
  let found: Intl.DateTimeFormatPart[];
  try {
    found = parts(timeZone);
  } catch {
    found = parts('UTC');
  }
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(found.find((p) => p.type === type)?.value);
  return fromParts(get('year'), get('month'), get('day'));
}

/** The current local day in `timeZone` (unknown zones fall back to UTC, as in Core `TimeZones.LocalToday`). */
export function localToday(timeZone: string, now: Date = new Date()): LocalDateString {
  return zonedDate(now, timeZone);
}

/** The habit's first loggable day: `startedOn`, else its creation day (Core `StartDate`). */
export function habitStartDate(habit: LocalHabit, timeZone: string): LocalDateString {
  return habit.startedOn ?? creationDay(habit.createdAt, timeZone);
}

/** The date of a habit's `createdAt` in the profile time zone (Core `CreationDay`). */
export function creationDay(createdAt: string, timeZone: string): LocalDateString {
  return zonedDate(new Date(createdAt), timeZone);
}

function scheduledWeekday(habit: LocalHabit, index: number): boolean {
  return habit.frequency !== 'weekdays' || (habit.days?.includes(weekdays[index]) ?? false);
}

/** Always, unless a `weekdays` habit and the date's weekday isn't in `days` (Core `IsScheduledOn`). */
export function isScheduledOn(habit: LocalHabit, date: LocalDateString): boolean {
  return scheduledWeekday(habit, weekdayIndex(date));
}

/** True when `date` falls inside the habit's pause. */
export function isPausedOn(habit: LocalHabit, date: LocalDateString): boolean {
  return habit.pausedUntil !== null && date <= habit.pausedUntil && (habit.pausedFrom === null || date >= habit.pausedFrom);
}

function isOpen(date: LocalDateString, today: LocalDateString): boolean {
  return date <= today && date > addDays(today, -OPEN_DAYS);
}

function findHabit(data: LocalData, habitId: string): LocalHabit {
  const habit = data.habits.find((h) => h.id === habitId);
  if (!habit) throw new Error(`No local habit ${habitId}`);
  return habit;
}

function logsOf(data: LocalData, habitId: string): Map<LocalDateString, LocalLog> {
  const logs = new Map<LocalDateString, LocalLog>();
  for (const log of data.logs) if (log.habitId === habitId) logs.set(log.date, log);
  return logs;
}

function dayOn(
  habit: LocalHabit,
  date: LocalDateString,
  today: LocalDateString,
  start: LocalDateString,
  log: LocalLog | undefined,
  lowDays: ReadonlySet<LocalDateString>,
): DayEntry {
  const partial = !!log && !log.completed && log.count > 0;
  const state: DayState =
    date < start ? 'beforestart'
    : isPausedOn(habit, date) ? 'paused'
    : lowDays.has(date) ? 'lowday'
    : log?.completed ? 'done'
    : partial ? 'partial'
    : !isScheduledOn(habit, date) ? 'offday'
    : isOpen(date, today) ? 'pending'
    : 'notdone';
  return {
    date,
    state,
    completed: partial ? null : (log?.completed ?? null),
    count: log?.count ?? 0,
    skipped: log?.skipped === true,
    ...(log ? explicitSlots(slotsOf(log)) : {}),
  };
}

/** Oldest first, inclusive. Days before start are `beforestart`. */
export function habitDays(
  data: LocalData,
  habitId: string,
  from: LocalDateString,
  to: LocalDateString,
  today: LocalDateString,
): DayEntry[] {
  const habit = findHabit(data, habitId);
  const logs = logsOf(data, habitId);
  const lowDays = new Set(data.lowDays);
  const start = habitStartDate(habit, data.profile.timezone);
  const days: DayEntry[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) days.push(dayOn(habit, date, today, start, logs.get(date), lowDays));
  return days;
}

/** True for a let-go habit; a missing `kind` is a build habit. */
export function isLocalLetGo(habit: LocalHabit): boolean {
  return habit.kind === 'letGo';
}

function slipsOf(data: LocalData, habitId: string): Map<LocalDateString, LocalSlip> {
  const slips = new Map<LocalDateString, LocalSlip>();
  for (const slip of data.slips ?? []) if (slip.habitId === habitId) slips.set(slip.date, slip);
  return slips;
}

function madeItOf(data: LocalData, habitId: string): Set<LocalDateString> {
  return new Set((data.madeIt ?? []).filter((mark) => mark.habitId === habitId).map((mark) => mark.date));
}

function letGoDayOn(
  habit: LocalHabit,
  date: LocalDateString,
  start: LocalDateString,
  slip: LocalSlip | undefined,
  marked: boolean,
): LetGoToday {
  const state: LetGoDayState =
    date < start ? 'beforestart'
    : slip ? 'slipped'
    : isPausedOn(habit, date) ? 'paused'
    : 'free';
  return { date, state, slips: state === 'slipped' ? slip!.count : 0, madeIt: state === 'free' && marked };
}

/** A let-go habit's days, oldest first, inclusive (Core `LetGoRules.DayOn`). */
export function letGoDays(data: LocalData, habitId: string, from: LocalDateString, to: LocalDateString): LetGoToday[] {
  const habit = findHabit(data, habitId);
  const slips = slipsOf(data, habitId);
  const madeIt = madeItOf(data, habitId);
  const start = habitStartDate(habit, data.profile.timezone);
  const days: LetGoToday[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) days.push(letGoDayOn(habit, date, start, slips.get(date), madeIt.has(date)));
  return days;
}

/** A let-go habit's stats on `today` (Core `LetGoRules.StatsOn`): paused days neither count nor break a stretch. */
export function letGoStats(data: LocalData, habitId: string, today: LocalDateString): LetGoStats {
  const start = habitStartDate(findHabit(data, habitId), data.profile.timezone);
  const monthStart = `${today.slice(0, 8)}01`;
  const windowStart = addDays(today, -29);
  let run = 0;
  let longestStretch = 0;
  let freeDaysThisMonth = 0;
  let slipDaysLast30 = 0;
  for (const day of start <= today ? letGoDays(data, habitId, start, today) : []) {
    if (day.state === 'slipped') {
      run = 0;
      if (day.date >= windowStart) slipDaysLast30++;
    } else if (day.state === 'free') {
      run++;
      longestStretch = Math.max(longestStretch, run);
      if (day.date >= monthStart) freeDaysThisMonth++;
    }
  }
  return { daysFree: run, longestStretch, freeDaysThisMonth, slipDaysLast30 };
}

interface StreakInput {
  habit: LocalHabit;
  completed: Set<number>;
  floor: number;
  lowDays: Set<number>;
  graceDays: number;
  pausedFrom: number;
  pausedUntil: number;
  switchover: number;
}

function streakInput(habit: LocalHabit, logs: Map<LocalDateString, LocalLog>, lowDays: Iterable<LocalDateString>, graceDays: number): StreakInput {
  const completed = new Set<number>();
  let floor = Infinity;
  for (const log of logs.values()) {
    if (!log.completed) continue;
    const day = dayNumber(log.date);
    completed.add(day);
    floor = Math.min(floor, day);
  }
  return {
    habit,
    completed,
    floor,
    lowDays: new Set([...lowDays].map(dayNumber)),
    graceDays,
    pausedFrom: habit.pausedFrom === null ? -Infinity : dayNumber(habit.pausedFrom),
    pausedUntil: habit.pausedUntil === null ? -Infinity : dayNumber(habit.pausedUntil),
    switchover: dayNumber(SWITCHOVER),
  };
}

function streakEndingAt(s: StreakInput, end: number, today: number): { streak: number; graceUsed: number } {
  let streak = 0;
  const forgiven: number[] = [];
  for (let day = end; day >= s.floor; day--) {
    const done = s.completed.has(day);
    const covered =
      (day >= s.pausedFrom && day <= s.pausedUntil) ||
      s.lowDays.has(day) ||
      (!done && (day === s.switchover || !scheduledWeekday(s.habit, (((day + 3) % 7) + 7) % 7)));
    if (covered || (!done && day <= today && day > today - OPEN_DAYS)) continue;
    if (done) streak++;
    else if (forgiven.filter((g) => g - day < 7).length < s.graceDays) forgiven.push(day);
    else break;
  }
  return { streak, graceUsed: forgiven.length };
}

function consecutiveStreak(s: StreakInput, today: number): { streak: number; graceUsed: number } {
  return s.completed.size === 0 ? { streak: 0, graceUsed: 0 } : streakEndingAt(s, today, today);
}

function bestStreak(s: StreakInput, today: number): number {
  let best = 0;
  for (const end of s.completed) {
    if (end === today || (end < today && !s.completed.has(end + 1))) best = Math.max(best, streakEndingAt(s, end, today).streak);
  }
  return best;
}

function flexibleStreak(
  habit: LocalHabit,
  logs: Map<LocalDateString, LocalLog>,
  lowDays: Iterable<LocalDateString>,
  start: LocalDateString,
  today: LocalDateString,
): number {
  const cutoff = addDays(today, -6);
  const kept = new Set<LocalDateString>();
  for (const log of logs.values()) if (log.completed && log.date >= cutoff) kept.add(log.date);
  const from = start > cutoff ? start : cutoff;
  for (const d of lowDays) if (d >= from && d <= today && !isPausedOn(habit, d) && isScheduledOn(habit, d)) kept.add(d);
  return kept.size;
}

/** The Monday the habit's every-few-weeks periods count from: its anchor, else the Monday of its creation week (Core `PeriodOf`). */
function periodAnchorOf(habit: LocalHabit): LocalDateString {
  return habit.periodAnchor ?? startOfWeek(new Date(habit.createdAt).toISOString().slice(0, 10));
}

/** A periodic habit's period holding `today`, its completed check-ins on any day of it, and its target (Core `PeriodProgress`). */
function periodProgress(habit: LocalHabit, logs: Map<LocalDateString, LocalLog>, today: LocalDateString): PeriodStats {
  const { from, to } = periodOf(habit, today, periodAnchorOf(habit));
  let done = 0;
  for (const log of logs.values()) if (log.completed && log.date >= from && log.date <= to) done++;
  return { from, to, done, target: periodTarget(habit) };
}

/** The full API `Habit` DTO (today, stats, pausedToday, startDate, routineId, reminderChannels, days, timesPerDay, …). */
export function habitView(data: LocalData, habitId: string, today: LocalDateString): AnyHabit {
  const habit = findHabit(data, habitId);
  if (isLocalLetGo(habit)) {
    const start = habitStartDate(habit, data.profile.timezone);
    return {
      kind: 'letGo',
      id: habit.id,
      name: habit.name,
      frequency: 'daily',
      weeklyTarget: null,
      reminderTime: habit.reminderTime,
      reminderTimes: reminderTimesOf(habit),
      pausedFrom: habit.pausedFrom,
      pausedUntil: habit.pausedUntil,
      pausedToday: isPausedOn(habit, today),
      createdAt: habit.createdAt,
      startDate: start,
      today: letGoDayOn(habit, today, start, slipsOf(data, habitId).get(today), madeItOf(data, habitId).has(today)),
      stats: letGoStats(data, habitId, today),
      reminderChannels: habit.reminderChannels,
      days: null,
      timesPerDay: 1,
      timerMinutes: null,
      picture: null,
      portionAmount: null,
      portionUnit: null,
      pictureOfferAnswered: habit.pictureOfferAnswered ?? false,
      pillSlots: [],
      offerNote: offersNote(habit),
      routineId: null,
      reminderExclusions: [],
      serverReminders: false,
      periodWeeks: null,
      reminderDay: null,
      yesterday: null,
    };
  }
  const logs = logsOf(data, habitId);
  const lowDays = new Set(data.lowDays);
  const start = habitStartDate(habit, data.profile.timezone);
  const yesterday = addDays(today, -1);
  const last7 = flexibleStreak(habit, logs, lowDays, start, today);
  let stats: HabitStats;
  if (isPeriodic(habit.frequency)) {
    const period = periodProgress(habit, logs, today);
    const week = isEveryWeek(habit) ? { done: period.done, target: period.target } : null;
    stats = { streak: null, graceUsed: null, bestStreak: null, last7, week, period };
  } else {
    const input = streakInput(habit, logs, lowDays, data.profile.graceDaysPerWeek);
    const todayNumber = dayNumber(today);
    const { streak, graceUsed } = consecutiveStreak(input, todayNumber);
    stats = { streak, graceUsed, bestStreak: bestStreak(input, todayNumber), last7, week: null, period: null };
  }
  return {
    kind: 'build',
    id: habit.id,
    name: habit.name,
    frequency: habit.frequency,
    weeklyTarget: habit.weeklyTarget,
    reminderTime: habit.reminderTime,
    reminderTimes: reminderTimesOf(habit),
    pausedFrom: habit.pausedFrom,
    pausedUntil: habit.pausedUntil,
    pausedToday: isPausedOn(habit, today),
    createdAt: habit.createdAt,
    startDate: start,
    today: dayOn(habit, today, today, start, logs.get(today), lowDays),
    yesterday: dayOn(habit, yesterday, today, start, logs.get(yesterday), lowDays),
    stats,
    reminderChannels: habit.reminderChannels,
    days: habit.frequency === 'weekdays' && habit.days ? weekdays.filter((d) => habit.days!.includes(d)) : null,
    timesPerDay: habit.timesPerDay,
    timerMinutes: habit.timerMinutes ?? null,
    picture: habit.picture ?? null,
    portionAmount: habit.portionAmount ?? null,
    portionUnit: habit.portionUnit ?? null,
    pictureOfferAnswered: habit.pictureOfferAnswered ?? false,
    pillSlots: pillSlotsOf({ ...habit, reminderTimes: reminderTimesOf(habit) }).map((s) => ({ ...s, time: s.time ?? null })),
    offerNote: offersNote(habit),
    routineId: habit.routineId,
    reminderExclusions: [],
    serverReminders: false,
    periodWeeks: habit.frequency === 'weekly' ? (habit.periodWeeks ?? 1) : null,
    reminderDay: isPeriodic(habit.frequency) ? (habit.reminderDay ?? null) : null,
  };
}

/** Per local day across all habits (Core `DayStatsOn`): scheduled, done, partial and showedUp. */
export function dayStats(data: LocalData, from: LocalDateString, to: LocalDateString, _today: LocalDateString): DayStat[] {
  const logs = new Map<string, LocalLog>();
  for (const log of data.logs) if (log.date >= from && log.date <= to) logs.set(`${log.habitId}|${log.date}`, log);
  const habits = data.habits
    .filter((habit) => !isLocalLetGo(habit))
    .map((habit) => ({ habit, start: habitStartDate(habit, data.profile.timezone) }));
  const result: DayStat[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    let scheduled = 0;
    let done = 0;
    let partial = 0;
    let showedUp = false;
    for (const { habit, start } of habits) {
      const log = logs.get(`${habit.id}|${date}`);
      if (date >= start && !isPausedOn(habit, date) && isScheduledOn(habit, date)
        && (!isPeriodic(habit.frequency) || (log && (log.completed || log.count > 0)))) scheduled++;
      if (!log) continue;
      if (log.completed) done++;
      else if (log.count > 0) partial++;
      showedUp ||= log.completed || log.count > 0;
    }
    result.push({ date, scheduled, done, partial, showedUp });
  }
  return result;
}

function roundHalfEven(value: number): number {
  const rounded = Math.round(value);
  return rounded - value === 0.5 && rounded % 2 !== 0 ? rounded - 1 : rounded;
}

function toneLines(totalDone: number, totalPossible: number): { headline: string; footer: string } {
  if (totalDone === 0) {
    return {
      headline: t('weekly.quiet.headline'),
      footer: t('weekly.quiet.footer'),
    };
  }
  if (totalDone >= totalPossible) {
    return {
      headline: t('weekly.all.headline', { count: totalDone }),
      footer: t('weekly.all.footer'),
    };
  }
  const pct = roundHalfEven((100 * totalDone) / totalPossible);
  return {
    headline: t('weekly.some.headline', { count: totalDone }),
    footer: pct >= 50 ? t('weekly.some.half') : t('weekly.some.small'),
  };
}

function plainText(discordMarkdown: string): string {
  return discordMarkdown.replace(/\*\*|__|~~|\|\||`/g, '');
}

/** `GET /api/stats/weekly`: the 7 days ending yesterday (Core `WeeklySummary`), Discord markdown stripped. */
export function weeklySummary(data: LocalData, today: LocalDateString): WeeklyStats {
  const weekEnd = addDays(today, -1);
  const from = addDays(weekEnd, -6);
  const lowDays = new Set(data.lowDays);
  const todayNumber = dayNumber(today);
  const habits = data.habits
    .filter((habit) => !isLocalLetGo(habit))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map((habit) => {
      const logs = logsOf(data, habit.id);
      const start = habitStartDate(habit, data.profile.timezone);
      let done = 0;
      for (const log of logs.values()) if (log.completed && log.date >= from && log.date <= weekEnd) done++;
      let activeDays = 0;
      for (let d = from; d <= weekEnd; d = addDays(d, 1)) {
        if (start < d && isScheduledOn(habit, d) && !isPausedOn(habit, d) && !lowDays.has(d)) activeDays++;
      }
      const possible = Math.max(
        !isPeriodic(habit.frequency) ? activeDays
        : isEveryWeek(habit) ? Math.min(periodTarget(habit), activeDays)
        : done,
        done,
      );
      const streak = isPeriodic(habit.frequency)
        ? null
        : consecutiveStreak(streakInput(habit, logs, lowDays, data.profile.graceDaysPerWeek), todayNumber).streak;
      return { habitId: habit.id, name: habit.name, done, possible, streak };
    });
  const totalDone = habits.reduce((sum, h) => sum + h.done, 0);
  const totalPossible = habits.reduce((sum, h) => sum + h.possible, 0);
  const { headline, footer } = toneLines(totalDone, totalPossible);
  return { totalDone, totalPossible, headline: plainText(headline), footer: plainText(footer), habits };
}

/** The logs array after one day edit: `{completed:true}` sets count = timesPerDay, `{completed:false}` (a skip) count 0, explicitly not done and `skipped`, `{completed:null}` clears (removes the log), `{count}` absolute (0…timesPerDay; completed = count >= timesPerDay at write time; more check-ins fill the lowest open slots, fewer take back the highest ticked), `{slots}` exactly those slots (distinct, each below timesPerDay; the count is how many). Every other edit clears `skipped`. Validation of ranges is the caller's. */
export function writeDay(
  data: LocalData,
  habitId: string,
  date: LocalDateString,
  edit: { completed: boolean | null } | { count: number } | { slots: number[] },
): LocalLog[] {
  const index = data.logs.findIndex((l) => l.habitId === habitId && l.date === date);
  if ('completed' in edit && edit.completed === null) return index < 0 ? data.logs : data.logs.filter((_, i) => i !== index);
  const target = findHabit(data, habitId).timesPerDay;
  const existing = index < 0 ? undefined : data.logs[index];
  const slots =
    'slots' in edit ? [...edit.slots].sort((a, b) => a - b)
    : 'count' in edit ? resizeSlots(existing ? slotsOf(existing) : [], edit.count, target)
    : edit.completed ? firstSlots(target)
    : [];
  const count = slots.length;
  const completed = count >= target || (!!existing?.completed && count > 0 && count >= existing.count);
  const log: LocalLog = 'completed' in edit && edit.completed === false
    ? { habitId, date, completed, count, ...explicitSlots(slots), skipped: true }
    : { habitId, date, completed, count, ...explicitSlots(slots) };
  return index < 0 ? [...data.logs, log] : data.logs.map((l, i) => (i === index ? log : l));
}

/** The logs array after the habit's timesPerDay changes to `timesPerDay`, per Core SetScheduleAsync: today's log and every log whose count reaches the new target are recomputed (done when the count reaches it, which also ends a skip, counts above it clamped to it); other done days stay done. */
export function retarget(data: LocalData, habitId: string, timesPerDay: number, today: LocalDateString): LocalLog[] {
  return data.logs.map((l) =>
    l.habitId === habitId && (l.date === today || l.count >= timesPerDay)
      ? retargeted(l, timesPerDay)
      : l,
  );
}

function retargeted({ skipped, slots, ...log }: LocalLog, timesPerDay: number): LocalLog {
  const done = log.count >= timesPerDay;
  const count = Math.min(log.count, timesPerDay);
  const next = {
    ...log,
    completed: done,
    count,
    ...explicitSlots(resizeSlots(slotsOf({ count: log.count, slots }), count, timesPerDay)),
  };
  return skipped && !done ? { ...next, skipped } : next;
}

/** The pause fields after `POST /api/habits/{id}/pause { until }` (`until` null resumes), per Core PauseHabitAsync. */
export function pause(
  habit: LocalHabit,
  until: LocalDateString | null,
  today: LocalDateString,
): Pick<LocalHabit, 'pausedFrom' | 'pausedUntil'> {
  if (until !== null) return { pausedFrom: isPausedOn(habit, today) ? habit.pausedFrom : today, pausedUntil: until };
  if (habit.pausedUntil !== null && (habit.pausedFrom === null || habit.pausedFrom < today)) {
    return { pausedFrom: habit.pausedFrom, pausedUntil: habit.pausedUntil < today ? habit.pausedUntil : addDays(today, -1) };
  }
  return { pausedFrom: null, pausedUntil: null };
}
