import { describe, expect, it } from 'vitest';
import type { DayEntry, Weekday } from '@/lib/models';
import { habit, letGoHabit } from '@/test/test-support';
import {
  buildExport,
  type DailyReport,
  type LetGoReport,
  type PeriodReport,
  resolveRange,
  type WeeklyReport,
} from './build';

const entry = (date: string, over: Partial<DayEntry> = {}): DayEntry => ({
  date,
  state: 'done',
  completed: true,
  count: 1,
  skipped: false,
  ...over,
});

const novemberDay = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;

describe('buildExport, daily habits', () => {
  const medication = { ...habit, name: 'Medication', timesPerDay: 2 };
  const range = { from: '2026-11-03', to: '2026-11-30' };
  const today = '2026-11-30';

  function twentyEightDays(): DayEntry[] {
    const days = new Map(
      Array.from(
        { length: 28 },
        (_, i) => [novemberDay(3 + i), entry(novemberDay(3 + i), { count: 2 })] as const,
      ),
    );
    const set = (day: number, over: Partial<DayEntry>) =>
      days.set(
        novemberDay(day),
        entry(novemberDay(day), { count: 0, completed: null, state: 'notdone', ...over }),
      );
    set(5, { state: 'partial', count: 1 });
    set(6, { state: 'partial', count: 1 });
    set(7, { completed: false, skipped: true });
    set(8, {});
    set(9, { state: 'lowday', completed: true, count: 2 });
    set(10, { state: 'lowday' });
    set(11, { state: 'paused', completed: true, count: 2 });
    set(12, { state: 'paused' });
    set(30, { state: 'pending' });
    return [...days.values()];
  }

  it('counts a dose taken on a low or paused day as taken, and keeps paused days out of the planned days', () => {
    const [report] = buildExport(
      [{ habit: medication, days: twentyEightDays() }],
      range,
      today,
    ) as [DailyReport];

    expect(report.counts).toEqual({
      planned: 25,
      done: 20,
      partial: 2,
      skipped: 1,
      notLogged: 1,
      lowDays: 2,
      paused: 2,
      rest: 0,
      checkedInElsewhere: 1,
    });
    const outcomes = Object.fromEntries(
      report.rows.map((row) => [row.date, `${row.outcome}/${row.kind}`]),
    );
    expect(outcomes).toMatchObject({
      '2026-11-05': 'partial/planned',
      '2026-11-07': 'skipped/planned',
      '2026-11-08': 'notLogged/planned',
      '2026-11-09': 'done/low',
      '2026-11-10': 'low/low',
      '2026-11-11': 'done/paused',
      '2026-11-12': 'paused/paused',
      '2026-11-30': 'open/planned',
    });
  });

  it("leaves a set-weekday habit's rest days out of the planned days but counts a dose taken on one", () => {
    const weekdays = {
      ...habit,
      frequency: 'weekdays' as const,
      days: ['mon', 'tue', 'wed', 'thu', 'fri'] as Weekday[],
    };
    const days = [
      entry('2026-11-02'),
      entry('2026-11-07'),
      entry('2026-11-08', { state: 'offday', completed: null, count: 0 }),
    ];

    const [report] = buildExport(
      [{ habit: weekdays, days }],
      { from: '2026-11-02', to: '2026-11-08' },
      '2026-11-08',
    ) as [DailyReport];

    expect(report.counts).toMatchObject({
      planned: 5,
      done: 1,
      rest: 2,
      checkedInElsewhere: 1,
      notLogged: 4,
    });
    expect(report.rows.slice(-2).map((row) => row.outcome)).toEqual(['done', 'rest']);
  });

  it('counts a partial dose on a paused day as checked in elsewhere, not as partial or planned', () => {
    const days = [entry('2026-11-02', { state: 'paused', completed: null, count: 1 })];

    const [report] = buildExport(
      [{ habit: { ...habit, timesPerDay: 2 }, days }],
      { from: '2026-11-02', to: '2026-11-02' },
      '2026-11-10',
    ) as [DailyReport];

    expect(report.counts).toMatchObject({
      planned: 0,
      partial: 0,
      paused: 1,
      checkedInElsewhere: 1,
    });
    expect(report.rows).toEqual([
      { date: '2026-11-02', outcome: 'partial', kind: 'paused', count: 1 },
    ]);
  });

  it("starts at the habit's start and stops at today", () => {
    const young = { ...habit, startDate: '2026-11-08' };

    const [report] = buildExport(
      [
        {
          habit: young,
          days: [
            entry('2026-11-08'),
            entry('2026-11-09', { state: 'pending', completed: null, count: 0 }),
          ],
        },
      ],
      { from: '2026-11-01', to: '2026-11-10' },
      '2026-11-09',
    ) as [DailyReport];

    expect(report.span).toEqual({ from: '2026-11-08', to: '2026-11-09' });
    expect(report.counts).toMatchObject({ planned: 1, done: 1 });
  });

  it('reports no days for a habit that starts after the range', () => {
    const [report] = buildExport(
      [{ habit: { ...habit, startDate: '2026-12-01' }, days: [] }],
      { from: '2026-11-01', to: '2026-11-10' },
      '2026-12-05',
    ) as [DailyReport];

    expect(report.span).toBeNull();
    expect(report.rows).toEqual([]);
    expect(report.counts.planned).toBe(0);
  });
});

