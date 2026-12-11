import { isOffday } from '@/lib/calendar';
import { isPausedOn } from '@/components/history/kept-days';
import { addDays, daysBetween, isLocalDate, startOfWeek } from '@/lib/local-date';
import type { DayEntry, Habit, LetGoHabit, LocalDateString, SlipDay } from '@/lib/models';

/** The longest export, in days; one `getDays` call serves at most this many. */
export const maxExportDays = 366;

/** Check-ins per week a weekly habit needs when it has no target (Core `HabitRules.DefaultWeeklyTarget`). */
const defaultWeeklyTarget = 3;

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

export interface LetGoReport extends ReportBase {
  kind: 'letGo';
  /** Days without a slip, paused days left out. */
  free: number;
  slipDays: number;
  paused: number;
  slipDates: LocalDateString[];
}

/** One habit's summary. A new habit shape adds a case here and one in the report component. */
export type HabitReport = DailyReport | WeeklyReport | LetGoReport;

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

function weeklyReport(
  habit: Habit,
  days: readonly DayEntry[],
  span: ExportRange | null,
): WeeklyReport {
  const target = habit.weeklyTarget ?? defaultWeeklyTarget;
  const base = { kind: 'weekly', habitId: habit.id, name: habit.name, span, target } as const;
  const byDate = new Map(days.map((day) => [day.date, day]));
  const weeks: WeekRow[] = [];
  if (!span) return { ...base, weeksCounted: 0, weeksMet: 0, checkIns: 0, weeks };
  let checkIns = 0;
  for (let monday = startOfWeek(span.from); monday <= span.to; monday = addDays(monday, 7)) {
    const week = datesOf({ from: monday, to: addDays(monday, 6) }).filter(
      (date) => date >= span.from && date <= span.to,
    );
    const done = week.filter((date) => checkedIn(byDate.get(date))).length;
    checkIns += done;
    const full = week.length === 7;
    const paused = week.some((date) => byDate.get(date)?.state === 'paused');
    weeks.push({
      from: monday,
      checkIns: done,
      status: !full ? 'part' : paused ? 'paused' : done >= target ? 'met' : 'notMet',
    });
  }
  const counted = weeks.filter((week) => week.status === 'met' || week.status === 'notMet');
  return {
    ...base,
    weeksCounted: counted.length,
    weeksMet: counted.filter((week) => week.status === 'met').length,
    checkIns,
    weeks,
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
 * `checkedInElsewhere`, never to `done`, `partial` or `planned`. Weekly habits count full Monday to Sunday weeks, without paused ones.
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
    return entry.habit.frequency === 'weekly'
      ? weeklyReport(entry.habit, entry.days, span)
      : dailyReport(entry.habit, entry.days, span, today);
  });
}
