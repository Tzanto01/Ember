import { addDays, daysBetween, fromParts, startOfWeek, toParts, weekdayIndex } from './local-date';
import type { Frequency, Habit, LocalDateString, PeriodStats } from './models';

/**
 * The schedule fields the period rules read, from a habit as the API sends it (`periodWeeks` 1 for every week) or as the
 * device stores it (`periodWeeks` missing or null for every week).
 */
export interface PeriodSchedule {
  frequency: Frequency;
  periodWeeks?: number | null;
  reminderDay?: number | null;
}

/** The first and last day of one period, both included. */
export interface Period {
  from: LocalDateString;
  to: LocalDateString;
}

/** Check-ins per week a weekly habit due every week needs when it has no target (Core `HabitRules.DefaultWeeklyTarget`). */
export const defaultWeeklyTarget = 3;

/** Whether habits of `frequency` are done once per period instead of every scheduled day: weekly and monthly ones (Core `IsPeriodic`). */
export function isPeriodic(frequency: Frequency | null): boolean {
  return frequency === 'weekly' || frequency === 'monthly';
}

/** The weeks per period of a weekly habit due every 2 to 4 weeks, null for any other habit. */
export function periodWeeksOf(habit: PeriodSchedule): number | null {
  const weeks = habit.periodWeeks ?? 1;
  return habit.frequency === 'weekly' && weeks >= 2 ? weeks : null;
}

/** Whether the habit is weekly and due every week (Core `IsEveryWeek`). */
export function isEveryWeek(habit: PeriodSchedule): boolean {
  return habit.frequency === 'weekly' && periodWeeksOf(habit) === null;
}

/** Completed check-ins a periodic habit needs per period: its weekly target when due every week, else one (Core `PeriodTarget`). */
export function periodTarget(habit: PeriodSchedule & { weeklyTarget: number | null }): number {
  return isEveryWeek(habit) ? (habit.weeklyTarget ?? defaultWeeklyTarget) : 1;
}

/** The last day of the month holding `date`. */
function monthEnd(date: LocalDateString): LocalDateString {
  const { year, month } = toParts(date);
  return fromParts(year, month + 1, 0);
}

/**
 * The period holding `date` (Core `PeriodOf`): the calendar month for a monthly habit; for an every-few-weeks habit the
 * block of 7 x N days counted forwards and backwards from the week of `anchor` (any day of any of its blocks: the stored
 * period anchor, or `stats.period.from` of a habit from the API); else the Monday-to-Sunday week.
 */
export function periodOf(
  habit: PeriodSchedule,
  date: LocalDateString,
  anchor: LocalDateString | null,
): Period {
  if (habit.frequency === 'monthly') return { from: `${date.slice(0, 8)}01`, to: monthEnd(date) };
  const weeks = periodWeeksOf(habit);
  if (weeks === null || anchor === null) {
    const monday = startOfWeek(date);
    return { from: monday, to: addDays(monday, 6) };
  }
  const length = 7 * weeks;
  const into = ((daysBetween(startOfWeek(anchor), date) % length) + length) % length;
  const from = addDays(date, -into);
  return { from, to: addDays(from, length - 1) };
}

/**
 * Whether a reminder of the habit is for `date` (Core `IsReminderDay`). Always for a habit that isn't periodic. Weekly
 * due every week: on its `reminderDay` weekday (1 Monday to 7 Sunday), or every day without one. Every few weeks: on its
 * reminder weekday, Monday without one, in each week of the period. Monthly: on its reminder day of the month (the 1st
 * without one), the month's last day when the month is shorter.
 */
export function isReminderDay(habit: PeriodSchedule, date: LocalDateString): boolean {
  if (!isPeriodic(habit.frequency)) return true;
  const day = habit.reminderDay ?? null;
  if (habit.frequency === 'monthly')
    return toParts(date).day === Math.min(day ?? 1, toParts(monthEnd(date)).day);
  const weekday = weekdayIndex(date) + 1;
  return isEveryWeek(habit) ? day === null || weekday === day : weekday === (day ?? 1);
}

/**
 * A weekly or monthly habit's period holding its `today`, from `stats.period`; a weekly habit saved before v1.44 has
 * only `stats.week`, read as its Monday-to-Sunday week. Null for other habits.
 */
export function currentPeriod(
  habit: Pick<Habit, 'frequency' | 'stats' | 'today'>,
): PeriodStats | null {
  if (!isPeriodic(habit.frequency)) return null;
  if (habit.stats.period) return habit.stats.period;
  const week = habit.stats.week;
  if (habit.frequency !== 'weekly' || !week) return null;
  const from = startOfWeek(habit.today.date);
  return { from, to: addDays(from, 6), ...week };
}

/** The first day after `period`: where a done period's habit is back for today. */
export function nextPeriodStart(period: Period): LocalDateString {
  return addDays(period.to, 1);
}
