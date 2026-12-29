import { describe, expect, it } from 'vitest';
import type { AnyHabit, Habit, Routine } from './models';
import { habit, letGoHabit, uid } from '@/test/test-support';
import { moveKey, openYesterday, orderAfterMove, planToday, routineOrderAfterMove, widgetDay } from './today-plan';

const date = '2026-11-01';

/** The test number a {@link uid} was made from. */
const num = (id: string) => Number(id.slice(-12));

function make(n: number, name: string, change: Partial<Habit> = {}): Habit {
  return { ...habit, id: uid(n), name, ...change };
}

const weekly = (id: number, done: number, target: number, count: number) =>
  make(id, `Swim ${id}`, {
    frequency: 'weekly',
    weeklyTarget: target,
    today: {
      date,
      state: count > 0 ? 'done' : 'pending',
      completed: count > 0 ? true : null,
      count,
      skipped: false,
    },
    periodWeeks: 1,
    stats: { ...habit.stats, week: { done, target }, period: { from: '2026-10-26', to: date, done, target } },
  });

/** A once-a-period habit (target 1) with `done` check-ins in its period `from`..`to` and `count` today. */
const periodic = (id: number, change: Partial<Habit>, from: string, to: string, done: number, count = 0) =>
  make(id, `Chore ${id}`, {
    ...change,
    today: { date, state: count > 0 ? 'done' : 'pending', completed: count > 0 ? true : null, count, skipped: false },
    stats: { ...habit.stats, period: { from, to, done, target: 1 } },
  });

const routine = (n: number, members: (number | string)[], reminderTime: string | null = null): Routine => ({
  id: uid(n),
  name: `Routine ${n}`,
  reminderTime,
  reminderChannels: [],
  habitIds: members.map((m) => (typeof m === 'number' ? uid(m) : m)),
  reminderExclusions: [],
  serverReminders: false,
});

const topKeys = (habits: Habit[], routines: Routine[] = [], order: string[] | null = null) =>
  planToday(habits, routines, order, date).today.map((item) => item.key);
const laterKeys = (habits: Habit[], routines: Routine[] = []) =>
  planToday(habits, routines, null, date).notToday.map((item) => item.key);

