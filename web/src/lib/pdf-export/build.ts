import { isOffday } from '@/lib/calendar';
import { isPausedOn } from '@/components/history/kept-days';
import { addDays, daysBetween, isLocalDate } from '@/lib/local-date';
import type { DayEntry, Habit, LetGoHabit, LocalDateString, SlipDay } from '@/lib/models';
import {
  currentPeriod,
  isEveryWeek,
  isPeriodic,
  type Period,
  periodOf,
  periodTarget,
  periodWeeksOf,
} from '@/lib/periods';

/** The longest export, in days; one `getDays` call serves at most this many. */
export const maxExportDays = 366;

export interface ExportRange {
  from: LocalDateString;
  to: LocalDateString;
}

/** The days an export covers, both ends included. */
export function rangeDays(range: ExportRange): number {
  return daysBetween(range.from, range.to) + 1;
}

/** The range choices the form offers; a custom range holds what was typed. */
export type RangeChoice =
  { preset: 'last30' | 'last90' } | { preset: 'custom'; from: string; to: string };

/** Why a custom range can't be exported: a date missing or invalid, the end before the start, the end after today, or more than {@link maxExportDays}. */
export type RangeProblem = 'missing' | 'order' | 'future' | 'tooLong';

/** The days a choice covers on the user's local `today`, or what is wrong with it. */
export function resolveRange(
  choice: RangeChoice,
  today: LocalDateString,
): ExportRange | RangeProblem {
  if (choice.preset !== 'custom')
    return { from: addDays(today, choice.preset === 'last30' ? -29 : -89), to: today };
  const { from, to } = choice;
  if (!isLocalDate(from) || !isLocalDate(to)) return 'missing';
  if (from > to) return 'order';
  if (to > today) return 'future';
  return rangeDays({ from, to }) > maxExportDays ? 'tooLong' : { from, to };
}

/** What one habit's data was fetched as: a build habit with its days, a let-go habit with its slips. */
export type HabitData =
  { habit: Habit; days: readonly DayEntry[] } | { habit: LetGoHabit; slips: readonly SlipDay[] };

/**
 * What one day of a daily or set-weekday habit was, for the table. `paused` and `rest` are days without any check-in;
 * `open` is today or yesterday without one yet, never counted as missed.
 */
export type DayOutcome =
  'done' | 'partial' | 'low' | 'skipped' | 'notLogged' | 'open' | 'paused' | 'rest';

/** Why a day was outside the plan; a check-in on such a day still counts as taken. */
export type DayKind = 'planned' | 'low' | 'paused' | 'rest';

export interface DayRow {
  date: LocalDateString;
  outcome: DayOutcome;
  kind: DayKind;
  /** Check-ins that day, 0 to `timesPerDay`. */
  count: number;
}

/** Counts over a daily or set-weekday habit's days from its start to the end of the range. */
export interface DailyCounts {
  /** Days it was scheduled on and not paused, without the still open ones. */
  planned: number;
  /** Planned days it was done on. */
  done: number;
  /** Planned days with some check-ins, not all. */
  partial: number;
  /** Planned days marked not done. */
  skipped: number;
  /** Planned days with nothing logged, closed. */
  notLogged: number;
  /** Planned days that were low days, whether or not anything was logged. */
  lowDays: number;
  /** Days paused. */
  paused: number;
  /** Days outside a set-weekday schedule that were not paused. */
  rest: number;
  /** Days with a check-in, whole or partial, on a paused or rest day. */
  checkedInElsewhere: number;
}

export interface WeekRow {
  /** The Monday. */
  from: LocalDateString;
  checkIns: number;
  /** `part`: cut by the range, the habit's start or today. `paused`: a full week with a paused day. Both stay out of the weeks counted. */
  status: 'met' | 'notMet' | 'part' | 'paused';
}

interface ReportBase {
  habitId: string;
  name: string;
  /** The days it covers: the range from the habit's start, up to today. Null when the habit starts after the range. */
  span: ExportRange | null;
}

export interface DailyReport extends ReportBase {
  kind: 'daily';
  timesPerDay: number;
  counts: DailyCounts;
  rows: DayRow[];
}

export interface WeeklyReport extends ReportBase {
  kind: 'weekly';
  target: number;
  /** Full weeks it was not paused in. */
  weeksCounted: number;
  weeksMet: number;
  checkIns: number;
  weeks: WeekRow[];
}

