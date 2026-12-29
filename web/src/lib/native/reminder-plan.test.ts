import { uid } from '@/test/test-support';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DayClock } from '../local-date';
import type { Habit, Routine } from '../models';
import {
  planCap,
  planDays,
  planReminders,
  type ReminderTarget,
  reminderId,
  settled,
  zonedToUtc,
  timerNotificationId,
} from './reminder-plan';

function habit(overrides: Partial<Habit> = {}): Habit {
  const reminderTime = overrides.reminderTime === undefined ? '20:00' : overrides.reminderTime;
  return {
    kind: 'build',
    id: uid(1),
    name: 'Walk',
    frequency: 'daily',
    weeklyTarget: null,
    periodWeeks: null,
    reminderDay: null,
    days: null,
    timesPerDay: 1,
    timerMinutes: null,
    picture: null,
    portionAmount: null,
    portionUnit: null,
    pictureOfferAnswered: false,
    pillSlots: [],
    routineId: null,
    reminderTime,
    reminderTimes: reminderTime ? [reminderTime] : [],
    reminderExclusions: [],
    serverReminders: false,
    pausedFrom: null,
    pausedUntil: null,
    pausedToday: false,
    createdAt: '2026-01-01T00:00:00Z',
    startDate: '2026-01-01',
    today: { date: '2026-11-02', state: 'pending', completed: null, count: 0, skipped: false },
    stats: { streak: 0, graceUsed: 0, bestStreak: 0, last7: 0, week: null, period: null },
    reminderChannels: ['mobile'],
    ...overrides,
  };
}

const berlin: DayClock = { timeZone: 'Europe/Berlin', dayEndHour: 0 };
const berlinMorning = Date.parse('2026-11-02T10:00:00Z');
const firstWeek = (date: string) => date <= '2026-11-08';
const dates = (habits: Habit[], zone = 'Europe/Berlin', now = berlinMorning) =>
  planReminders(habits, { timeZone: zone, dayEndHour: 0 }, now)
    .map((r) => r.date)
    .filter(firstWeek);

