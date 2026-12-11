import { compareIds } from '../ids';
import { addDays, weekdayIndex } from '../local-date';
import {
  type AnyHabit,
  buildHabits,
  type Habit,
  isLetGo,
  type LocalDateString,
  reminderTimesOf,
  type Routine,
  weekdays,
} from '../models';
import { currentPeriod, isEveryWeek, isPeriodic, isReminderDay } from '../periods';
import type { ReminderPhone } from './phone';

/** The one notification id the habit timer uses; {@link reminderId} never returns it. */
export const timerNotificationId = 1;

/** One local notification to schedule: for one habit (`habitId`) or for a routine's pending habits (`routineId`). */
export interface PlannedReminder {
  /** Unique within one plan and stable across plans for the same habit or routine, date, time and kind; see {@link reminderId}. */
  id: number;
  habitId?: string;
  routineId?: string;
  /** For a routine reminder: the members it reminds of, those still pending or partial on `date` and not skipped. */
  habitIds?: string[];
  date: LocalDateString;
  /** UTC instant in milliseconds. */
  at: number;
  /** The reminder time on the local wall clock, `HH:mm`. */
  time: string;
  /** True for the follow-up planned `secondReminderMinutes` after the first reminder. */
  second?: boolean;
  /** True for a let-go habit's quiet check-in: no Done action, never a second reminder. */
  letGo?: boolean;
}

/**
 * Which items remind on this device. `local` (no account): the items with the `mobile` channel, each with its second
 * reminder. `account`: the items not excluded for this phone's destination (`phone`, as registered; null while not
 * registered, then nothing), only while it is enabled; the second reminder is left to the server destinations for
 * items with `serverReminders`.
 */
export type ReminderTarget =
  | { mode: 'local' }
  | { mode: 'account'; phone: ReminderPhone | null };

type Remindable = Pick<Habit, 'reminderChannels' | 'reminderExclusions' | 'serverReminders'>;

function remindsHere(item: Remindable, target: ReminderTarget): boolean {
  if (target.mode === 'local') return (item.reminderChannels ?? []).includes('mobile');
  return !!target.phone?.enabled && !(item.reminderExclusions ?? []).includes(target.phone.id);
}

/** Days ahead to schedule, today included, so reminders keep coming for two weeks while the app stays closed. */
export const planDays = 14;
/**
 * Days ahead to schedule a monthly or every-few-weeks habit's own reminders, today included: long enough to reach the next
 * reminder day of a monthly habit or of the next block of an every-4-weeks habit. Habits due every week keep {@link planDays}.
 */
export const periodPlanDays = 35;

/** Whether the habit's next reminder day can lie beyond {@link planDays}: monthly and every-few-weeks habits. */
const hasLongPeriod = (habit: Pick<Habit, 'frequency' | 'periodWeeks'>): boolean =>
  isPeriodic(habit.frequency) && !isEveryWeek(habit);
/** Most notifications kept pending, below Android's limit of 500 alarms per app; the soonest win. */
export const planCap = 400;

const parts = new Map<string, Intl.DateTimeFormat>();

function wallClock(utc: number, timeZone: string): { date: LocalDateString; minutes: number } {
  let format = parts.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    parts.set(timeZone, format);
  }
  const p = Object.fromEntries(
    format.formatToParts(new Date(utc)).map((part) => [part.type, part.value]),
  );
  return {
    date: `${p['year']}-${p['month']}-${p['day']}`,
    minutes: Number(p['hour']) * 60 + Number(p['minute']),
  };
}

/** `id`, or the first one after it that neither 0 nor the habit timer uses. */
function freeId(id: number): number {
  return Math.max(id, timerNotificationId + 1);
}

/**
 * The notification id for one reminder: a positive 31-bit FNV-1a hash of `habit` or `routine`, the id, the local
 * date, the `HH:mm` time and whether it's the second reminder, never {@link timerNotificationId}. The same reminder keeps its id when the plan is
 * rebuilt, so Android replaces it rather than showing it twice.
 */