describe('planToday sections', () => {
  it('keeps a daily habit for today whether it is open, done or on a low day', () => {
    const states = (['pending', 'done', 'lowday', 'partial'] as const).map((state, i) =>
      make(i + 1, `H${i}`, {
        today: { date, state, completed: null, count: state === 'pending' ? 0 : 1, skipped: false },
      }),
    );
    expect(topKeys(states)).toEqual([`h:${uid(1)}`, `h:${uid(2)}`, `h:${uid(3)}`, `h:${uid(4)}`]);
    expect(laterKeys(states)).toEqual([]);
  });

  it('keeps a weekly habit for today through its target-reaching check-in and moves it down once the target was met before today', () => {
    const open = weekly(1, 1, 2, 0);
    const reachedToday = weekly(2, 2, 2, 1);
    const metBefore = weekly(3, 2, 2, 0);
    const metBeforeAndCheckedInAgain = weekly(4, 3, 2, 1);

    const plan = planToday(
      [open, reachedToday, metBefore, metBeforeAndCheckedInAgain],
      [],
      null,
      date,
    );

    expect(plan.today.map((i) => i.key)).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);
    expect(plan.notToday).toEqual([
      { key: `h:${uid(3)}`, habit: metBefore, reason: 'doneForPeriod', backOn: '2026-11-02' },
      { key: `h:${uid(4)}`, habit: metBeforeAndCheckedInAgain, reason: 'doneForPeriod', backOn: '2026-11-02' },
    ]);
  });

  it('keeps a monthly or every-few-weeks habit for today until its period is done, then says when it is back', () => {
    const monthlyOpen = periodic(1, { frequency: 'monthly' }, '2026-11-01', '2026-11-30', 0);
    const monthlyDoneToday = periodic(2, { frequency: 'monthly' }, '2026-11-01', '2026-11-30', 1, 1);
    const biweeklyDone = periodic(3, { frequency: 'weekly', periodWeeks: 2 }, '2026-10-26', '2026-11-08', 1);
    const monthlyDone = periodic(4, { frequency: 'monthly' }, '2026-11-01', '2026-11-30', 1);

    const plan = planToday([monthlyOpen, monthlyDoneToday, biweeklyDone, monthlyDone], [], null, date);

    expect(plan.today.map((i) => i.key)).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);
    expect(plan.notToday.map(({ key, reason, backOn }) => ({ key, reason, backOn }))).toEqual([
      { key: `h:${uid(3)}`, reason: 'doneForPeriod', backOn: '2026-11-09' },
      { key: `h:${uid(4)}`, reason: 'doneForPeriod', backOn: '2026-12-01' },
    ]);
  });

  it('reads a weekly habit cached before periods from its week count, Monday to Sunday', () => {
    const cached = make(1, 'Swim', {
      frequency: 'weekly',
      weeklyTarget: 2,
      stats: { ...habit.stats, week: { done: 2, target: 2 }, period: null },
    });
    expect(planToday([cached], [], null, date).notToday).toEqual([
      { key: `h:${uid(1)}`, habit: cached, reason: 'doneForPeriod', backOn: '2026-11-02' },
    ]);
  });

  it('counts a weekly check-in from its count, so a low day with a check-in does not move it', () => {
    const lowDayCheckedIn = make(1, 'Swim', {
      frequency: 'weekly',
      weeklyTarget: 2,
      today: { date, state: 'lowday', completed: null, count: 1, skipped: false },
      stats: { ...habit.stats, week: { done: 2, target: 2 } },
    });
    expect(topKeys([lowDayCheckedIn])).toEqual([`h:${uid(1)}`]);
  });

  it('gives each Not for today row its reason, from the schedule rather than the day state', () => {
    const paused = make(1, 'Read', { pausedToday: true, pausedUntil: '2026-11-03' });
    const restDays = { frequency: 'weekdays' as const, days: ['mon' as const, 'wed' as const] };
    const rest = make(2, 'Gym', restDays);
    const restCheckedIn = make(3, 'Run', {
      ...restDays,
      today: { date, state: 'done', completed: true, count: 1, skipped: false },
    });
    const restLowDay = make(4, 'Yoga', {
      ...restDays,
      today: { date, state: 'lowday', completed: null, count: 0, skipped: false },
    });
    const notStarted = make(5, 'Walk', {
      startDate: '2026-11-05',
      today: { date: '2026-10-31', state: 'beforestart', completed: null, count: 0, skipped: false },
    });
    const planned = make(6, 'Stretch', { frequency: 'weekdays', days: ['sun'] });

    const plan = planToday([paused, rest, restCheckedIn, restLowDay, notStarted, planned], [], null, date);

    expect(plan.today.map((i) => i.key)).toEqual([`h:${uid(6)}`]);
    expect(plan.notToday.map(({ key, reason }) => [key, reason])).toEqual([
      [`h:${uid(2)}`, 'restDay'],
      [`h:${uid(1)}`, 'paused'],
      [`h:${uid(3)}`, 'restDay'],
      [`h:${uid(5)}`, 'notStarted'],
      [`h:${uid(4)}`, 'restDay'],
    ]);
  });

  it("keeps a habit that starts later with today's habits, as before", () => {
    const later = make(1, 'Walk', {
      startDate: '2026-11-05',
      today: { date, state: 'beforestart', completed: null, count: 0, skipped: false },
    });
    expect(topKeys([later])).toEqual([`h:${uid(1)}`]);
  });

  it('shows a routine for today with only its members that are for today, in routine order, and lists the others one by one below', () => {
    const rest = make(1, 'Gym', { frequency: 'weekdays', days: ['mon'] });
    const water = make(2, 'Water');
    const stretch = make(3, 'Stretch');

    const plan = planToday([rest, water, stretch], [routine(5, [3, 1, 2])], null, date);

    expect(plan.today).toHaveLength(1);
    expect(plan.today[0]).toMatchObject({ kind: 'routine', key: `r:${uid(5)}` });
    expect(plan.today[0].kind === 'routine' && plan.today[0].habits.map((h) => num(h.id))).toEqual([
      3, 2,
    ]);
    expect(plan.notToday.map((i) => i.key)).toEqual([`h:${uid(1)}`]);
  });

  it('leaves a routine out of For today when none of its members is for today', () => {
    const rest = make(1, 'Gym', { frequency: 'weekdays', days: ['mon'] });
    const plan = planToday([rest], [routine(5, [1])], null, date);
    expect(plan.today).toEqual([]);
    expect(plan.notToday.map((i) => i.key)).toEqual([`h:${uid(1)}`]);
  });

  it('keeps let-go habits in their own section and out of the widget', () => {
    const plan = planToday([habit, letGoHabit], [], null, date);
    expect(plan.letGo).toEqual([letGoHabit]);
    expect(plan.today.map((i) => i.key)).toEqual([`h:${uid(1)}`]);
    expect(widgetDay([habit, letGoHabit], [], null, date).map((h) => num(h.id))).toEqual([1]);
  });
});