describe('planReminders', () => {
  it('schedules only habits with the mobile channel and a reminder time', () => {
    const plan = planReminders(
      [
        habit({ id: uid(1) }),
        habit({ id: uid(2), reminderChannels: ['discord', 'webpush'] }),
        habit({ id: uid(3), reminderChannels: undefined }),
        habit({ id: uid(4), reminderTime: null }),
      ],
      berlin,
      berlinMorning,
    );

    expect(new Set(plan.map((r) => r.habitId))).toEqual(new Set([uid(1)]));
    expect(plan).toHaveLength(planDays);
  });

  it('plans fourteen local days starting today at the reminder time in the account zone', () => {
    const plan = planReminders([habit()], berlin, berlinMorning);

    expect(plan).toHaveLength(14);
    expect(plan.at(-1)?.date).toBe('2026-11-15');
    expect(plan.map((r) => r.date).filter(firstWeek)).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ]);
    expect(plan[0].at).toBe(Date.parse('2026-11-02T19:00:00Z'));
  });

  it('follows the account time zone for the day boundary, not the process zone', () => {
    const nearMidnight = Date.parse('2026-11-02T04:30:00Z');
    const lateEvening = habit({ reminderTime: '23:45' });

    const newYork = planReminders([lateEvening], { timeZone: 'America/New_York', dayEndHour: 0 }, nearMidnight);
    const inBerlin = planReminders([lateEvening], berlin, nearMidnight);

    expect(newYork[0].date).toBe('2026-11-01');
    expect(newYork[0].at).toBe(Date.parse('2026-11-02T04:45:00Z'));
    expect(inBerlin[0].date).toBe('2026-11-02');
    expect(inBerlin[0].at).toBe(Date.parse('2026-11-02T22:45:00Z'));
  });

  it('skips instants that are already past', () => {
    expect(dates([habit({ reminderTime: '09:00' })])).toEqual([
      '2026-11-03',
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ]);
  });

  it('skips days before the habit started', () => {
    expect(dates([habit({ startDate: '2026-11-04' })])).toEqual([
      '2026-11-04',
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ]);
  });

  it('skips days inside the pause window, bounds included', () => {
    expect(dates([habit({ pausedFrom: '2026-11-04', pausedUntil: '2026-11-05' })])).toEqual([
      '2026-11-02',
      '2026-11-03',
      '2026-11-06',
      '2026-11-07',
      '2026-11-08',
    ]);
  });

  it('skips today when it is already done but keeps tomorrow', () => {
    const done = habit({ today: { date: '2026-11-02', state: 'done', completed: true, count: 1, skipped: false } });

    expect(dates([done]).slice(0, 2)).toEqual(['2026-11-03', '2026-11-04']);
  });

  it('plans nothing on a low day, for any habit or routine, but keeps the next day', () => {
    const low = { date: '2026-11-02', state: 'lowday' as const, completed: null, count: 0, skipped: false };
    const routine: Routine = { id: uid(7), name: 'Evening', reminderTime: '18:00', reminderChannels: ['mobile'], habitIds: [uid(3)], reminderExclusions: [], serverReminders: false };

    const plan = planReminders(
      [habit({ id: uid(1), today: low }), habit({ id: uid(2), today: low, reminderTime: '21:00' }), habit({ id: uid(3), today: low })],
      berlin,
      berlinMorning,
      [routine],
    );

    expect(plan.some((r) => r.date === '2026-11-02')).toBe(false);
    expect(plan.filter((r) => r.date === '2026-11-03').map((r) => r.habitId ?? `r ${r.routineId}`)).toEqual([`r ${uid(7)}`, uid(1), uid(2)]);
  });

  it('stops a weekly habit for the rest of the week once its target is met, and starts again on Monday', () => {
    const wednesday = Date.parse('2026-11-04T10:00:00Z');
    const weekly = (done: number) =>
      habit({
        frequency: 'weekly',
        weeklyTarget: 3,
        today: { date: '2026-11-04', state: 'pending', completed: null, count: 0, skipped: false },
        periodWeeks: 1,
        stats: {
          streak: null,
          graceUsed: null,
          bestStreak: null,
          last7: done,
          week: { done, target: 3 },
          period: { from: '2026-11-02', to: '2026-11-08', done, target: 3 },
        },
      });
    const planned = (done: number) =>
      planReminders([weekly(done)], berlin, wednesday)
        .map((r) => r.date)
        .slice(0, 6);

    expect(planned(2)).toEqual(['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09']);
    expect(planned(3)).toEqual(['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14']);
  });

  describe('every few weeks and monthly', () => {
    const period = (from: string, to: string, done: number) => ({
      streak: null,
      graceUsed: null,
      bestStreak: null,
      last7: done,
      week: null,
      period: { from, to, done, target: 1 },
    });
    const planned = (h: Habit, now: number) => planReminders([h], berlin, now).map((r) => r.date);
    const february = Date.parse('2027-02-01T09:00:00Z');

    it('reminds a monthly habit with day 31 on the last day of a short month, and not again within the horizon', () => {
      const monthly = habit({
        frequency: 'monthly',
        reminderDay: 31,
        today: { date: '2027-02-10', state: 'pending', completed: null, count: 0, skipped: false },
        stats: period('2027-02-01', '2027-02-28', 0),
      });

      expect(planned(monthly, Date.parse('2027-02-10T09:00:00Z'))).toEqual(['2027-02-28']);
    });

    it('keeps a met month silent and plans the next month\'s reminder day four weeks out', () => {
      const monthly = (done: number) =>
        habit({
          frequency: 'monthly',
          today: { date: '2027-02-01', state: 'pending', completed: null, count: 0, skipped: false },
          stats: period('2027-02-01', '2027-02-28', done),
        });

      expect(planned(monthly(0), february)).toEqual(['2027-02-01', '2027-03-01']);
      expect(planned(monthly(1), february)).toEqual(['2027-03-01']);
    });

    it('reminds an every-2-weeks habit on its weekday in both weeks of an unmet block, and only from the next block once met', () => {
      const biweekly = (done: number) =>
        habit({
          frequency: 'weekly',
          periodWeeks: 2,
          reminderDay: 3,
          stats: period('2026-11-02', '2026-11-15', done),
        });

      expect(planned(biweekly(0), berlinMorning)).toEqual(['2026-11-04', '2026-11-11', '2026-11-18', '2026-11-25', '2026-12-02']);
      expect(planned(biweekly(1), berlinMorning)).toEqual(['2026-11-18', '2026-11-25', '2026-12-02']);
    });

    it('plans an every-week habit with no reminder day for two weeks, while a monthly habit reaches the next month', () => {
      const weekly = habit({ frequency: 'weekly', weeklyTarget: 3, periodWeeks: 1, stats: period('2026-11-02', '2026-11-08', 0) });
      const monthly = habit({ frequency: 'monthly', stats: period('2026-11-01', '2026-11-30', 0) });

      const weeklyDates = planned(weekly, berlinMorning);
      expect(weeklyDates).toHaveLength(planDays);
      expect(weeklyDates.at(-1)).toBe('2026-11-15');
      expect(planned(monthly, berlinMorning)).toEqual(['2026-12-01']);
    });

    it("plans a routine's reminder on a monthly member's day beyond two weeks, and none on the days in between", () => {
      const monthly = habit({ id: uid(1), frequency: 'monthly', stats: period('2026-11-01', '2026-11-30', 0) });
      const routine: Routine = {
        id: uid(7),
        name: 'Evening',
        reminderTime: '18:00',
        reminderChannels: ['mobile'],
        habitIds: [uid(1)],
        reminderExclusions: [],
        serverReminders: false,
      };

      const plan = planReminders([monthly], berlin, berlinMorning, [routine]);

      expect(plan.filter((r) => r.routineId === uid(7)).map((r) => r.date)).toEqual(['2026-12-01']);
    });

    it('settles a reminder in a met period, but not one in the next period', () => {
      const met = habit({ frequency: 'monthly', stats: period('2026-11-01', '2026-11-30', 1) });

      expect(settled([met], [], { habitId: met.id, date: '2026-11-20' })).toBe(true);
      expect(settled([met], [], { habitId: met.id, date: '2026-12-01' })).toBe(false);
    });
  });

  it('fires a weekdays habit only on its scheduled days', () => {
    expect(dates([habit({ frequency: 'weekdays', days: ['mon', 'wed'] })])).toEqual([
      '2026-11-02',
      '2026-11-04',
    ]);
  });

  it('skips today once a multi-count habit reaches its count, but keeps a partial day', () => {
    const done = habit({
      timesPerDay: 3,
      today: { date: '2026-11-02', state: 'partial', completed: null, count: 3, skipped: false },
    });
    const partial = habit({
      timesPerDay: 3,
      today: { date: '2026-11-02', state: 'partial', completed: null, count: 1, skipped: false },
    });

    expect(dates([done])[0]).toBe('2026-11-03');
    expect(dates([partial])[0]).toBe('2026-11-02');
  });

  it("plans a routine's reminder instead of its members' own, once a day while a member is pending", () => {
    const routine: Routine = {
      id: uid(7),
      name: 'Evening',
      reminderTime: '18:00',
      reminderChannels: ['mobile'],
      habitIds: [uid(1), uid(2)],
      reminderExclusions: [],
      serverReminders: false,
    };
    const plan = planReminders(
      [habit({ id: uid(1) }), habit({ id: uid(2), reminderTime: null }), habit({ id: uid(3) })],
      berlin,
      berlinMorning,
      [routine],
    );

    expect(plan.filter((r) => r.habitId === uid(1))).toEqual([]);
    expect(plan.filter((r) => r.routineId === uid(7)).map((r) => r.date)).toHaveLength(planDays);
    expect(plan.find((r) => r.routineId === uid(7))?.at).toBe(Date.parse('2026-11-02T17:00:00Z'));
    expect(plan.filter((r) => r.habitId === uid(3))).toHaveLength(planDays);
  });

  it('plans no routine reminder today when none of its habits is still pending', () => {
    const routine: Routine = {
      id: uid(7),
      name: 'Evening',
      reminderTime: '18:00',
      reminderChannels: ['mobile'],
      habitIds: [uid(1), uid(2)],
      reminderExclusions: [],
      serverReminders: false,
    };
    const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 1, skipped: false };
    const rest = { date: '2026-11-02', state: 'offday' as const, completed: null, count: 0, skipped: false };

    const plan = planReminders(
      [habit({ id: uid(1), today: done }), habit({ id: uid(2), today: rest })],
      berlin,
      berlinMorning,
      [routine],
    );

    expect(plan[0]).toMatchObject({ routineId: uid(7), date: '2026-11-03' });
    expect(plan.some((r) => r.habitId !== undefined)).toBe(false);
  });

  it("names the routine members each day's reminder is for, so the phone can drop it once all of them are done", () => {
    const routine: Routine = {
      id: uid(7),
      name: 'Evening',
      reminderTime: '18:00',
      reminderChannels: ['mobile'],
      habitIds: [uid(1), uid(2), uid(3)],
      reminderExclusions: [],
      serverReminders: false,
    };
    const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 1, skipped: false };
    const off = { date: '2026-11-02', state: 'offday' as const, completed: null, count: 0, skipped: false };

    const plan = planReminders(
      [habit({ id: uid(1), today: done }), habit({ id: uid(2) }), habit({ id: uid(3), frequency: 'weekdays', days: ['tue'], today: off })],
      berlin,
      berlinMorning,
      [routine],
    );

    expect(plan.filter((r) => r.routineId === uid(7)).slice(0, 2).map((r) => [r.date, r.habitIds])).toEqual([
      ['2026-11-02', [uid(2)]],
      ['2026-11-03', [uid(1), uid(2), uid(3)]],
    ]);
  });

  it('keeps the local reminder time on both sides of a DST change', () => {
    const plan = planReminders(
      [
        habit({
          reminderTime: '09:00',
          today: { date: '2026-10-23', state: 'pending', completed: null, count: 0, skipped: false },
        }),
      ],
      berlin,
      Date.parse('2026-10-23T00:00:00Z'),
    );

    expect(plan.slice(0, 7).map((r) => [r.date, new Date(r.at).toISOString()])).toEqual([
      ['2026-10-23', '2026-10-23T07:00:00.000Z'],
      ['2026-10-24', '2026-10-24T07:00:00.000Z'],
      ['2026-10-25', '2026-10-25T08:00:00.000Z'],
      ['2026-10-26', '2026-10-26T08:00:00.000Z'],
      ['2026-10-27', '2026-10-27T08:00:00.000Z'],
      ['2026-10-28', '2026-10-28T08:00:00.000Z'],
      ['2026-10-29', '2026-10-29T08:00:00.000Z'],
    ]);
  });

  it('sorts soonest first, gives unique ids and keeps the soonest 400', () => {
    const habits = Array.from({ length: 30 }, (_, i) =>
      habit({ id: uid(i + 1), reminderTime: `${12 + Math.floor(i / 3)}:${['00', '20', '40'][i % 3]}` }),
    );

    const plan = planReminders(habits.reverse(), berlin, berlinMorning);

    expect(planCap).toBe(400);
    expect(plan).toHaveLength(400);
    expect(new Set(plan.map((r) => r.id)).size).toBe(400);
    expect(plan.map((r) => r.at)).toEqual([...plan.map((r) => r.at)].sort((a, b) => a - b));
    expect(plan[0].habitId).toBe(uid(1));
    expect(plan[399].date).toBe('2026-11-15');
  });

  it('plans a second reminder the chosen minutes after each one, for the same habit or routine and date', () => {
    const routine: Routine = {
      id: uid(7),
      name: 'Evening',
      reminderTime: '18:00',
      reminderChannels: ['mobile'],
      habitIds: [uid(2)],
      reminderExclusions: [],
      serverReminders: false,
    };
    const plan = planReminders(
      [habit({ id: uid(1) }), habit({ id: uid(2) })],
      berlin,
      berlinMorning,
      [routine],
      30,
    );

    expect(
      plan
        .filter((r) => r.date === '2026-11-02')
        .map((r) => [r.habitId ?? r.routineId, r.second ?? false, new Date(r.at).toISOString()]),
    ).toEqual([
      [uid(7), false, '2026-11-02T17:00:00.000Z'],
      [uid(7), true, '2026-11-02T17:30:00.000Z'],
      [uid(1), false, '2026-11-02T19:00:00.000Z'],
      [uid(1), true, '2026-11-02T19:30:00.000Z'],
    ]);
    expect(plan.filter((r) => r.second)).toHaveLength(2 * planDays);
  });

  it('plans no second reminder when it is off', () => {
    expect(planReminders([habit()], berlin, berlinMorning).some((r) => r.second)).toBe(
      false,
    );
  });

  it('drops a second reminder that would fall on the next local day', () => {
    const plan = planReminders(
      [habit({ reminderTime: '23:30' })],
      berlin,
      berlinMorning,
      [],
      60,
    );

    expect(plan).toHaveLength(planDays);
    expect(plan.some((r) => r.second)).toBe(false);
    expect(
      planReminders(
        [habit({ reminderTime: '23:30' })],
        berlin,
        berlinMorning,
        [],
        15,
      ).filter((r) => r.second),
    ).toHaveLength(planDays);
  });

  it('keeps the second reminder of a first one that already fired', () => {
    const plan = planReminders(
      [habit()],
      berlin,
      Date.parse('2026-11-02T19:10:00Z'),
      [],
      30,
    );

    expect(plan[0]).toMatchObject({
      date: '2026-11-02',
      second: true,
      at: Date.parse('2026-11-02T19:30:00Z'),
    });
    expect(plan[1]).toMatchObject({ date: '2026-11-03' });
  });

  it('plans nothing more on a day skipped today, neither first nor second reminders, and keeps tomorrow', () => {
    const skipped = habit({
      reminderTime: null,
      reminderTimes: ['13:00', '20:00'],
      today: { date: '2026-11-02', state: 'pending', completed: false, count: 0, skipped: true },
    });
    const plan = planReminders([skipped], berlin, Date.parse('2026-11-02T12:10:00Z'), [], 30);

    expect(plan.filter((r) => r.date === '2026-11-02')).toEqual([]);
    expect(plan.filter((r) => r.date === '2026-11-03').map((r) => [r.time, r.second ?? false])).toEqual([
      ['13:00', false],
      ['13:00', true],
      ['20:00', false],
      ['20:00', true],
    ]);
  });

  it('plans nothing more today for a partly done day that was skipped, nor its routine, and keeps tomorrow', () => {
    const routine: Routine = { id: uid(7), name: 'Evening', reminderTime: '18:00', reminderChannels: ['mobile'], habitIds: [uid(1), uid(2)], reminderExclusions: [], serverReminders: false };
    const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 1, skipped: false };
    const partSkipped = { date: '2026-11-02', state: 'partial' as const, completed: null, count: 1, skipped: true };
    const water = habit({ id: uid(3), timesPerDay: 3, reminderTime: null, reminderTimes: ['13:00', '20:00'], today: partSkipped });

    const plan = planReminders(
      [habit({ id: uid(1), today: done }), habit({ id: uid(2), timesPerDay: 3, today: partSkipped }), water],
      berlin,
      berlinMorning,
      [routine],
    );

    expect(plan.filter((r) => r.date === '2026-11-02')).toEqual([]);
    expect(plan.filter((r) => r.date === '2026-11-03').map((r) => r.routineId ?? r.habitId)).toEqual([uid(3), uid(7), uid(3)]);
  });

  it('keeps the reminders of a day whose count went back to 0, which is not a skip', () => {
    const cleared = habit({
      reminderTime: null,
      reminderTimes: ['13:00', '20:00'],
      today: { date: '2026-11-02', state: 'pending', completed: false, count: 0, skipped: false },
    });
    const plan = planReminders([cleared], berlin, Date.parse('2026-11-02T12:10:00Z'), [], 30);

    expect(
      plan.filter((r) => r.date === '2026-11-02').map((r) => [new Date(r.at).toISOString(), r.second ?? false]),
    ).toEqual([
      ['2026-11-02T12:30:00.000Z', true],
      ['2026-11-02T19:00:00.000Z', false],
      ['2026-11-02T19:30:00.000Z', true],
    ]);
  });

  it('plans no routine reminder today when its only open members are skipped, and plans it tomorrow', () => {
    const routine: Routine = { id: uid(7), name: 'Evening', reminderTime: '18:00', reminderChannels: ['mobile'], habitIds: [uid(1), uid(2)], reminderExclusions: [], serverReminders: false };
    const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 1, skipped: false };
    const skipped = { date: '2026-11-02', state: 'pending' as const, completed: false, count: 0, skipped: true };

    const plan = planReminders(
      [habit({ id: uid(1), today: done }), habit({ id: uid(2), today: skipped })],
      berlin,
      berlinMorning,
      [routine],
      30,
    );

    expect(plan.filter((r) => r.date === '2026-11-02')).toEqual([]);
    expect(plan.filter((r) => r.date === '2026-11-03').map((r) => [r.routineId, r.second ?? false])).toEqual([
      [uid(7), false],
      [uid(7), true],
    ]);
  });

  it('keeps ids unique and the soonest 400 with second reminders on', () => {
    const habits = Array.from({ length: 20 }, (_, i) =>
      habit({ id: uid(i + 1), reminderTime: `${12 + Math.floor(i / 2)}:${i % 2 ? '30' : '00'}` }),
    );

    const plan = planReminders(habits, berlin, berlinMorning, [], 15);

    expect(plan).toHaveLength(planCap);
    expect(new Set(plan.map((r) => r.id)).size).toBe(planCap);
    expect(plan.map((r) => r.at)).toEqual([...plan.map((r) => r.at)].sort((a, b) => a - b));
    expect(plan[1]).toMatchObject({
      habitId: uid(1),
      second: true,
      at: Date.parse('2026-11-02T11:15:00Z'),
    });
    expect(plan[planCap - 1].date).toBe('2026-11-11');
  });
});