/** One period of a monthly or every-few-weeks habit, both ends included. */
export interface PeriodRow {
  from: LocalDateString;
  to: LocalDateString;
  checkIns: number;
  /**
   * `met`: it has a check-in, paused days or not. `part`: cut by the range, the habit's start or today. `paused`: a full
   * period without a check-in that has a paused day. `part` and `paused` stay out of the periods counted.
   */
  status: 'met' | 'notMet' | 'part' | 'paused';
}

/** A habit due once a month (`periodWeeks` null) or once every 2 to 4 weeks (`periodWeeks`): its periods met. */
export interface PeriodReport extends ReportBase {
  kind: 'period';
  frequency: 'monthly' | 'weekly';
  /** 2 to 4 for a weekly habit, null for a monthly one. */
  periodWeeks: number | null;
  /** Full periods counted (see {@link PeriodRow}). */
  periodsCounted: number;
  periodsMet: number;
  checkIns: number;
  periods: PeriodRow[];
}

export interface LetGoReport extends ReportBase {
  kind: 'letGo';
  /** Days without a slip, paused days left out. */
  free: number;
  slipDays: number;
  paused: number;
  slipDates: LocalDateString[];
}

/** One habit's summary. A new habit shape adds a case here and one in the report component. */
export type HabitReport = DailyReport | WeeklyReport | PeriodReport | LetGoReport;

export function exportSpan(
  habit: { startDate: LocalDateString },
  range: ExportRange,
  today: LocalDateString,
): ExportRange | null {
  const from = habit.startDate > range.from ? habit.startDate : range.from;
  const to = range.to < today ? range.to : today;
  return from <= to ? { from, to } : null;
}

function datesOf(span: ExportRange): LocalDateString[] {
  return Array.from({ length: rangeDays(span) }, (_, i) => addDays(span.from, i));
}

const checkedIn = (entry: DayEntry | undefined) => entry?.completed === true;

function dailyReport(
  habit: Habit,
  days: readonly DayEntry[],
  span: ExportRange | null,
  today: LocalDateString,
): DailyReport {
  const base = {
    kind: 'daily',
    habitId: habit.id,
    name: habit.name,
    span,
    timesPerDay: habit.timesPerDay,
  } as const;
  const counts: DailyCounts = {
    planned: 0,
    done: 0,
    partial: 0,
    skipped: 0,
    notLogged: 0,
    lowDays: 0,
    paused: 0,
    rest: 0,
    checkedInElsewhere: 0,
  };
  const rows: DayRow[] = [];
  const byDate = new Map(days.map((day) => [day.date, day]));
  for (const date of span ? datesOf(span) : []) {
    const entry = byDate.get(date);
    const state = entry?.state ?? (date === today ? 'pending' : 'notdone');
    const count = entry?.count ?? 0;
    const done = checkedIn(entry);
    const partial = !done && count > 0;
    const paused = state === 'paused';
    const rest = !paused && isOffday(habit, date);
    if (paused) counts.paused++;
    if (rest) counts.rest++;
    if (paused || rest) {
      const kind = paused ? 'paused' : 'rest';
      if (done || partial) counts.checkedInElsewhere++;
      rows.push({ date, kind, count, outcome: done ? 'done' : partial ? 'partial' : kind });
      continue;
    }
    const low = state === 'lowday';
    if (low) counts.lowDays++;
    const outcome: DayOutcome = done
      ? 'done'
      : partial
        ? 'partial'
        : low
          ? 'low'
          : entry?.skipped
            ? 'skipped'
            : state === 'pending'
              ? 'open'
              : 'notLogged';
    rows.push({ date, kind: low ? 'low' : 'planned', count, outcome });
    if (outcome === 'open') continue;
    counts.planned++;
    if (outcome === 'done') counts.done++;
    else if (outcome === 'partial') counts.partial++;
    else if (outcome === 'skipped') counts.skipped++;
    else if (outcome === 'notLogged') counts.notLogged++;
  }
  return { ...base, counts, rows };
}

/**
 * The periods (`periodOn` of a day) overlapping `span`, each with its check-ins inside the span and its status: `part`
 * when the span cuts it, else `paused` with a paused day, else met when it reaches `target`. With `metOverPause` a met
 * period stays met with a paused day.
 */