describe('Today order', () => {
  const at = (id: number, name: string, time: string | null) =>
    make(id, name, { reminderTime: time, reminderTimes: time ? [time] : [] });

  it('sorts automatically by reminder time, a routine by its own, then the ones without a time by name and id', () => {
    const habits = [
      at(1, 'read', null),
      at(2, 'Walk', '17:00'),
      at(3, 'Meds', '08:00'),
      at(4, 'Read', null),
      at(5, 'Apple', null),
      at(6, 'Tea', '06:00'),
    ];
    expect(topKeys(habits, [routine(7, [6], '07:30')])).toEqual([
      `r:${uid(7)}`,
      `h:${uid(3)}`,
      `h:${uid(2)}`,
      `h:${uid(5)}`,
      `h:${uid(1)}`,
      `h:${uid(4)}`,
    ]);
  });

  it('uses the saved order and places a new item before the first placed item with a later time, or last without a time', () => {
    const habits = [
      at(1, 'Meds', '08:00'),
      at(2, 'Walk', '17:00'),
      at(3, 'Read', '21:00'),
      at(4, 'Yoga', '07:00'),
      at(5, 'Tea', null),
      at(6, 'Lunch walk', '12:00'),
    ];
    expect(topKeys(habits, [], [`h:${uid(1)}`, `h:${uid(3)}`, `h:${uid(2)}`])).toEqual([
      `h:${uid(4)}`,
      `h:${uid(1)}`,
      `h:${uid(6)}`,
      `h:${uid(3)}`,
      `h:${uid(2)}`,
      `h:${uid(5)}`,
    ]);
  });

  it('goes back to automatic once the order is reset', () => {
    const habits = [at(1, 'Meds', '08:00'), at(2, 'Walk', '17:00')];
    expect(topKeys(habits, [], [`h:${uid(2)}`, `h:${uid(1)}`])).toEqual([`h:${uid(2)}`, `h:${uid(1)}`]);
    expect(topKeys(habits, [], null)).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);
  });

  it('keeps done items in place after a check-in', () => {
    const habits = [at(1, 'Meds', '08:00'), at(2, 'Walk', '17:00')];
    const checkedIn = habits.map((h) =>
      h.id === uid(2)
        ? { ...h, today: { ...h.today, state: 'done' as const, completed: true, count: 1, skipped: false } }
        : h,
    );
    expect(topKeys(checkedIn, [], [`h:${uid(2)}`, `h:${uid(1)}`])).toEqual(topKeys(habits, [], [`h:${uid(2)}`, `h:${uid(1)}`]));
  });

  it('orders the widget day like For today, with routines flattened in member order and done items kept', () => {
    const meds = at(1, 'Meds', '08:00');
    const walk = {
      ...at(2, 'Walk', '17:00'),
      today: { date, state: 'done' as const, completed: true, count: 1, skipped: false },
    };
    const water = at(3, 'Water', null);
    const stretch = at(4, 'Stretch', null);
    const gym = make(5, 'Gym', { frequency: 'weekdays', days: ['mon'] });
    const ids = widgetDay(
      [meds, walk, water, stretch, gym],
      [routine(9, [4, 3], '08:30')],
      [`h:${uid(2)}`, `r:${uid(9)}`, `h:${uid(1)}`],
      date,
    ).map((h) => num(h.id));
    expect(ids).toEqual([2, 4, 3, 1]);
  });

  it('leaves a habit out of the widget before its start', () => {
    const later = make(1, 'Walk', {
      startDate: '2026-11-02',
      today: { date, state: 'beforestart', completed: null, count: 0, skipped: false },
    });
    expect(widgetDay([later], [], null, date)).toEqual([]);
  });

  it("plans tomorrow's weekly habits from this week's count, and from nothing in a new week", () => {
    const saturday = '2026-10-31';
    const onSaturday = (h: Habit) => ({ ...h, today: { ...h.today, date: saturday } });
    const met = weekly(2, 2, 2, 1);
    const open = weekly(3, 1, 2, 1);
    expect(widgetDay([onSaturday(met), onSaturday(open)], [], null, date).map((h) => num(h.id))).toEqual(
      [3],
    );
    expect(widgetDay([met, open], [], null, '2026-11-02').map((h) => num(h.id))).toEqual([2, 3]);
  });
});