describe('planReminders in the account mode', () => {
  const zone = berlin;
  const here = (phone: { id: string; enabled: boolean } | null = { id: 'phone-5', enabled: true }): ReminderTarget => ({
    mode: 'account',
    phone,
  });
  const routine: Routine = { id: uid(7), name: 'Evening', reminderTime: '18:00', reminderChannels: [], habitIds: [uid(3)], reminderExclusions: [], serverReminders: false };
  const reminded = (target: ReminderTarget, habits: Habit[], routines: Routine[] = [], second = 0) =>
    new Set(planReminders(habits, zone, berlinMorning, routines, second, target).map((r) => r.habitId ?? `r ${r.routineId}`));

  it('reminds on this phone for every item not excluded for it, whatever the legacy channels say', () => {
    const habits = [
      habit({ id: uid(1), reminderChannels: ['discord'] }),
      habit({ id: uid(2), reminderExclusions: ['phone-5'] }),
      habit({ id: uid(4), reminderExclusions: ['phone-9', 'discord'] }),
      habit({ id: uid(3), reminderTime: null }),
    ];

    expect(reminded(here(), habits, [routine, { ...routine, id: uid(8), reminderExclusions: ['phone-5'] }])).toEqual(
      new Set([uid(1), uid(4), `r ${uid(7)}`]),
    );
  });

  it('plans nothing while the phone is not registered or turned off in Settings', () => {
    const habits = [habit({ id: uid(1) })];

    expect(planReminders(habits, zone, berlinMorning, [routine], 30, here(null))).toEqual([]);
    expect(planReminders(habits, zone, berlinMorning, [routine], 30, here({ id: 'phone-5', enabled: false }))).toEqual([]);
  });

  it('leaves the second reminder to the server for items a server destination reminds on, and keeps both otherwise', () => {
    const plan = planReminders(
      [habit({ id: uid(1), serverReminders: true }), habit({ id: uid(2), serverReminders: false }), habit({ id: uid(3) })],
      zone,
      berlinMorning,
      [{ ...routine, serverReminders: true }],
      30,
      here(),
    );
    const seconds = (pick: (r: (typeof plan)[number]) => boolean) => plan.filter((r) => pick(r) && r.second).length;

    expect(plan.filter((r) => r.habitId === uid(1))).toHaveLength(planDays);
    expect(seconds((r) => r.habitId === uid(1))).toBe(0);
    expect(seconds((r) => r.habitId === uid(2))).toBe(planDays);
    expect(plan.filter((r) => r.routineId === uid(7))).toHaveLength(planDays);
    expect(seconds((r) => r.routineId === uid(7))).toBe(0);
  });

  it('keeps both reminders of a routine when the phone is its only destination', () => {
    const plan = planReminders(
      [habit({ id: uid(4) })],
      zone,
      berlinMorning,
      [{ ...routine, habitIds: [uid(4)], serverReminders: false }],
      30,
      here(),
    );

    expect(plan.filter((r) => r.routineId === uid(7) && r.second)).toHaveLength(planDays);
  });

  it('plans from habits and routines cached before v1.14 without throwing, as reminding everywhere with both reminders', () => {
    const { reminderChannels: _channels, ...old } = habit({ id: uid(1) });
    const { reminderChannels: _routineChannels, ...oldRoutine } = { ...routine, habitIds: [uid(2)] };
    const habits = [old as Habit, habit({ id: uid(2) })];
    const routines = [oldRoutine as Routine];

    expect(planReminders(habits, zone, berlinMorning, routines, 30, here()).filter((r) => r.second)).toHaveLength(
      2 * planDays,
    );
    expect(planReminders(habits, zone, berlinMorning, routines, 30, { mode: 'local' })).toEqual([]);
  });
});

