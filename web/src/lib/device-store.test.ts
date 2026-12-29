import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { Habit, Routine } from './models';
import { DeviceStore, withDayEdit } from './device-store';
import { habit, uid } from '@/test/test-support';

const weekly = {
  ...habit,
  frequency: 'weekly' as const,
  weeklyTarget: 3,
  periodWeeks: 1,
  stats: { ...habit.stats, week: { done: 2, target: 3 }, period: { from: '2026-10-26', to: '2026-11-01', done: 2, target: 3 } },
};

const checkedIn = { date: '2026-11-01', state: 'done', completed: true, count: 1, skipped: false } as const;

describe('withDayEdit', () => {
  it('counts an offline check-in that completes the day into the weekly progress, and takes it back when undone', () => {
    const done = withDayEdit(weekly, { habitId: uid(1), date: '2026-11-01', completed: true });
    expect(done.stats.week?.done).toBe(3);
    expect(done.stats.period?.done).toBe(3);

    const undone = withDayEdit(done, { habitId: uid(1), date: '2026-11-01', completed: null });
    expect([undone.stats.week?.done, undone.stats.period?.done]).toEqual([2, 2]);
  });

  it("counts an offline check-in into a monthly habit's period, which has no week", () => {
    const monthly: Habit = {
      ...habit,
      frequency: 'monthly',
      stats: { ...habit.stats, streak: null, graceUsed: null, bestStreak: null, period: { from: '2026-11-01', to: '2026-11-30', done: 0, target: 1 } },
    };
    const done = withDayEdit(monthly, { habitId: uid(1), date: '2026-11-01', completed: true });
    expect(done.stats.period).toEqual({ from: '2026-11-01', to: '2026-11-30', done: 1, target: 1 });
    expect(done.stats.week).toBeNull();
  });

  it('leaves daily habits and edits for other days alone', () => {
    expect(withDayEdit(habit, { habitId: uid(1), date: '2026-11-01', completed: true }).stats).toBe(habit.stats);
    expect(withDayEdit(weekly, { habitId: uid(1), date: '2026-10-31', completed: true }).stats.week?.done).toBe(2);
  });

  it("puts an edit for yesterday on that day only, resting the way that day did", () => {
    const yesterday = { date: '2026-10-31', state: 'partial', completed: null, count: 1, skipped: false } as const;
    const meds: Habit = { ...habit, timesPerDay: 2, yesterday };
    const done = withDayEdit(meds, { habitId: uid(1), date: '2026-10-31', completed: null, count: 2 });
    expect(done.yesterday).toEqual({ ...yesterday, state: 'done', completed: true, count: 2 });
    expect(done.today).toBe(meds.today);

    const clear = { habitId: uid(1), date: '2026-10-31', completed: null } as const;
    expect(withDayEdit(done, clear).yesterday?.state).toBe('pending');
    expect(withDayEdit({ ...meds, yesterday: { ...yesterday, state: 'lowday' } }, clear).yesterday?.state).toBe('lowday');
    expect(withDayEdit({ ...meds, pausedToday: true }, clear).yesterday?.state).toBe('pending');
  });

  it('does not count a weekly check-in twice when the server already counted that day under a pause or low day', () => {
    const paused: Habit = {
      ...weekly,
      pausedToday: true,
      today: { date: '2026-11-01', state: 'paused', completed: true, count: 1, skipped: false },
    };
    const again = withDayEdit(paused, { habitId: uid(1), date: '2026-11-01', completed: true });
    expect(again.stats.week?.done).toBe(2);

    expect(withDayEdit(paused, { habitId: uid(1), date: '2026-11-01', completed: null }).stats.week?.done).toBe(1);

    const lowDay: Habit = { ...weekly, today: { date: '2026-11-01', state: 'lowday', completed: true, count: 1, skipped: false } };
    expect(withDayEdit(lowDay, { habitId: uid(1), date: '2026-11-01', completed: true }).stats.week?.done).toBe(2);
  });

  it('puts a cleared day back to the rest the server shows: paused, low day, off schedule, else open', () => {
    const clear = { habitId: uid(1), date: '2026-11-01', completed: null } as const;
    const paused: Habit = { ...habit, pausedToday: true, today: checkedIn };
    const restDay: Habit = { ...habit, frequency: 'weekdays', days: ['mon'], today: checkedIn };

    expect(withDayEdit(paused, clear).today).toEqual({ date: '2026-11-01', state: 'paused', completed: null, count: 0, skipped: false });
    expect(withDayEdit(restDay, clear).today.state).toBe('offday');
    expect(withDayEdit({ ...habit, today: checkedIn }, clear, true).today.state).toBe('lowday');
    expect(withDayEdit(restDay, clear, true).today.state).toBe('lowday');
    expect(withDayEdit({ ...habit, today: checkedIn }, clear).today.state).toBe('pending');
  });

  it('keeps a multi-count day at rest when its count goes back to zero while paused', () => {
    const paused: Habit = {
      ...habit,
      timesPerDay: 3,
      pausedToday: true,
      today: { date: '2026-11-01', state: 'partial', completed: null, count: 1, skipped: false },
    };
    expect(withDayEdit(paused, { habitId: uid(1), date: '2026-11-01', completed: null, count: 0 }).today.state).toBe('paused');
    expect(withDayEdit(paused, { habitId: uid(1), date: '2026-11-01', completed: null, count: 2 }).today.state).toBe('partial');
  });

  it('shows an offline slot edit with exactly those slots, and a count change filling the lowest open slot or taking back the highest', () => {
    const pills: Habit = {
      ...habit,
      timesPerDay: 3,
      today: { date: '2026-11-01', state: 'partial', completed: null, count: 1, skipped: false, slots: [2] },
    };
    const edit = { habitId: uid(1), date: '2026-11-01', completed: null } as const;

    expect(withDayEdit(pills, { ...edit, slots: [0, 2] }).today).toEqual({
      date: '2026-11-01', state: 'partial', completed: null, count: 2, skipped: false, slots: [0, 2],
    });
    expect(withDayEdit(pills, { ...edit, count: 2 }).today.slots).toEqual([0, 2]);
    expect(withDayEdit(pills, { ...edit, slots: [0, 1, 2] }).today.state).toBe('done');
    expect(withDayEdit({ ...pills, today: { ...pills.today, count: 2, slots: [0, 2] } }, { ...edit, count: 1 }).today.slots).toBeUndefined();
  });

  it('shows an offline skip as the open resting day marked skipped, and any later edit clears the mark', () => {
    const skip = { habitId: uid(1), date: '2026-11-01', completed: false } as const;
    const skipped = withDayEdit({ ...habit, today: checkedIn }, skip);
    expect(skipped.today).toEqual({ date: '2026-11-01', state: 'pending', completed: false, count: 0, skipped: true });
    expect(withDayEdit({ ...habit, pausedToday: true }, skip).today.state).toBe('paused');

    expect(withDayEdit(skipped, { habitId: uid(1), date: '2026-11-01', completed: true }).today.skipped).toBe(false);
    expect(withDayEdit(skipped, { habitId: uid(1), date: '2026-11-01', completed: null }).today.skipped).toBe(false);
    expect(withDayEdit(skipped, { habitId: uid(1), date: '2026-11-01', completed: null, count: 0 }).today.skipped).toBe(false);
  });
});