describe('saving a new order', () => {
  it('moves a key within its list and stops at the ends', () => {
    expect(moveKey(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveKey(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
  });

  it('writes the full order: the moved section in its slots, other sections and unknown keys in place', () => {
    const saved = [`h:${uid(9)}`, `h:${uid(1)}`, `r:${uid(2)}`, `h:${uid(7)}`, `h:${uid(3)}`];
    const displayed = [[`h:${uid(1)}`, `r:${uid(2)}`, `h:${uid(4)}`, `h:${uid(3)}`], [`h:${uid(7)}`]];
    expect(orderAfterMove(saved, displayed, 0, [`h:${uid(3)}`, `h:${uid(1)}`, `r:${uid(2)}`, `h:${uid(4)}`])).toEqual([
      `h:${uid(9)}`,
      `h:${uid(3)}`,
      `h:${uid(1)}`,
      `r:${uid(2)}`,
      `h:${uid(7)}`,
      `h:${uid(4)}`,
    ]);
  });

  it('writes the whole shown list on the first move, with no saved order', () => {
    expect(orderAfterMove(null, [[`h:${uid(1)}`, `h:${uid(2)}`], [`h:${uid(5)}`], [`h:${uid(3)}`]], 0, [`h:${uid(2)}`, `h:${uid(1)}`])).toEqual([
      `h:${uid(2)}`,
      `h:${uid(1)}`,
      `h:${uid(5)}`,
      `h:${uid(3)}`,
    ]);
  });

  it("rearranges a routine's shown members and keeps a hidden member in its slot", () => {
    expect(routineOrderAfterMove(['d', 'a', 'c', 'b'], ['b', 'd', 'c'])).toEqual(['b', 'a', 'd', 'c']);
  });

  it('stops a move at the end of the list and leaves the list alone for an unknown key', () => {
    expect(moveKey(['a', 'b', 'c'], 'a', 5)).toEqual(['b', 'c', 'a']);
    expect(moveKey(['a', 'b', 'c'], 'z', 1)).toEqual(['a', 'b', 'c']);
  });

  it('puts a shown key the saved order lacks ahead of the next shown key it knows', () => {
    expect(orderAfterMove([`h:${uid(9)}`, `h:${uid(2)}`], [[`h:${uid(1)}`, `h:${uid(2)}`]], 0, [`h:${uid(1)}`, `h:${uid(2)}`])).toEqual([
      `h:${uid(9)}`,
      `h:${uid(1)}`,
      `h:${uid(2)}`,
    ]);
  });
});

describe('planToday pauses and routine membership', () => {
  const planOn = (habits: Habit[], on: string) => planToday(habits, [], null, on);
  const keysOn = (habits: Habit[], on: string) => planOn(habits, on).today.map((i) => i.key);
  const memberIds = (plan: ReturnType<typeof planToday>) =>
    plan.today.map((i) => [i.key, i.kind === 'routine' ? i.habits.map((h) => num(h.id)) : []]);

  it('pauses a habit only on dates inside pausedFrom to pausedUntil', () => {
    const windowed = make(1, 'Read', { pausedFrom: '2026-11-02', pausedUntil: '2026-11-04' });
    const untilOnly = make(2, 'Tea', { pausedUntil: '2026-11-03' });
    const both = [windowed, untilOnly];

    expect(keysOn(both, '2026-11-01')).toEqual([`h:${uid(1)}`]);
    expect(keysOn(both, '2026-11-03')).toEqual([]);
    expect(planOn(both, '2026-11-03').notToday.map((i) => i.key)).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);
    expect(keysOn(both, '2026-11-04')).toEqual([`h:${uid(2)}`]);
    expect(keysOn(both, '2026-11-05')).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);
  });

  it("applies pausedToday to today's date only", () => {
    const pausedToday = make(1, 'Read', { pausedToday: true });

    expect(keysOn([pausedToday], date)).toEqual([]);
    expect(keysOn([pausedToday], '2026-11-02')).toEqual([`h:${uid(1)}`]);
  });

  it('places a habit that is in two routines once, in the first routine', () => {
    const plan = planToday(
      [make(1, 'Read'), make(2, 'Tea')],
      [routine(5, [1]), routine(6, [1, 2])],
      null,
      date,
    );

    expect(memberIds(plan)).toEqual([
      [`r:${uid(5)}`, [1]],
      [`r:${uid(6)}`, [2]],
    ]);
  });

  it('ignores routine members that are missing or let go, and drops a routine left with none', () => {
    const plan = planToday(
      [make(1, 'Read'), letGoHabit],
      [routine(5, [404, letGoHabit.id]), routine(6, [letGoHabit.id, 1, 404])],
      null,
      date,
    );

    expect(memberIds(plan)).toEqual([[`r:${uid(6)}`, [1]]]);
    expect(plan.letGo).toEqual([letGoHabit]);
  });

  it('lists a paused routine member under Not for today and keeps the routine for the others', () => {
    const plan = planToday(
      [make(1, 'Read', { pausedToday: true }), make(2, 'Tea')],
      [routine(5, [1, 2])],
      null,
      date,
    );

    expect(memberIds(plan)).toEqual([[`r:${uid(5)}`, [2]]]);
    expect(plan.notToday.map((i) => i.key)).toEqual([`h:${uid(1)}`]);
  });

  it('leaves paused and week-done habits out of the widget day', () => {
    const paused = make(1, 'Read', { pausedToday: true });

    expect(
      widgetDay([paused, weekly(2, 2, 2, 0), make(3, 'Tea')], [], null, date).map((h) => num(h.id)),
    ).toEqual([3]);
  });
});

describe('Today order in the other sections', () => {
  const planWith = (habits: AnyHabit[], order: string[] | null) =>
    planToday(habits, [], order, date);

  it('orders the let-go section by reminder time, then name, and by the saved order once there is one', () => {
    const coffee = { ...letGoHabit, id: uid(11), name: 'Coffee' };
    const soda = { ...letGoHabit, id: uid(12), name: 'Soda' };
    const sweets = {
      ...letGoHabit,
      id: uid(13),
      name: 'Sweets',
      reminderTime: '09:00',
      reminderTimes: ['09:00'],
    };

    expect(planWith([soda, sweets, coffee], null).letGo.map((h) => num(h.id))).toEqual([13, 11, 12]);
    expect(planWith([soda, sweets, coffee], [`h:${uid(12)}`, `h:${uid(11)}`]).letGo.map((h) => num(h.id))).toEqual([
      12, 11, 13,
    ]);
  });

  it('orders Not for today by the saved order', () => {
    const a = make(1, 'Aaa', { pausedToday: true });
    const b = make(2, 'Bbb', { pausedToday: true });

    expect(planWith([a, b], null).notToday.map((i) => i.key)).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);
    expect(planWith([a, b], [`h:${uid(2)}`, `h:${uid(1)}`]).notToday.map((i) => i.key)).toEqual([`h:${uid(2)}`, `h:${uid(1)}`]);
  });

  it('breaks a tie on time and name by id, ignoring case', () => {
    const at8 = { reminderTime: '08:00', reminderTimes: ['08:00'] };

    expect(topKeys([make(3, 'read', at8), make(2, 'Read', at8)])).toEqual([`h:${uid(2)}`, `h:${uid(3)}`]);
  });
});