describe('planReminders in no-account mode', () => {
  it('keeps the mobile channel rule and both reminders, ignoring exclusions and server reminders', () => {
    const plan = planReminders(
      [
        habit({ id: uid(1), reminderExclusions: ['phone-5'], serverReminders: true }),
        habit({ id: uid(2), reminderChannels: [] }),
      ],
      berlin,
      berlinMorning,
      [],
      30,
      { mode: 'local' },
    );

    expect(plan.every((r) => r.habitId === uid(1))).toBe(true);
    expect(plan.filter((r) => r.second)).toHaveLength(planDays);
  });
});

describe('with a day that ends at 10:00', () => {
  const nightOwl: DayClock = { timeZone: 'Europe/Berlin', dayEndHour: 10 };
  /** Tuesday 2026-11-03, 01:00 in Berlin: still Monday for the user. */
  const lateMonday = Date.parse('2026-11-03T00:00:00Z');
  const planned = (all: Habit[], now = lateMonday, routines: Routine[] = [], second = 0) =>
    planReminders(all, nightOwl, now, routines, second).map((r) => `${r.date} ${new Date(r.at).toISOString()}${r.second ? ' second' : ''}`);

  it('counts a time before the day ends for the day before, sorted by when it comes', () => {
    const plan = planned([habit({ timesPerDay: 2, reminderTimes: ['02:00', '20:00'] })]);

    expect(plan.slice(0, 3)).toEqual([
      '2026-11-02 2026-11-03T01:00:00.000Z',
      '2026-11-03 2026-11-03T19:00:00.000Z',
      '2026-11-03 2026-11-04T01:00:00.000Z',
    ]);
  });

  it("follows the user's weekday, start day and what is done on their day", () => {
    const mondays = habit({ frequency: 'weekdays', days: ['mon'], reminderTime: '02:00' });
    const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 1, skipped: false };

    expect(planned([mondays])).toEqual(['2026-11-02 2026-11-03T01:00:00.000Z', '2026-11-09 2026-11-10T01:00:00.000Z']);
    expect(planned([habit({ reminderTime: '02:00', today: done })])[0]).toBe('2026-11-03 2026-11-04T01:00:00.000Z');
  });

  it('starts the new day at the hour itself', () => {
    const at10 = Date.parse('2026-11-03T09:00:00Z');

    expect(planned([habit({ reminderTime: '10:00' })], at10 - 1)[0]).toBe('2026-11-03 2026-11-03T09:00:00.000Z');
    expect(planned([habit({ reminderTime: '09:59' })], at10)[0]).toBe('2026-11-03 2026-11-04T08:59:00.000Z');
  });

  it('nudges a second time after midnight, but never past the end of the day', () => {
    const plan = planned([habit({ timesPerDay: 2, reminderTimes: ['09:45', '23:50'] })], Date.parse('2026-11-03T09:00:00Z'), [], 30);

    expect(plan.slice(0, 3)).toEqual([
      '2026-11-03 2026-11-03T22:50:00.000Z',
      '2026-11-03 2026-11-03T23:20:00.000Z second',
      '2026-11-03 2026-11-04T08:45:00.000Z',
    ]);
  });

  it('plans a routine by the same day', () => {
    const member = habit({ reminderTime: null, reminderTimes: [] });
    const routine = { id: uid(7), name: 'Evening', reminderTime: '01:30', reminderChannels: ['mobile'], habitIds: [member.id] } as Routine;

    expect(planned([member], lateMonday, [routine])[0]).toBe('2026-11-02 2026-11-03T00:30:00.000Z');
  });
});