describe('DeviceStore routines in the habit cache', () => {
  const routine: Routine = {
    id: uid(5),
    name: 'Morning',
    reminderTime: null,
    reminderChannels: [],
    habitIds: [uid(1)],
    reminderExclusions: [],
    serverReminders: false,
  };
  const entry = { userId: uid(9), timeZone: 'Europe/Berlin', habits: [habit] };

  afterEach(async () => {
    await new DeviceStore().deleteHabits(entry.userId);
  });

  it('keeps the stored routines when the habit list is saved without any', async () => {
    const store = new DeviceStore();
    await store.saveHabits({ ...entry, routines: [routine] });

    await store.saveHabits({ ...entry, habits: [{ ...habit, name: 'Stretch' }] });

    const kept = await store.habits(entry.userId);
    expect(kept?.habits[0].name).toBe('Stretch');
    expect(kept?.routines).toEqual([routine]);
  });

  it('never stores the names and notes of a pill box whose text is sealed, though the list was read with them', async () => {
    const store = new DeviceStore();
    const sealed = { v: 1 as const, iv: 'aXY=', ct: 'Y3Q=' };
    const pills: Habit = {
      ...habit,
      picture: 'pills',
      pillSlots: [{ name: 'Magnesium', note: 'With food', time: '08:00' }],
      pillSlotText: sealed,
    };

    await store.saveHabits({ ...entry, habits: [pills, { ...habit, id: uid(2), pillSlots: [{ name: 'Plain', note: '', time: null }] }] });

    const stored = (await store.habits(entry.userId))!.habits as Habit[];
    expect(stored[0]!.pillSlots).toEqual([{ name: '', note: '', time: '08:00' }]);
    expect(stored[0]!.pillSlotText).toEqual(sealed);
    expect(stored[1]!.pillSlots[0]!.name).toBe('Plain');
  });

  it('stores nothing when routines arrive for a user without a cached entry', async () => {
    const store = new DeviceStore();

    await store.saveRoutines(entry.userId, [routine]);

    expect(await store.habits(entry.userId)).toBeNull();
  });

  it('adds routines to an existing entry and leaves its habits alone', async () => {
    const store = new DeviceStore();
    await store.saveHabits(entry);

    await store.saveRoutines(entry.userId, [routine]);

    expect(await store.habits(entry.userId)).toEqual({ ...entry, routines: [routine] });
  });

  it('ends with both the habits and the routines when the two saves run at once', async () => {
    const store = new DeviceStore();
    await store.saveHabits(entry);

    await Promise.all([
      store.saveRoutines(entry.userId, [routine]),
      store.saveHabits({ ...entry, habits: [{ ...habit, name: 'Stretch' }] }),
    ]);

    const kept = await store.habits(entry.userId);
    expect(kept?.habits[0].name).toBe('Stretch');
    expect(kept?.routines).toEqual([routine]);
  });
});