export function reminderId(
  reminder: Pick<PlannedReminder, 'habitId' | 'routineId' | 'date' | 'time' | 'second'>,
): number {
  const key = `${reminder.habitId !== undefined ? `h${reminder.habitId}` : `r${reminder.routineId}`}|${reminder.date}|${reminder.time}|${reminder.second ? 2 : 1}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  return freeId(hash & 0x7fffffff);
}

/** The local calendar day in `timeZone` at the UTC instant `utc`. */
export function localDate(utc: number, timeZone: string): LocalDateString {
  return wallClock(utc, timeZone).date;
}

/**
 * The UTC instant at which the wall clock in `timeZone` shows `time` on `date`, with Core's rules
 * (`TimeZones.NextOccurrenceUtc`): a time inside a spring-forward gap moves to the first valid local
 * time after the gap; an ambiguous fall-back time uses its first (earlier) occurrence.
 */
export function zonedToUtc(date: LocalDateString, time: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  for (let shift = 0; shift <= 180; shift++) {
    const naive = Date.UTC(y, m - 1, d, hh, mm + shift);
    const target = wallClock(naive, 'UTC');
    const valid = [-halfDay, 0, halfDay]
      .map((around) => naive - offset(naive + around, timeZone))
      .filter((utc) => {
        const wall = wallClock(utc, timeZone);
        return wall.date === target.date && wall.minutes === target.minutes;
      });
    if (valid.length) return Math.min(...valid);
  }
  throw new Error(`No valid local time for ${date} ${time} in ${timeZone}`);
}

const halfDay = 12 * 3_600_000;

function offset(utc: number, timeZone: string): number {
  const wall = wallClock(utc, timeZone);
  const [y, m, d] = wall.date.split('-').map(Number);
  return Date.UTC(y, m - 1, d, 0, wall.minutes) - Math.floor(utc / 60_000) * 60_000;
}

/** True when `date` falls inside the habit's pause. */
export function pausedOn(habit: Pick<Habit, 'pausedFrom' | 'pausedUntil'>, date: LocalDateString): boolean {
  return (
    habit.pausedUntil !== null &&
    date <= habit.pausedUntil &&
    (habit.pausedFrom === null || date >= habit.pausedFrom)
  );
}

/** True when `habit` expects a check-in on `date`: started, not paused, and a scheduled weekday for `weekdays` habits. */
export function scheduledOn(habit: Habit, date: LocalDateString): boolean {
  if (date < habit.startDate || pausedOn(habit, date)) return false;
  return habit.frequency !== 'weekdays' || !!habit.days?.includes(weekdays[weekdayIndex(date)]);
}

function doneToday(habit: Habit, date: LocalDateString): boolean {
  return (
    habit.today.date === date &&
    (habit.today.state === 'done' || habit.today.count >= (habit.timesPerDay ?? 1))
  );
}

/** True when a weekly or monthly habit's period holding `date` is done, as `stats.period` shows it; a later period starts unmet. */
function periodMet(habit: Habit, date: LocalDateString): boolean {
  const period = currentPeriod(habit);
  return (
    !!period &&
    period.done >= period.target &&
    date >= period.from &&
    date <= period.to
  );
}

/**
 * True when a weekly or monthly habit has nothing to be reminded of on `date` (Core `IsPeriodSettledOn`): its period is
 * met ({@link periodMet}) or `date` is not its reminder day.
 */
function periodSettled(habit: Habit, date: LocalDateString): boolean {
  return isPeriodic(habit.frequency) && (!isReminderDay(habit, date) || periodMet(habit, date));
}

/** The local days some habit's `today` entry shows as the account's low day (low days are never in the future). */
function lowDaysOf(habits: Habit[]): Set<LocalDateString> {
  return new Set(habits.filter((habit) => habit.today.state === 'lowday').map((habit) => habit.today.date));
}

/** True when `habit.today` shows `date` as written by a skip (v1.27 `skipped`). */
function skippedOn(habit: Habit, date: LocalDateString): boolean {
  return habit.today.date === date && habit.today.skipped;
}

function pendingOn(habit: Habit, date: LocalDateString): boolean {
  if (habit.today.date === date) return habit.today.state === 'pending' || habit.today.state === 'partial';
  return scheduledOn(habit, date);
}

/**
 * True when a routine member has nothing left to remind of on `date`, as `HabitRules.IsRoutineDone` reads a member: a
 * weekly or monthly habit whose period is met or that isn't on its reminder day ({@link periodSettled}), or `habit.today`
 * shows that day, and it is done, not due (a rest day, paused, a low day, before its start) or skipped.
 */
export function memberSettled(habit: Habit, date: LocalDateString): boolean {
  return (
    periodSettled(habit, date) ||
    (habit.today.date === date && (!pendingOn(habit, date) || skippedOn(habit, date)))
  );
}

/**
 * The routine members a routine reminder on `date` is for (Core `PendingRoutineHabits`), in the order given: pending or
 * partial that day (today from `habit.today`, later days when scheduled), not skipped, and for a weekly or monthly habit
 * on a reminder day of an unmet period.
 */
export function pendingMembers(members: readonly Habit[], date: LocalDateString): Habit[] {
  return members.filter(
    (habit) => pendingOn(habit, date) && !skippedOn(habit, date) && !periodSettled(habit, date),
  );
}

/**
 * True when a reminder for `reminder`'s habit or routine on its `date` has nothing left to remind of, by the plan's
 * rules read from `habit.today` and `stats.period` alone: the habit is done that day, or a weekly or monthly habit's
 * period holding that day is met; every member of the routine is settled that day ({@link memberSettled}, as on the
 * server). Unknown and let-go items are never settled, nor are days `habit.today` doesn't show unless a period habit's
 * `stats.period` or reminder day settles them.
 */
export function settled(
  all: AnyHabit[],
  routines: Routine[],
  reminder: Pick<PlannedReminder, 'habitId' | 'routineId' | 'date'>,
): boolean {
  const habits = buildHabits(all);
  const { date } = reminder;
  if (reminder.habitId !== undefined) {
    const habit = habits.find(({ id }) => id === reminder.habitId);
    return !!habit && (doneToday(habit, date) || periodMet(habit, date));
  }
  const routine = routines.find(({ id }) => id === reminder.routineId);
  const members = routine ? habits.filter((habit) => routine.habitIds.includes(habit.id)) : [];
  return (
    members.length > 0 &&
    members.every((habit) => memberSettled(habit, date))
  );
}

/**
 * The local notifications for the next {@link planDays} local days in `timeZone` (the account's, never the
 * device's), with the bot dispatcher's rules, for the items that remind here by `target` ({@link ReminderTarget}).
 * Habits fire at each of their reminder times on scheduled days only (started, not paused, a listed weekday), not
 * once today is done. Weekly and monthly habits fire only on their reminder days (`isReminderDay`) and not for the rest
 * of their period once `stats.period` is met; a later period starts unmet, and their days reach {@link periodPlanDays}
 * ahead. A routine with a reminder time fires once a day while any member habit is pending ({@link pendingMembers});
 * its members' own reminders are skipped. Instants already past are
 * dropped. With `secondMinutes` above 0 each reminder gets a follow-up (`second`) that many minutes later (in the
 * account mode not for items with `serverReminders`), unless it falls on another local day or the habit's next
 * reminder time that day comes first. Like the server, nothing fires for a habit on a day `habit.today` shows as
 * `skipped` (a count of 0 is not a skip and keeps its reminders). Nothing fires on a low day (from `habit.today`). A let-go habit gets one
 * quiet check-in (`letGo`) at its first reminder time on each day from its start while not paused, low days included,
 * never a second one. Sorted soonest first, capped at {@link planCap}, with ids from {@link reminderId} (a collision moves to the next free id).
 */
export function planReminders(
  all: AnyHabit[],
  timeZone: string,
  now: number,
  routines: Routine[] = [],
  secondMinutes = 0,
  target: ReminderTarget = { mode: 'local' },
): PlannedReminder[] {
  const today = localDate(now, timeZone);
  const habits = buildHabits(all);
  const low = lowDaysOf(habits);
  const planned: Omit<PlannedReminder, 'id'>[] = [];
  const plan = (item: Remindable, reminder: Omit<PlannedReminder, 'id' | 'second'>, nextAt = Infinity) => {
    if (reminder.at > now) planned.push(reminder);
    if (secondMinutes <= 0 || (target.mode === 'account' && item.serverReminders)) return;
    const at = reminder.at + secondMinutes * 60_000;
    if (at > now && at < nextAt && localDate(at, timeZone) === reminder.date)
      planned.push({ ...reminder, at, second: true });
  };
  const overridden = new Set(routines.filter((r) => r.reminderTime).flatMap((r) => r.habitIds));
  for (const habit of habits) {
    const times = reminderTimesOf(habit);
    if (!times.length || !remindsHere(habit, target)) continue;
    if (overridden.has(habit.id)) continue;
    const days = hasLongPeriod(habit) ? periodPlanDays : planDays;
    for (let offset = 0; offset < days; offset++) {
      const date = addDays(today, offset);
      if (low.has(date) || !scheduledOn(habit, date) || doneToday(habit, date) || periodSettled(habit, date)) continue;
      if (skippedOn(habit, date)) continue;
      const instants = times.map((time) => zonedToUtc(date, time, timeZone));
      times.forEach((time, i) => {
        if (i === 0 || instants[i] !== instants[i - 1])
          plan(habit, { habitId: habit.id, date, time, at: instants[i] }, instants[i + 1]);
      });
    }
  }
  for (const habit of all) {
    const time = reminderTimesOf(habit)[0];
    if (!isLetGo(habit) || !time || !remindsHere(habit, target)) continue;
    for (let offset = 0; offset < planDays; offset++) {
      const date = addDays(today, offset);
      const at = zonedToUtc(date, time, timeZone);
      if (date >= habit.startDate && !pausedOn(habit, date) && at > now)
        planned.push({ habitId: habit.id, date, time, at, letGo: true });
    }
  }
  for (const routine of routines) {
    if (!routine.reminderTime || !remindsHere(routine, target)) continue;
    const members = habits.filter((habit) => routine.habitIds.includes(habit.id));
    const days = members.some(hasLongPeriod) ? periodPlanDays : planDays;
    for (let offset = 0; offset < days; offset++) {
      const date = addDays(today, offset);
      const open = pendingMembers(members, date);
      if (low.has(date) || !open.length || (offset >= planDays && !open.some(hasLongPeriod))) continue;
      plan(routine, {
        routineId: routine.id,
        habitIds: open.map(({ id }) => id),
        date,
        time: routine.reminderTime,
        at: zonedToUtc(date, routine.reminderTime, timeZone),
      });
    }
  }
  const used = new Set<number>();
  return planned
    .sort(
      (a, b) =>
        a.at - b.at ||
        compareIds(a.habitId ?? '', b.habitId ?? '') ||
        compareIds(a.routineId ?? '', b.routineId ?? ''),
    )
    .slice(0, planCap)
    .map((reminder) => {
      let id = reminderId(reminder);
      while (used.has(id)) id = freeId((id % 0x7fffffff) + 1);
      used.add(id);
      return { ...reminder, id };
    });
}