describe('openYesterday', () => {
  const yesterday = '2026-10-31';
  const day = { date: yesterday, state: 'pending', completed: null, count: 0, skipped: false } as const;
  const names = (habits: Habit[], keep?: ReadonlySet<string>) =>
    openYesterday(habits, [], null, yesterday, keep).map((h) => h.name);

  it('lists what was due and still waits for check-ins, never a day that is settled', () => {
    expect(
      names([
        make(1, 'Open', { yesterday: day }),
        make(2, 'Partly', { timesPerDay: 3, yesterday: { ...day, state: 'partial', count: 1 } }),
        make(3, 'Done', { yesterday: { ...day, state: 'done', completed: true, count: 1 } }),
        make(4, 'Skipped', { yesterday: { ...day, completed: false, skipped: true } }),
        make(5, 'Partly skipped', { timesPerDay: 3, yesterday: { ...day, state: 'partial', count: 1, skipped: true } }),
        make(6, 'Low day', { yesterday: { ...day, state: 'lowday' } }),
        make(7, 'Rest day', { frequency: 'weekdays', days: ['mon'], yesterday: { ...day, state: 'offday' } }),
        make(8, 'Paused', { yesterday: { ...day, state: 'paused' } }),
        make(9, 'New', { startDate: date, yesterday: { ...day, state: 'beforestart' } }),
      ]),
    ).toEqual(['Open', 'Partly']);
  });

  it('leaves out weekly and monthly habits, and a day an old cache or server got wrong or left out', () => {
    expect(
      names([
        make(1, 'Weekly', { frequency: 'weekly', weeklyTarget: 2, periodWeeks: 1, yesterday: day }),
        make(2, 'Monthly', { frequency: 'monthly', yesterday: day }),
        make(3, 'Stale', { yesterday: { ...day, date: '2026-10-30' } }),
        make(4, 'Missing'),
      ]),
    ).toEqual([]);
  });

  it('keeps a habit checked in just now, and follows the order of Today', () => {
    const done = { ...day, state: 'done', completed: true, count: 1 } as const;
    const habits = [
      make(1, 'Evening', { reminderTimes: ['21:00'], reminderTime: '21:00', yesterday: day }),
      make(2, 'Morning', { reminderTimes: ['08:00'], reminderTime: '08:00', yesterday: done }),
    ];
    expect(names(habits, new Set([uid(2)]))).toEqual(['Morning', 'Evening']);
  });
});