describe('buildExport, weekly habits', () => {
  const weekly = {
    ...habit,
    frequency: 'weekly' as const,
    weeklyTarget: 3,
    startDate: '2026-10-01',
  };
  const done = (date: string) => entry(date);
  const days = [
    ...['2026-10-12', '2026-10-14', '2026-10-16'].map(done),
    ...['2026-10-19', '2026-10-21'].map(done),
    ...['2026-10-26', '2026-10-27', '2026-10-28'].map(done),
    entry('2026-10-29', { state: 'paused', completed: null, count: 0 }),
    done('2026-11-03'),
  ];

  it('counts full weeks only, without paused ones, and every check-in', () => {
    const [report] = buildExport(
      [{ habit: weekly, days }],
      { from: '2026-10-12', to: '2026-11-05' },
      '2026-11-05',
    ) as [WeeklyReport];

    expect(report.weeks.map((week) => [week.from, week.checkIns, week.status])).toEqual([
      ['2026-10-12', 3, 'met'],
      ['2026-10-19', 2, 'notMet'],
      ['2026-10-26', 3, 'paused'],
      ['2026-11-02', 1, 'part'],
    ]);
    expect(report).toMatchObject({ weeksCounted: 2, weeksMet: 1, checkIns: 9, target: 3 });
  });

  it('calls a week cut by the start of the range a part week', () => {
    const [report] = buildExport(
      [{ habit: weekly, days }],
      { from: '2026-10-14', to: '2026-10-25' },
      '2026-11-05',
    ) as [WeeklyReport];

    expect(report.weeks.map((week) => week.status)).toEqual(['part', 'notMet']);
    expect(report.weeksCounted).toBe(1);
  });

  it('uses 3 when the habit has no target', () => {
    const [report] = buildExport(
      [{ habit: { ...weekly, weeklyTarget: null }, days }],
      { from: '2026-10-12', to: '2026-10-18' },
      '2026-11-05',
    ) as [WeeklyReport];

    expect(report).toMatchObject({ target: 3, weeksMet: 1 });
  });
});