describe('zonedToUtc', () => {
  it('moves a time inside the spring-forward gap to the first valid time after it', () => {
    expect(new Date(zonedToUtc('2026-03-29', '02:30', 'Europe/Berlin')).toISOString()).toBe(
      '2026-03-29T01:00:00.000Z',
    );
  });

  it('uses the first occurrence of an ambiguous fall-back time', () => {
    expect(new Date(zonedToUtc('2026-10-25', '02:30', 'Europe/Berlin')).toISOString()).toBe(
      '2026-10-25T00:30:00.000Z',
    );
  });

  it('converts an ordinary local time with the zone offset of that day', () => {
    expect(new Date(zonedToUtc('2026-11-02', '09:00', 'Europe/Berlin')).toISOString()).toBe(
      '2026-11-02T08:00:00.000Z',
    );
  });

  describe('with several reminder times', () => {
    const water = (overrides: Partial<Habit> = {}) =>
      habit({ id: uid(2), timesPerDay: 3, reminderTime: '08:00', reminderTimes: ['08:00', '13:00', '20:00'], ...overrides });
    const todayAt = (plan: ReturnType<typeof planReminders>) =>
      plan.filter((r) => r.date === '2026-11-02').map((r) => new Date(r.at).toISOString());

    it("plans every time still ahead while the day is open, and none of today's once it is done", () => {
      const partial = { date: '2026-11-02', state: 'partial' as const, completed: null, count: 1, skipped: false };
      const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 3, skipped: false };

      const plan = planReminders([water({ today: partial })], berlin, berlinMorning);

      expect(todayAt(plan)).toEqual(['2026-11-02T12:00:00.000Z', '2026-11-02T19:00:00.000Z']);
      expect(plan.filter((r) => r.date === '2026-11-03').map((r) => r.time)).toEqual(['08:00', '13:00', '20:00']);
      expect(plan).toHaveLength(2 + 3 * (planDays - 1));
      expect(todayAt(planReminders([water({ today: done })], berlin, berlinMorning))).toEqual([]);
    });

    it('keeps each reminder id when other habits change, with a different id per time', () => {
      const alone = planReminders([water()], berlin, berlinMorning);
      const withOthers = planReminders([habit({ id: uid(1), reminderTime: '07:00' }), water()], berlin, berlinMorning);
      const ids = (plan: ReturnType<typeof planReminders>) =>
        plan.filter((r) => r.habitId === uid(2)).map((r) => [r.date, r.time, r.id]);

      expect(ids(withOthers)).toEqual(ids(alone));
      expect(new Set(alone.map((r) => r.id)).size).toBe(alone.length);
      expect(alone[0].id).toBe(reminderId({ habitId: uid(2), date: '2026-11-02', time: '13:00' }));
    });

    it('skips a second reminder when the next reminder time comes first', () => {
      const plan = planReminders(
        [water({ timesPerDay: 2, reminderTimes: ['13:00', '13:20'] })],
        berlin,
        berlinMorning,
        [],
        30,
      );

      expect(todayAt(plan)).toEqual([
        '2026-11-02T12:00:00.000Z',
        '2026-11-02T12:20:00.000Z',
        '2026-11-02T12:50:00.000Z',
      ]);
      expect(plan.filter((r) => r.date === '2026-11-02').map((r) => r.second ?? false)).toEqual([false, false, true]);
    });
  });
});