function periodRows(
  days: readonly DayEntry[],
  span: ExportRange,
  periodOn: (date: LocalDateString) => Period,
  target: number,
  metOverPause: boolean,
): PeriodRow[] {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const rows: PeriodRow[] = [];
  for (let start = periodOn(span.from).from; start <= span.to;) {
    const { from, to } = periodOn(start);
    const dates = datesOf({ from, to }).filter((date) => date >= span.from && date <= span.to);
    const done = dates.filter((date) => checkedIn(byDate.get(date))).length;
    const paused = dates.some((date) => byDate.get(date)?.state === 'paused');
    const met = done >= target;
    rows.push({
      from,
      to,
      checkIns: done,
      status:
        dates.length < rangeDays({ from, to })
          ? 'part'
          : met && metOverPause
            ? 'met'
            : paused
              ? 'paused'
              : met
                ? 'met'
                : 'notMet',
    });
    start = addDays(to, 1);
  }
  return rows;
}

const counted = (rows: readonly PeriodRow[]) =>
  rows.filter((row) => row.status === 'met' || row.status === 'notMet');

function weeklyReport(
  habit: Habit,
  days: readonly DayEntry[],
  span: ExportRange | null,
): WeeklyReport {
  const target = periodTarget(habit);
  const base = { kind: 'weekly', habitId: habit.id, name: habit.name, span, target } as const;
  if (!span) return { ...base, weeksCounted: 0, weeksMet: 0, checkIns: 0, weeks: [] };
  const rows = periodRows(days, span, (date) => periodOf(habit, date, null), target, false);
  return {
    ...base,
    weeksCounted: counted(rows).length,
    weeksMet: counted(rows).filter((week) => week.status === 'met').length,
    checkIns: rows.reduce((sum, week) => sum + week.checkIns, 0),
    weeks: rows.map(({ from, checkIns, status }) => ({ from, checkIns, status })),
  };
}

function periodReport(
  habit: Habit,
  days: readonly DayEntry[],
  span: ExportRange | null,
): PeriodReport {
  const base = {
    kind: 'period',
    habitId: habit.id,
    name: habit.name,
    span,
    frequency: habit.frequency === 'monthly' ? 'monthly' : 'weekly',
    periodWeeks: periodWeeksOf(habit),
  } as const;
  if (!span) return { ...base, periodsCounted: 0, periodsMet: 0, checkIns: 0, periods: [] };
  const anchor = currentPeriod(habit)?.from ?? null;
  const periods = periodRows(
    days,
    span,
    (date) => periodOf(habit, date, anchor),
    periodTarget(habit),
    true,
  );
  return {
    ...base,
    periodsCounted: counted(periods).length,
    periodsMet: counted(periods).filter((period) => period.status === 'met').length,
    checkIns: periods.reduce((sum, period) => sum + period.checkIns, 0),
    periods,
  };
}

function letGoReport(
  habit: LetGoHabit,
  slips: readonly SlipDay[],
  span: ExportRange | null,
): LetGoReport {
  const slipped = new Set(slips.filter((slip) => slip.count > 0).map((slip) => slip.date));
  const dates = span ? datesOf(span) : [];
  const slipDates = dates.filter((date) => slipped.has(date));
  const paused = dates.filter((date) => !slipped.has(date) && isPausedOn(habit, date)).length;
  return {
    kind: 'letGo',
    habitId: habit.id,
    name: habit.name,
    span,
    free: dates.length - slipDates.length - paused,
    slipDays: slipDates.length,
    paused,
    slipDates,
  };
}

/**
 * The summary of each habit over `range`, in the order given, counted from its start to the earlier of the range's end and `today`.
 *
 * Daily and set-weekday habits: a day is planned when the habit is scheduled and not paused; a day still open (today and
 * yesterday without a check-in) is left out. A check-in always counts as taken, on a low, paused or rest day too, because the
 * day's `state` hides it there (paused wins over low wins over done); a check-in on a paused or rest day adds to
 * `checkedInElsewhere`, never to `done`, `partial` or `planned`. Weekly habits due every week count full Monday to Sunday weeks,
 * without paused ones. Monthly and every-few-weeks habits count full periods: met with a check-in on any day, paused or
 * not; one without a check-in and with a paused day stays out.
 * Let-go habits count days without a slip, paused days neither. Notes, moods, streaks and pill slot names are never read.
 */
export function buildExport(
  entries: readonly HabitData[],
  range: ExportRange,
  today: LocalDateString,
): HabitReport[] {
  return entries.map((entry) => {
    const span = exportSpan(entry.habit, range, today);
    if ('slips' in entry) return letGoReport(entry.habit, entry.slips, span);
    if (isEveryWeek(entry.habit)) return weeklyReport(entry.habit, entry.days, span);
    return isPeriodic(entry.habit.frequency)
      ? periodReport(entry.habit, entry.days, span)
      : dailyReport(entry.habit, entry.days, span, today);
  });
}