describe('buildExport, monthly and every-few-weeks habits', () => {
  const period = (from: string, to: string) => ({
    ...habit.stats,
    streak: null,
    graceUsed: null,
    bestStreak: null,
    period: { from, to, done: 0, target: 1 },
  });
  const paused = (date: string) => entry(date, { state: 'paused', completed: null, count: 0 });

  it('counts full calendar months: met by one check-in even in a pause, a paused month without one left out', () => {
    const monthly = {
      ...habit,
      frequency: 'monthly' as const,
      startDate: '2026-06-01',
      stats: period('2026-11-01', '2026-11-30'),
    };
    const days = [
      entry('2026-07-20', { state: 'paused' }),
      paused('2026-07-21'),
      paused('2026-09-10'),
      entry('2026-11-02'),
    ];

    const [report] = buildExport(
      [{ habit: monthly, days }],
      { from: '2026-06-15', to: '2026-11-05' },
      '2026-11-05',
    ) as [PeriodReport];

    expect(report.periods.map((p) => [p.from, p.to, p.checkIns, p.status])).toEqual([
      ['2026-06-01', '2026-06-30', 0, 'part'],
      ['2026-07-01', '2026-07-31', 1, 'met'],
      ['2026-08-01', '2026-08-31', 0, 'notMet'],
      ['2026-09-01', '2026-09-30', 0, 'paused'],
      ['2026-10-01', '2026-10-31', 0, 'notMet'],
      ['2026-11-01', '2026-11-30', 1, 'part'],
    ]);
    expect(report).toMatchObject({
      kind: 'period',
      frequency: 'monthly',
      periodWeeks: null,
      periodsCounted: 3,
      periodsMet: 1,
      checkIns: 2,
    });
  });

  it('tiles every-few-weeks periods from the current period, also before it', () => {
    const triweekly = {
      ...habit,
      frequency: 'weekly' as const,
      periodWeeks: 3,
      startDate: '2026-09-01',
      stats: period('2026-10-26', '2026-11-15'),
    };

    const [report] = buildExport(
      [{ habit: triweekly, days: [entry('2026-10-08')] }],
      { from: '2026-09-14', to: '2026-11-05' },
      '2026-11-05',
    ) as [PeriodReport];

    expect(report.periods.map((p) => [p.from, p.to, p.status])).toEqual([
      ['2026-09-14', '2026-10-04', 'notMet'],
      ['2026-10-05', '2026-10-25', 'met'],
      ['2026-10-26', '2026-11-15', 'part'],
    ]);
    expect(report).toMatchObject({
      frequency: 'weekly',
      periodWeeks: 3,
      periodsCounted: 2,
      periodsMet: 1,
    });
  });
});

describe('buildExport, let-go habits', () => {
  it('counts days without a slip, with a slip winning over a pause and paused days counting as neither', () => {
    const coffee = {
      ...letGoHabit,
      startDate: '2026-10-01',
      pausedFrom: '2026-11-05',
      pausedUntil: '2026-11-07',
    };
    const slips = [
      { date: '2026-11-03', count: 2, reasons: [] },
      { date: '2026-11-07', count: 1, reasons: [] },
    ];

    const [report] = buildExport(
      [{ habit: coffee, slips }],
      { from: '2026-11-01', to: '2026-11-10' },
      '2026-11-10',
    ) as [LetGoReport];

    expect(report).toMatchObject({
      free: 6,
      slipDays: 2,
      paused: 2,
      slipDates: ['2026-11-03', '2026-11-07'],
    });
  });

  it('never carries a slip reason into the report', () => {
    const slips = [{ date: '2026-11-03', count: 1, reasons: ['stressed' as const] }];

    const [report] = buildExport(
      [{ habit: letGoHabit, slips }],
      { from: '2026-11-01', to: '2026-11-10' },
      '2026-11-10',
    );

    expect(JSON.stringify(report)).not.toContain('stressed');
  });
});

describe('resolveRange', () => {
  const today = '2026-11-30';

  it('ends the presets today', () => {
    expect(resolveRange({ preset: 'last30' }, today)).toEqual({ from: '2026-11-01', to: today });
    expect(resolveRange({ preset: 'last90' }, today)).toEqual({ from: '2026-09-02', to: today });
  });

  it.each([
    ['missing', { from: '', to: '2026-11-10' }],
    ['missing', { from: '2026-02-31', to: '2026-11-10' }],
    ['order', { from: '2026-11-10', to: '2026-11-09' }],
    ['future', { from: '2026-11-10', to: '2026-12-01' }],
    ['tooLong', { from: '2025-11-29', to: today }],
  ])('rejects a custom range as %s', (problem, dates) => {
    expect(resolveRange({ preset: 'custom', ...dates }, today)).toBe(problem);
  });

  it('accepts exactly 366 days', () => {
    expect(resolveRange({ preset: 'custom', from: '2025-11-30', to: today }, today)).toEqual({
      from: '2025-11-30',
      to: today,
    });
  });
});

describe('buildExport', () => {
  it('keeps the order of the habits it is given', () => {
    const reports = buildExport(
      [
        { habit: { ...letGoHabit, name: 'Second' }, slips: [] },
        { habit: { ...habit, name: 'First' }, days: [] },
      ],
      { from: '2026-11-01', to: '2026-11-02' },
      '2026-11-02',
    );

    expect(reports.map((report) => report.name)).toEqual(['Second', 'First']);
  });
});