describe('settled', () => {
  it('settles a routine whose other members are done once the open one is skipped today, as the server does', () => {
    const routine: Routine = { id: uid(7), name: 'Evening', reminderTime: '18:00', reminderChannels: ['mobile'], habitIds: [uid(1), uid(2)], reminderExclusions: [], serverReminders: false };
    const done = { date: '2026-11-02', state: 'done' as const, completed: true, count: 1, skipped: false };
    const skipped = { date: '2026-11-02', state: 'pending' as const, completed: false, count: 0, skipped: true };
    const habits = [habit({ id: uid(1), today: done }), habit({ id: uid(2), today: skipped })];

    expect(settled(habits, [routine], { routineId: uid(7), date: '2026-11-02' })).toBe(true);
    expect(settled(habits, [routine], { habitId: uid(2), date: '2026-11-02' })).toBe(false);
  });

  it('keeps a routine open while a member that is not skipped is still open', () => {
    const routine: Routine = { id: uid(7), name: 'Evening', reminderTime: '18:00', reminderChannels: ['mobile'], habitIds: [uid(1), uid(2)], reminderExclusions: [], serverReminders: false };
    const open = { date: '2026-11-02', state: 'pending' as const, completed: null, count: 0, skipped: false };
    const skipped = { date: '2026-11-02', state: 'pending' as const, completed: false, count: 0, skipped: true };

    expect(
      settled([habit({ id: uid(1), today: open }), habit({ id: uid(2), today: skipped })], [routine], {
        routineId: uid(7),
        date: '2026-11-02',
      }),
    ).toBe(false);
  });
});

describe('notification ids', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([0, 1, 0x7fffffff])('never take the habit timer\'s id, also when the hash is %s or wraps', (hash) => {
    vi.spyOn(Math, 'imul').mockReturnValue(hash);
    const ids = planReminders([habit({ id: uid(1) }), habit({ id: uid(2) })], berlin, Date.parse('2026-11-01T08:00:00Z')).map(({ id }) => id);

    expect(ids.length).toBeGreaterThan(2);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id > timerNotificationId)).toBe(true);
  });
});
