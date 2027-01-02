import { uid } from '@/test/test-support';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api-client';
import { DeviceStore } from '../device-store';
import { legacyId, uuidv7 } from '../ids';
import { Http } from '../http';
import { OfflineQueue } from '../offline-queue';
import { ApiError, problemToMessage } from '../problem';
import { LocalBackend, newLocalData } from './backend';
import { LocalStore } from './store';
import type { LocalData, LocalHabit, LocalRoutine } from './types';

const now = new Date('2026-11-01T10:00:00Z');
const today = '2026-11-01';

function localHabit(n: number, overrides: Partial<LocalHabit> = {}): LocalHabit {
  return {
    id: uid(n),
    name: `Habit ${n}`,
    frequency: 'daily',
    weeklyTarget: null,
    days: null,
    timesPerDay: 1,
    reminderTime: null,
    reminderChannels: [],
    pausedFrom: null,
    pausedUntil: null,
    createdAt: '2026-10-20T08:00:00Z',
    routineId: null,
    routinePosition: null,
    ...overrides,
  };
}

function localRoutine(n: number): LocalRoutine {
  return { id: uid(n), name: `Routine ${n}`, reminderTime: null, reminderChannels: [] };
}

/** Device data as saved before 0.10.0-beta.4: no Today order and no backfill mark. */
function beforeBeta4(habits: LocalHabit[], routines: LocalRoutine[] = []): LocalData {
  const data = seed(habits);
  data.routines = routines;
  delete data.profile.todayOrder;
  delete data.profile.todayOrderRestored;
  return data;
}

function seed(habits: LocalHabit[] = []): LocalData {
  const data = newLocalData(
    { timezone: 'Europe/Berlin', theme: null },
    new Date('2026-10-01T00:00:00Z'),
  );
  data.habits = habits;
  return data;
}

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

const local = (store: LocalStore) => new LocalBackend(store, { native: false, now: () => now });

describe('LocalBackend through ApiClient', () => {
  let store: LocalStore;
  let api: ApiClient;
  let fetchSpy: ReturnType<typeof vi.fn>;

  function connect(native = false): void {
    const http = new Http({ native: false, apiBase: '' });
    http.local = new LocalBackend(store, { native, now: () => now }).handle;
    api = new ApiClient(http, new OfflineQueue(new DeviceStore()));
  }

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    fetchSpy = vi.fn(() => Promise.reject(new TypeError('no network in local mode')));
    vi.stubGlobal('fetch', fetchSpy);
    store = new LocalStore();
    connect();
  });

  afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('checks in past days and today and the habit, its days and the day stats follow, all without fetch', async () => {
    await store.replace(seed([localHabit(1)]));

    await api.setDay(uid(1), '2026-10-31', true);
    const habit = await api.setDay(uid(1), today, true);

    expect(habit.today).toEqual({ date: today, state: 'done', completed: true, count: 1, skipped: false });
    expect(habit.yesterday).toEqual({ ...habit.today, date: '2026-10-31' });
    expect(habit.stats.streak).toBe(2);
    expect((await api.getHabit(uid(1))).today.state).toBe('done');
    expect((await api.getDays(uid(1), '2026-10-31', today)).map((d) => d.state)).toEqual([
      'done',
      'done',
    ]);
    expect(await api.dayStats(today, today)).toEqual([
      { date: today, scheduled: 1, done: 1, partial: 0, showedUp: true },
    ]);

    const cleared = await api.clearDay(uid(1), today);
    expect(cleared.today.state).toBe('pending');
  });

  it('ticks exactly the slots it is given and a count change then fills or empties them like Core does', async () => {
    await store.replace(seed([localHabit(1, { timesPerDay: 3 })]));

    const evening = await api.setDaySlots(uid(1), today, [2]);
    expect(evening.today).toEqual({ date: today, state: 'partial', completed: null, count: 1, skipped: false, slots: [2] });
    expect((await api.getDays(uid(1), today, today))[0].slots).toEqual([2]);

    expect((await api.setDayCount(uid(1), today, 2)).today.slots).toEqual([0, 2]);
    expect((await api.setDayCount(uid(1), today, 1)).today.slots).toBeUndefined();
    expect((await api.setDay(uid(1), today, true)).today.count).toBe(3);

    const rejected = await rejection(api.setDaySlots(uid(1), today, [3]));
    expect(rejected.status).toBe(400);
    expect((await rejection(api.setDaySlots(uid(1), today, [1, 1]))).status).toBe(400);
  });

  it('marks a skipped day on the habit, its days and the export, and a count of 0 clears the mark', async () => {
    await store.replace(seed([localHabit(1)]));

    const skipped = await api.setDay(uid(1), today, false);
    expect(skipped.today).toEqual({ date: today, state: 'pending', completed: false, count: 0, skipped: true });
    expect((await api.getDays(uid(1), today, today))[0].skipped).toBe(true);
    const doc = JSON.parse(await (await api.exportData('json')).blob.text());
    expect(doc.logs).toEqual([{ habitId: uid(1), date: today, count: 0, completed: false, skipped: true, guildId: null, slots: [] }]);

    expect((await api.setDayCount(uid(1), today, 0)).today.skipped).toBe(false);
  });

  it('stores a language choice on the device, reads it back as the profile language and rejects anything but en or de', async () => {
    await store.replace(seed());
    vi.stubGlobal('navigator', { languages: ['en-GB'], language: 'en-GB' });

    expect((await api.getMe()).language).toBe('en');
    expect((await api.updateMe({ language: 'de' })).language).toBe('de');
    expect(localStorage.getItem('ember.language')).toBe('de');
    expect((await api.getMe()).language).toBe('de');

    const bad = await rejection(api.updateMe({ language: 'fr' } as never));
    expect(bad.status).toBe(400);
    expect(bad.type).toBe('validation');
    expect(bad.problem?.errors?.['language']).toBeTruthy();
    expect(localStorage.getItem('ember.language')).toBe('de');
    localStorage.clear();
  });

  it('answers bad input with the problem types the screens read', async () => {
    await store.replace(seed([localHabit(1, { timesPerDay: 2 })]));

    const name = await rejection(api.createHabit({ name: '   ', frequency: 'daily' }));
    expect(name.status).toBe(400);
    expect(name.type).toBe('validation');
    expect(problemToMessage(name).fields['name']).toBeTruthy();

    expect((await rejection(api.setDay(uid(1), '2026-11-02', true))).type).toBe('in_future');
    expect((await rejection(api.setDay(uid(1), '2026-10-19', true))).type).toBe('before_habit_start');
    expect((await rejection(api.setDayCount(uid(1), today, 3))).status).toBe(400);
    expect((await rejection(api.getHabit(uid(99)))).type).toBe('not_found');
    expect(
      (await rejection(api.updateMe({ timezone: 'Mars/Olympus' }))).problem?.errors?.['timezone'],
    ).toBeTruthy();
    expect(
      (
        await rejection(
          api.createHabit({
            name: 'All week',
            frequency: 'weekdays',
            days: [...'1234567'].map(() => 'mon'),
          }),
        )
      ).problem?.errors?.['days'],
    ).toBeTruthy();
  });

  it('stops at 100 habits with habit_limit', async () => {
    await store.replace(seed(Array.from({ length: 100 }, (_, i) => localHabit(i + 1))));

    const error = await rejection(api.createHabit({ name: 'One more', frequency: 'daily' }));

    expect(error.status).toBe(409);
    expect(error.type).toBe('habit_limit');
  });

  it('recomputes today after timesPerDay rises, so a done day becomes partial', async () => {
    await store.replace(seed([localHabit(1, { timesPerDay: 2 })]));
    await api.setDayCount(uid(1), today, 2);

    const habit = await api.updateHabit(uid(1), { timesPerDay: 3 });

    expect(habit.timesPerDay).toBe(3);
    expect(habit.today.state).toBe('partial');
  });

  it('clamps logged counts to one when a habit switches to weekly, like Core', async () => {
    const data = seed([localHabit(1, { timesPerDay: 3 })]);
    data.logs = [
      { habitId: uid(1), date: '2026-10-30', completed: true, count: 3 },
      { habitId: uid(1), date: '2026-10-31', completed: false, count: 2 },
    ];
    await store.replace(data);

    await api.updateHabit(uid(1), { frequency: 'weekly', timesPerDay: 1, weeklyTarget: 3 });

    expect((await store.load())?.logs).toEqual([
      { habitId: uid(1), date: '2026-10-30', completed: true, count: 1 },
      { habitId: uid(1), date: '2026-10-31', completed: true, count: 1 },
    ]);
  });

  describe('every few weeks and monthly habits', () => {
    const stored = async (n: number) => {
      const h = (await store.load())!.habits.find((x) => x.id === uid(n))!;
      return { weeklyTarget: h.weeklyTarget, periodWeeks: h.periodWeeks ?? null, periodAnchor: h.periodAnchor ?? null, reminderDay: h.reminderDay ?? null };
    };

    it('creates them like the server: once per period, anchored on the Monday of the start week, with their reminder day', async () => {
      await store.replace(seed());

      const monthly = await api.createHabit({ id: uid(1), name: 'Haircut', frequency: 'monthly', reminderDay: 31 });
      const biweekly = await api.createHabit({ id: uid(2), name: 'Sheets', frequency: 'weekly', periodWeeks: 2, reminderDay: 3 });
      const weekly = await api.createHabit({ id: uid(3), name: 'Swim', frequency: 'weekly', periodWeeks: 1 });

      expect([monthly, biweekly, weekly].map((h) => [h.frequency, h.periodWeeks, h.weeklyTarget, h.reminderDay])).toEqual([
        ['monthly', null, null, 31],
        ['weekly', 2, null, 3],
        ['weekly', 1, 3, null],
      ]);
      expect(monthly.stats).toMatchObject({ streak: null, week: null, period: { from: '2026-11-01', to: '2026-11-30', done: 0, target: 1 } });
      expect(biweekly.stats).toMatchObject({ period: { from: '2026-10-26', to: '2026-11-08', done: 0, target: 1 } });
      expect(weekly.stats).toMatchObject({ week: { done: 0, target: 3 }, period: { from: '2026-10-26', to: '2026-11-01', done: 0, target: 3 } });
      expect(await stored(2)).toEqual({ weeklyTarget: null, periodWeeks: 2, periodAnchor: '2026-10-26', reminderDay: 3 });
      expect(await stored(3)).toEqual({ weeklyTarget: 3, periodWeeks: null, periodAnchor: null, reminderDay: null });
    });

    it('refuses what the server refuses, naming the field with its message', async () => {
      await store.replace(seed());
      const errors = async (body: Omit<Parameters<typeof api.createHabit>[0], 'name'>) =>
        (await rejection(api.createHabit({ name: 'A', ...body }))).problem?.errors;

      expect(await errors({ frequency: 'weekly', periodWeeks: 2, weeklyTarget: 3 })).toEqual({ weeklyTarget: ['Only for weekly habits due every week.'] });
      expect(await errors({ frequency: 'monthly', weeklyTarget: 1 })).toEqual({ weeklyTarget: ['Only for weekly habits.'] });
      expect(await errors({ frequency: 'monthly', periodWeeks: 2 })).toEqual({ periodWeeks: ['Only for weekly habits.'] });
      expect(await errors({ frequency: 'weekly', periodWeeks: 5 })).toEqual({ periodWeeks: ['Must be between 1 and 4.'] });
      expect(await errors({ frequency: 'daily', reminderDay: 1 })).toEqual({ reminderDay: ['Only for weekly and monthly habits.'] });
      expect(await errors({ frequency: 'weekly', reminderDay: 8 })).toEqual({ reminderDay: ['Must be between 1 and 7.'] });
      expect(await errors({ frequency: 'monthly', reminderDay: 32 })).toEqual({ reminderDay: ['Must be between 1 and 31.'] });
      expect(await errors({ frequency: 'monthly', timesPerDay: 2 })).toEqual({ timesPerDay: ['Always 1 for weekly and monthly habits.'] });
      expect(await errors({ frequency: 'yearly' as never })).toEqual({ frequency: ['Must be daily, weekly, weekdays or monthly.'] });
    });

    it('changes the schedule like the server: the anchor restarts only on a new number of weeks, the reminder day stays within its frequency', async () => {
      await store.replace(
        seed([
          localHabit(1, { frequency: 'weekly', weeklyTarget: 3 }),
          localHabit(2, { frequency: 'weekly', weeklyTarget: null, periodWeeks: 2, periodAnchor: '2026-10-12', reminderDay: 3 }),
        ]),
      );

      await api.updateHabit(uid(1), { periodWeeks: 2 });
      expect(await stored(1)).toEqual({ weeklyTarget: null, periodWeeks: 2, periodAnchor: '2026-10-26', reminderDay: null });

      await api.updateHabit(uid(2), { name: 'Sheets' });
      await api.updateHabit(uid(2), { reminderDay: 5 });
      expect(await stored(2)).toEqual({ weeklyTarget: null, periodWeeks: 2, periodAnchor: '2026-10-12', reminderDay: 5 });

      expect((await api.updateHabit(uid(2), { periodWeeks: 3 })).stats).toMatchObject({
        period: { from: '2026-10-26', to: '2026-11-15', done: 0, target: 1 },
      });
      expect(await stored(2)).toEqual({ weeklyTarget: null, periodWeeks: 3, periodAnchor: '2026-10-26', reminderDay: 5 });

      await api.updateHabit(uid(2), { frequency: 'monthly' });
      expect(await stored(2)).toEqual({ weeklyTarget: null, periodWeeks: null, periodAnchor: null, reminderDay: null });

      const back = await api.updateHabit(uid(2), { frequency: 'weekly' });
      expect([back.periodWeeks, back.weeklyTarget]).toEqual([1, 3]);
    });

    it('clears the reminder day with clearReminderDay or clearReminder, never together with a new one', async () => {
      await store.replace(seed([localHabit(1, { frequency: 'monthly', reminderDay: 10, reminderTime: '09:00', reminderTimes: ['09:00'] })]));

      expect((await api.updateHabit(uid(1), { clearReminderDay: true })).reminderDay).toBeNull();
      await api.updateHabit(uid(1), { reminderDay: 10 });
      expect((await api.updateHabit(uid(1), { clearReminder: true })).reminderDay).toBeNull();
      expect((await rejection(api.updateHabit(uid(1), { reminderDay: 10, clearReminderDay: true }))).problem?.errors).toEqual({
        reminderDay: ["Can't be combined with clearReminderDay."],
      });
    });
  });

  describe('started on', () => {
    const stored = async (n: number) => (await store.load())!.habits.find((h) => h.id === uid(n))!;
    const startDateErrors = async (promise: Promise<unknown>) => (await rejection(promise)).problem?.errors;

    it('creates a habit from an earlier day, opens those days for check-ins and anchors its periods on the start week', async () => {
      await store.replace(seed());

      const habit = await api.createHabit({ id: uid(1), name: 'Read', frequency: 'daily', startDate: '2026-10-22' });
      const plain = await api.createHabit({ id: uid(2), name: 'Walk', frequency: 'daily', startDate: today });
      const biweekly = await api.createHabit({ id: uid(3), name: 'Sheets', frequency: 'weekly', periodWeeks: 2, startDate: '2026-10-14' });

      expect([habit.startDate, plain.startDate, biweekly.startDate]).toEqual(['2026-10-22', today, '2026-10-14']);
      expect((await stored(1)).startedOn).toBe('2026-10-22');
      expect(Object.keys(await stored(2))).not.toContain('startedOn');
      expect((await stored(3)).periodAnchor).toBe('2026-10-12');
      await api.setDay(uid(1), '2026-10-22', true);
      expect(await api.getDays(uid(1), '2026-10-21', '2026-10-22')).toMatchObject([
        { date: '2026-10-21', state: 'beforestart' },
        { date: '2026-10-22', state: 'done' },
      ]);
      expect((await rejection(api.setDay(uid(1), '2026-10-21', true))).problem?.type).toBe('before_habit_start');
    });

    it('refuses a start day the server refuses on create', async () => {
      await store.replace(seed());
      const errors = (body: Partial<Parameters<typeof api.createHabit>[0]>) =>
        startDateErrors(api.createHabit({ name: 'A', frequency: 'daily', ...body }));

      expect(await errors({ startDate: '2026-02-30' })).toEqual({ startDate: ['Must be a date as yyyy-MM-dd.'] });
      expect(await errors({ startDate: '2026-11-02' })).toEqual({ startDate: ["Can't be after today."] });
      expect(await errors({ startDate: '2019-12-31' })).toEqual({ startDate: ["Can't be before 2020-01-01."] });
      expect(await errors({ kind: 'letGo', startDate: '2026-11-02' })).toEqual({ startDate: ["Can't be after today."] });
      expect((await store.load())!.habits).toEqual([]);
    });

    it('moves the start day earlier or back, stores the creation day as none and keeps the period anchor', async () => {
      await store.replace(seed([localHabit(1, { frequency: 'weekly', weeklyTarget: null, periodWeeks: 2, periodAnchor: '2026-10-12' })]));

      expect((await api.updateHabit(uid(1), { startDate: '2026-09-03' })).startDate).toBe('2026-09-03');
      expect(await stored(1)).toMatchObject({ startedOn: '2026-09-03', periodAnchor: '2026-10-12' });

      expect((await api.updateHabit(uid(1), { startDate: '2026-10-20' })).startDate).toBe('2026-10-20');
      expect(Object.keys(await stored(1))).not.toContain('startedOn');
      expect((await stored(1)).periodAnchor).toBe('2026-10-12');
    });

    it("refuses a start day after the habit's first entry, its own or an account day no other habit covers, and writes nothing", async () => {
      const data = seed([localHabit(1), localHabit(2, { createdAt: '2026-10-25T08:00:00Z' })]);
      data.logs = [{ habitId: uid(1), date: '2026-10-23', completed: true, count: 1 }];
      data.habitNotes = [{ habitId: uid(1), date: '2026-10-22', text: 'Slow start' }];
      data.lowDays = ['2026-10-24'];
      await store.replace(data);

      expect(await startDateErrors(api.updateHabit(uid(1), { name: 'Later', startDate: '2026-10-23' }))).toEqual({
        startDate: ["Can't be after the first entry on 2026-10-22."],
      });
      expect((await stored(1)).name).toBe('Habit 1');

      await api.updateHabit(uid(1), { startDate: '2026-10-22' });
      expect(await startDateErrors(api.updateHabit(uid(1), { startDate: '2026-10-25' }))).toEqual({
        startDate: ["Can't be after the first entry on 2026-10-22."],
      });

      await api.updateHabit(uid(2), { startDate: '2026-10-28' });
      expect((await stored(2)).startedOn).toBe('2026-10-28');

      await store.update((d) => ({ ...d, habitNotes: [], logs: [] }));
      expect(await startDateErrors(api.updateHabit(uid(1), { startDate: '2026-10-25' }))).toEqual({
        startDate: ["Can't be after the first entry on 2026-10-24."],
      });
    });

    it('changes nothing for the current start day, even with an older account day before it', async () => {
      const data = seed([localHabit(1)]);
      data.lowDays = ['2026-10-15'];
      data.notes = [{ date: '2026-10-16', text: 'Hi', mood: null }];
      await store.replace(data);

      expect((await api.updateHabit(uid(1), { startDate: '2026-10-20' })).startDate).toBe('2026-10-20');
      expect(await startDateErrors(api.updateHabit(uid(1), { startDate: '2026-10-21' }))).toEqual({
        startDate: ["Can't be after the first entry on 2026-10-15."],
      });
    });

    it('moves a start earlier even when an account day older than every habit start is left', async () => {
      const data = seed([localHabit(1)]);
      data.lowDays = ['2026-10-15'];
      await store.replace(data);

      expect((await api.updateHabit(uid(1), { startDate: '2026-10-18' })).startDate).toBe('2026-10-18');
    });

    it('counts a let-go habit from its quit day and refuses moving that day past a slip', async () => {
      await store.replace(seed());

      const coffee = await api.createHabit({ name: 'Coffee', kind: 'letGo', frequency: 'daily', startDate: '2026-08-01' });
      expect(coffee.startDate).toBe('2026-08-01');
      expect(coffee.stats).toMatchObject({ daysFree: 93, longestStretch: 93 });

      await api.addSlip(coffee.id, '2026-09-10');
      expect(await startDateErrors(api.updateHabit(coffee.id, { startDate: '2026-09-11' }))).toEqual({
        startDate: ["Can't be after the first entry on 2026-09-10."],
      });
      expect((await api.updateHabit(coffee.id, { startDate: '2026-07-01' })).startDate).toBe('2026-07-01');
    });
  });

  it('keeps several reminder times sorted on the device, the earliest when timesPerDay drops, and refuses too many', async () => {
    connect(true);
    await store.replace(seed([]));

    const created = await api.createHabit({
      name: 'Water',
      frequency: 'daily',
      timesPerDay: 3,
      reminderTimes: ['20:00', '08:00', '13:00'],
      reminderChannels: [],
    });
    expect(created).toMatchObject({
      reminderTime: '08:00',
      reminderTimes: ['08:00', '13:00', '20:00'],
      reminderChannels: [],
    });
    expect((await api.getHabit(created.id)).reminderTimes).toEqual(['08:00', '13:00', '20:00']);

    const fewer = await api.updateHabit(created.id, { timesPerDay: 2 });
    expect(fewer.reminderTimes).toEqual(['08:00', '13:00']);

    const tooMany = await rejection(
      api.updateHabit(created.id, { reminderTimes: ['07:00', '12:00', '18:00'] }),
    );
    expect(tooMany.problem?.errors?.['reminderTimes']).toBeTruthy();
    const cleared = await api.updateHabit(created.id, { reminderTimes: [] });
    expect(cleared).toMatchObject({ reminderTime: null, reminderTimes: [] });
  });

  it('keeps a habit in one routine at a time, in the listed order, and caps routines at 10', async () => {
    await store.replace(seed([localHabit(1), localHabit(2), localHabit(3)]));

    const morning = await api.createRoutine({ name: 'Morning', habitIds: [uid(3), uid(1)] });
    const evening = await api.createRoutine({ name: 'Evening', habitIds: [uid(1)] });

    expect(morning.habitIds).toEqual([uid(3), uid(1)]);
    expect(evening.habitIds).toEqual([uid(1)]);
    expect((await api.listRoutines()).map((r) => r.habitIds)).toEqual([[uid(3)], [uid(1)]]);
    expect((await api.getHabit(uid(1))).routineId).toBe(evening.id);
    expect((await rejection(api.createRoutine({ name: 'Ghost', habitIds: [uid(42)] }))).type).toBe(
      'not_found',
    );

    for (let i = 0; i < 8; i++) await api.createRoutine({ name: `R${i}` });
    const full = await rejection(api.createRoutine({ name: 'Eleventh' }));
    expect(full.type).toBe('conflict');
    expect(full.problem?.detail).toBeTruthy();

    await api.deleteRoutine(evening.id);
    expect((await api.getHabit(uid(1))).routineId).toBeNull();
  });

  it('stores a create with its own UUIDv7 once, answering a retry with the same record, and refuses any other id', async () => {
    await store.replace(seed());
    const id = uuidv7();

    const first = await api.createHabit({ id, name: 'Walk', frequency: 'daily' });
    const retry = await api.createHabit({ id, name: 'Walk again', frequency: 'daily' });

    expect(first.id).toBe(id);
    expect(retry).toEqual(first);
    expect((await api.listHabits()).map((h) => h.id)).toEqual([id]);
    const derived = await rejection(api.createRoutine({ id: await legacyId('routine', 1), name: 'Morning' }));
    expect([derived.status, derived.type]).toEqual([422, 'invalid_id']);
    expect(await api.listRoutines()).toEqual([]);
  });

  it('saves plaintext notes with own moods and refuses archived or unknown moods', async () => {
    await store.replace(seed([localHabit(1)]));
    const calm = await api.createMood({ label: '  Calm  ', emoji: '🌿' });
    const old = await api.createMood({ label: 'Old' });
    await api.updateMood(old.id, { archived: true });

    const saved = await api.saveDayNote(today, {
      text: ' A slow walk.\nThen tea. ',
      mood: `custom:${calm.id}`,
    });

    expect(calm).toMatchObject({ label: 'Calm', emoji: '🌿', archived: false });
    expect(saved.note).toEqual({
      date: today,
      text: 'A slow walk.\nThen tea.',
      mood: `custom:${calm.id}`,
    });
    expect(await api.listDayNotes()).toEqual([saved.note]);
    expect((await rejection(api.saveDayNote(today, { mood: `custom:${old.id}` }))).type).toBe(
      'validation',
    );
    expect((await rejection(api.saveDayNote(today, { mood: `custom:${uid(99)}` }))).type).toBe(
      'validation',
    );
    expect((await rejection(api.saveDayNote('2026-11-02', { text: 'Tomorrow' }))).type).toBe(
      'in_future',
    );
  });

  it('saves a note for today without habits, while other days still need a habit and a low day stays refused', async () => {
    await store.replace(seed());

    const saved = await api.saveDayNote(today, { text: 'Rough morning.' });

    expect(saved.note).toEqual({ date: today, text: 'Rough morning.', mood: null });
    expect((await rejection(api.saveDayNote('2026-10-31', { text: 'Yesterday' }))).type).toBe(
      'before_habit_start',
    );
    expect((await rejection(api.markLowDay(today))).type).toBe('before_habit_start');
  });

  it('writes showStreaks false for a new profile, reads a missing one as true and saves the switch', async () => {
    await store.replace(seed());
    expect((await api.getMe()).showStreaks).toBe(false);

    const older = seed();
    delete older.profile.showStreaks;
    await store.replace(older);
    expect((await api.getMe()).showStreaks).toBe(true);

    expect((await api.updateMe({ showStreaks: false })).showStreaks).toBe(false);
    expect((await store.load())?.profile.showStreaks).toBe(false);
    const error = await rejection(api.updateMe({ showStreaks: 'no' as unknown as boolean }));
    expect(error.problem?.errors).toEqual({ showStreaks: ['Must be true or false.'] });
  });

  it('starts a new profile with no seen tips, reads a missing list by whether habits exist, and marks tips on the device', async () => {
    await store.replace(seed([localHabit(1)]));
    expect((await api.getMe()).tipsSeen).toEqual([]);

    const older = seed([localHabit(1)]);
    delete older.profile.tipsSeen;
    await store.replace(older);
    expect((await api.getMe()).tipsSeen).toEqual(['streaks']);
    const empty = seed();
    delete empty.profile.tipsSeen;
    await store.replace(empty);
    expect((await api.getMe()).tipsSeen).toEqual([]);

    await api.markTipSeen('routines');
    await api.markTipSeen('routines');
    expect((await store.load())?.profile.tipsSeen).toEqual(['routines']);
    expect((await rejection(api.markTipSeen('nope' as 'routines'))).problem?.errors).toEqual({
      id: ['Unknown tip.'],
    });
  });

  it('marks the streaks question seen when showStreaks is saved either way', async () => {
    await store.replace(seed([localHabit(1)]));

    expect((await api.updateMe({ showStreaks: false })).tipsSeen).toEqual(['streaks']);
  });

  it('reads a missing calm mode as off and saves the switch on the device', async () => {
    await store.replace(seed());
    expect((await api.getMe()).calmMode).toBe(false);

    expect((await api.updateMe({ calmMode: true })).calmMode).toBe(true);
    expect((await store.load())?.profile.calmMode).toBe(true);
    const error = await rejection(api.updateMe({ calmMode: 'yes' as unknown as boolean }));
    expect(error.problem?.errors).toEqual({ calmMode: ['Must be true or false.'] });
  });

  it('keeps the Today order on the device, trimmed like the API: own keys once, no routine members, null resets', async () => {
    await store.replace(
      seed([localHabit(1), localHabit(2, { routineId: uid(1), routinePosition: 0 }), localHabit(3)]),
    );
    await api.createRoutine({ id: uid(1), name: 'Morning', habitIds: [uid(2)] });
    expect((await api.getMe()).todayOrder).toBeNull();

    const kept = await api.setTodayOrder([`h:${uid(3)}`, `r:${uid(1)}`, `h:${uid(2)}`, `h:${uid(3)}`, `h:${uid(99)}`, `r:${uid(7)}`, 'x:1', `h:${uid(1)}`]);

    expect(kept).toEqual([`h:${uid(3)}`, `r:${uid(1)}`, `h:${uid(1)}`]);
    expect((await api.getMe()).todayOrder).toEqual([`h:${uid(3)}`, `r:${uid(1)}`, `h:${uid(1)}`]);
    expect(await api.setTodayOrder(null)).toBeNull();
    expect((await api.getMe()).todayOrder).toBeNull();
    const tooLong = await rejection(api.setTodayOrder(Array.from({ length: 501 }, () => `h:${uid(1)}`)));
    expect([tooLong.status, tooLong.type]).toEqual([400, 'validation']);
  });

  describe('Today order from before 0.10.0-beta.4', () => {
    const afterLive = '2026-11-20T03:00:00Z';

    it('restores the old Today order once: routines with members in routine order, then habits outside routines', async () => {
      await store.replace(
        beforeBeta4(
          [
            localHabit(1, { routineId: uid(3), routinePosition: 0 }),
            localHabit(2),
            localHabit(3, { routineId: uid(1), routinePosition: 0 }),
            localHabit(4, { kind: 'letGo', createdAt: afterLive }),
            localHabit(5, { routineId: uid(3), routinePosition: 1 }),
            localHabit(6),
          ],
          [localRoutine(3), localRoutine(2), localRoutine(1)],
        ),
      );

      expect((await api.getMe()).todayOrder).toEqual([`r:${uid(3)}`, `r:${uid(1)}`, `h:${uid(2)}`, `h:${uid(4)}`, `h:${uid(6)}`]);
      expect((await store.load())?.profile).toMatchObject({
        todayOrder: [`r:${uid(3)}`, `r:${uid(1)}`, `h:${uid(2)}`, `h:${uid(4)}`, `h:${uid(6)}`],
        todayOrderRestored: true,
      });
    });

    it('keeps sorting by time when every habit was made after beta.4 went live', async () => {
      await store.replace(
        beforeBeta4(
          [localHabit(1, { createdAt: afterLive }), localHabit(2, { createdAt: afterLive, routineId: uid(1), routinePosition: 0 })],
          [localRoutine(1)],
        ),
      );

      expect((await api.getMe()).todayOrder).toBeNull();
      expect((await store.load())?.profile.todayOrderRestored).toBe(true);
    });

    it('leaves an order the device already saved untouched', async () => {
      const data = beforeBeta4([localHabit(1), localHabit(2)]);
      data.profile.todayOrder = [`h:${uid(2)}`];
      await store.replace(data);

      expect((await api.getMe()).todayOrder).toEqual([`h:${uid(2)}`]);
      expect((await store.load())?.profile.todayOrderRestored).toBe(true);
    });

    it('runs before a write that comes before any read', async () => {
      await store.replace(beforeBeta4([localHabit(1), localHabit(2)]));

      await api.markTipSeen('streaks');

      expect((await store.load())?.profile).toMatchObject({ todayOrder: [`h:${uid(1)}`, `h:${uid(2)}`], todayOrderRestored: true });
    });

    it('does not come back after "Sort by time again"', async () => {
      await store.replace(beforeBeta4([localHabit(1), localHabit(2)]));
      expect((await api.getMe()).todayOrder).toEqual([`h:${uid(1)}`, `h:${uid(2)}`]);

      expect(await api.setTodayOrder(null)).toBeNull();

      expect((await api.getMe()).todayOrder).toBeNull();
    });

    it('never backfills a new device', async () => {
      const data = newLocalData({ timezone: 'Europe/Berlin', theme: null }, now);
      data.habits = [localHabit(1)];
      await store.replace(data);

      expect((await api.getMe()).todayOrder).toBeNull();
    });
  });

  it('saves "Offer a note after check-in" on the device, off until chosen', async () => {
    await store.replace(seed());
    expect((await api.getMe()).offerHabitNote).toBe(false);
    expect((await api.updateMe({ offerHabitNote: true })).offerHabitNote).toBe(true);
    expect((await api.getMe()).offerHabitNote).toBe(true);
  });

  it('keeps plaintext habit notes per habit and day within the API rules, and drops them with their habit', async () => {
    await store.replace(seed([localHabit(1), localHabit(2)]));

    expect(await api.saveHabitNote(uid(1), today, { text: '  Felt heavy, went anyway.  ' })).toEqual({
      habitId: uid(1),
      date: today,
      text: 'Felt heavy, went anyway.',
    });
    await api.saveHabitNote(uid(2), '2026-10-30', { text: 'Short one.' });
    expect(await api.listHabitNotes('2026-10-01', today, uid(1))).toEqual([
      { habitId: uid(1), date: today, text: 'Felt heavy, went anyway.' },
    ]);
    expect((await api.listHabitNotes('2026-10-01', today)).map((n) => n.habitId)).toEqual([uid(2), uid(1)]);

    expect((await rejection(api.saveHabitNote(uid(1), '2026-11-02', { text: 'Later' }))).type).toBe(
      'in_future',
    );
    expect((await rejection(api.saveHabitNote(uid(1), '2026-10-01', { text: 'Early' }))).type).toBe(
      'before_habit_start',
    );
    expect((await rejection(api.saveHabitNote(uid(1), today, { text: 'a'.repeat(281) }))).status).toBe(
      400,
    );
    expect((await rejection(api.saveHabitNote(uid(9), today, { text: 'Nobody' }))).type).toBe(
      'not_found',
    );
    expect(await api.saveHabitNote(uid(1), today, { text: 'a'.repeat(280) })).toMatchObject({
      text: 'a'.repeat(280),
    });

    await api.saveHabitNote(uid(1), today, null);
    expect(await api.listHabitNotes('2026-10-01', today, uid(1))).toEqual([]);
    await api.deleteHabit(uid(2));
    expect(await api.listHabitNotes('2026-10-01', today)).toEqual([]);
  });

  it('caps active moods at 20 with conflict', async () => {
    await store.replace(seed());
    for (let i = 0; i < 20; i++) await api.createMood({ label: `Mood ${i}` });

    expect((await rejection(api.createMood({ label: 'Twenty-one' }))).type).toBe('conflict');
  });

  it('answers me for the device and refuses what needs a server', async () => {
    const data = seed();
    await store.replace(data);

    expect(await api.getMe()).toMatchObject({
      id: data.profile.userId,
      email: null,
      hasPassword: false,
      timezone: 'Europe/Berlin',
      timezoneSet: true,
      localToday: today,
      consent: { given: true, policyVersion: 'device', currentPolicyVersion: 'device' },
      journal: { encrypted: false },
    });
    expect((await rejection(api.getJournalKey())).status).toBe(404);
    expect((await rejection(api.twoFactorStatus())).status).toBe(404);
    expect((await rejection(api.importData({}))).status).toBe(404);
    expect((await rejection(api.getVapidPublicKey())).status).toBe(501);
    expect((await rejection(api.exportData('csv'))).status).toBe(400);
    await api.antiforgery();
  });

  it('counts the time before the day ends for the day before and leaves saved check-ins where they are', async () => {
    let at = new Date('2026-11-01T08:59:59Z');
    const http = new Http({ native: false, apiBase: '' });
    http.local = new LocalBackend(store, { native: false, now: () => at }).handle;
    api = new ApiClient(http, new OfflineQueue(new DeviceStore()));
    await store.replace(seed([localHabit(1)]));
    await api.setDay(uid(1), today, true);
    const saved = (await store.load())?.logs;

    expect(await api.getMe()).toMatchObject({ dayEndHour: 0, localToday: today });
    expect(await api.updateMe({ dayEndHour: 10 })).toMatchObject({ dayEndHour: 10, localToday: '2026-10-31' });
    expect((await store.load())?.logs).toEqual(saved);

    expect((await api.getHabit(uid(1))).today).toMatchObject({ date: '2026-10-31', state: 'pending' });
    expect((await rejection(api.setDay(uid(1), today, true))).problem?.type).toBe('in_future');
    const added = await api.createHabit({ name: 'Read', frequency: 'daily' });
    expect(added.today.date).toBe('2026-10-31');
    expect((await api.setDay(added.id, '2026-10-31', true)).today.state).toBe('done');

    at = new Date('2026-11-01T09:00:00Z');
    expect((await api.getMe()).localToday).toBe(today);
    expect((await api.getHabit(uid(1))).today).toMatchObject({ date: today, state: 'done' });
  });

  it('refuses a day end outside midnight to noon', async () => {
    await store.replace(seed());

    for (const value of [-1, 13, 9.5, '10'])
      expect((await rejection(api.updateMe({ dayEndHour: value as number }))).problem?.errors).toEqual({
        dayEndHour: ['Must be between 0 and 12.'],
      });
    expect((await api.updateMe({ dayEndHour: 12 })).dayEndHour).toBe(12);
  });

  it('keeps the second reminder setting on the device, off until chosen, and refuses other values', async () => {
    await store.replace(seed());

    expect((await api.getMe()).secondReminderMinutes).toBe(0);
    expect((await api.updateMe({ secondReminderMinutes: 30 })).secondReminderMinutes).toBe(30);
    expect((await store.load())?.profile.secondReminderMinutes).toBe(30);
    expect((await api.updateMe({ graceDaysPerWeek: 2 })).secondReminderMinutes).toBe(30);
    const error = await rejection(api.updateMe({ secondReminderMinutes: 45 as 30 }));
    expect(error.problem?.errors).toEqual({
      secondReminderMinutes: ['Must be 0, 15, 30, 60 or 120.'],
    });
    expect((await api.getMe()).secondReminderMinutes).toBe(30);
  });

  it('exports the device data as a data document v3 backup file without recording the backup time', async () => {
    await store.replace(seed([localHabit(1)]));

    const file = await api.exportData('json');

    expect(file.fileName).toBe('ember-backup-2026-11-01.json');
    const doc = JSON.parse(await file.blob.text());
    expect(doc.formatVersion).toBe(3);
    expect(doc.habits[0]).toMatchObject({
      id: uid(1),
      name: 'Habit 1',
      timesPerDay: 1,
      routineId: null,
    });
    expect((await store.load())?.profile.lastBackupAt).toBeNull();
  });

  it('clamps exported check-in counts to the times per day', async () => {
    const data = seed([localHabit(1, { timesPerDay: 2 })]);
    data.logs = [{ habitId: uid(1), date: '2026-10-25', completed: true, count: 5 }];
    await store.replace(data);

    const doc = JSON.parse(await (await api.exportData('json')).blob.text());

    expect(doc.logs).toEqual([{ habitId: uid(1), date: '2026-10-25', count: 2, completed: true, skipped: false, guildId: null, slots: [0, 1] }]);
  });

  it('sets, keeps and clears a timer length, and refuses one the API would refuse', async () => {
    await store.replace(seed([localHabit(1), localHabit(2, { kind: 'letGo' })]));
    const refused = async (change: Promise<unknown>) => (await rejection(change)).problem?.errors;

    const created = await api.createHabit({ name: 'Walk', frequency: 'daily', timerMinutes: 240 });
    expect(created.timerMinutes).toBe(240);
    expect((await api.getHabit(uid(1))).timerMinutes).toBeNull();
    expect((await api.updateHabit(created.id, { timerMinutes: 1 })).timerMinutes).toBe(1);
    expect((await api.updateHabit(created.id, { name: 'Stroll', timerMinutes: null })).timerMinutes).toBe(1);
    expect((await api.updateHabit(created.id, { clearTimer: true })).timerMinutes).toBeNull();

    const bounds = { timerMinutes: ['Must be between 1 and 240.'] };
    expect(await refused(api.createHabit({ name: 'A', frequency: 'daily', timerMinutes: 0 }))).toEqual(bounds);
    expect(await refused(api.updateHabit(uid(1), { timerMinutes: 241 }))).toEqual(bounds);
    expect(await refused(api.updateHabit(uid(1), { timerMinutes: 1.5 }))).toEqual(bounds);
    expect(await refused(api.updateHabit(uid(1), { timerMinutes: 30, clearTimer: true }))).toEqual({
      timerMinutes: ["Can't be combined with clearTimer."],
    });
    const letGo = { timerMinutes: ['Never set for let-go habits.'] };
    expect(await refused(api.createHabit({ name: 'A', kind: 'letGo', frequency: 'daily', timerMinutes: 30 }))).toEqual(letGo);
    expect(await refused(api.updateHabit(uid(2), { timerMinutes: 30 }))).toEqual(letGo);
    expect((await api.getHabit(uid(2))).timerMinutes).toBeNull();
  });

  it('gives a picture its default portion on create and keeps an edited portion when the same picture is resent', async () => {
    await store.replace(seed());
    const portion = (h: { picture?: unknown; portionAmount?: unknown; portionUnit?: unknown }) => [h.picture, h.portionAmount, h.portionUnit];

    const created = await api.createHabit({ name: 'Water', frequency: 'daily', picture: 'bottle', pictureOfferAnswered: true });
    expect(portion(created)).toEqual(['bottle', 250, 'ml']);
    expect(created.pictureOfferAnswered).toBe(true);

    expect(portion(await api.updateHabit(created.id, { portionAmount: 330, portionUnit: 'ml' }))).toEqual(['bottle', 330, 'ml']);
    expect(portion(await api.updateHabit(created.id, { name: 'Drink water', picture: 'bottle' }))).toEqual(['bottle', 330, 'ml']);
    expect(portion(await api.updateHabit(created.id, { picture: 'trail' }))).toEqual(['trail', 10, 'min']);
    expect(portion(await api.updateHabit(created.id, { picture: 'pills' }))).toEqual(['pills', null, null]);
    expect(portion(await api.updateHabit(created.id, { clearPicture: true }))).toEqual([null, null, null]);
  });

  it('refuses picture changes the API would refuse and writes nothing, and never takes an offer answer back', async () => {
    await store.replace(seed([localHabit(1, { picture: 'shelf', portionAmount: 20, portionUnit: 'pages', pictureOfferAnswered: true }), localHabit(2, { kind: 'letGo' })]));
    const refused = async (change: Promise<unknown>) => (await rejection(change)).problem?.errors;

    expect(await refused(api.updateHabit(uid(1), { name: 'Read more', picture: 'shelf', portionAmount: 15, portionUnit: 'm' }))).toEqual({
      portionUnit: ['Must be min or pages for shelf.'],
    });
    expect(await refused(api.updateHabit(uid(1), { picture: 'bottle', clearPicture: true }))).toEqual({
      picture: ["Can't be combined with clearPicture."],
    });
    expect(await refused(api.createHabit({ name: 'A', frequency: 'daily', portionAmount: 250, portionUnit: 'ml' }))).toEqual({
      portionAmount: ['Choose a picture first.'],
    });
    expect(await refused(api.updateHabit(uid(2), { picture: 'kindling' }))).toEqual({ picture: ['Never set for let-go habits.'] });

    const kept = await api.updateHabit(uid(1), { pictureOfferAnswered: false });
    expect([kept.name, kept.picture, kept.portionAmount, kept.portionUnit, kept.pictureOfferAnswered]).toEqual(['Habit 1', 'shelf', 20, 'pages', true]);
  });

  it("keeps each habit's note offer: on by default and for habits stored before it, off once patched, unchanged when not sent", async () => {
    await store.replace(seed([localHabit(1)]));
    expect((await store.load())?.habits[0]).not.toHaveProperty('offerNote');
    expect((await api.getHabit(uid(1))).offerNote).toBe(true);

    const created = await api.createHabit({ name: 'Read', frequency: 'daily' });
    expect(created.offerNote).toBe(true);
    expect((await api.createHabit({ name: 'Stretch', frequency: 'daily', offerNote: false })).offerNote).toBe(false);

    expect((await api.updateHabit(created.id, { offerNote: false })).offerNote).toBe(false);
    expect((await api.updateHabit(created.id, { name: 'Read more' })).offerNote).toBe(false);
    expect((await api.listHabits()).find((h) => h.id === created.id)?.offerNote).toBe(false);

    const refused = await rejection(api.updateHabit(uid(1), { offerNote: 'no' as unknown as boolean }));
    expect(refused.problem?.errors).toEqual({ offerNote: ['Must be true or false.'] });
    expect((await api.getHabit(uid(1))).offerNote).toBe(true);
  });

  it('stores pill slots trimmed, keeps them when missing, clears them with [] and when the picture leaves pills', async () => {
    await store.replace(seed());
    const created = await api.createHabit({
      name: 'Vitamins',
      frequency: 'daily',
      timesPerDay: 2,
      picture: 'pills',
      pillSlots: [{ name: ' Morning ', note: 'Vitamin D, magnesium' }, { name: '', note: ' ' }],
    });
    expect(created.pillSlots).toEqual([{ name: 'Morning', note: 'Vitamin D, magnesium', time: null }]);

    expect((await api.updateHabit(created.id, { name: 'Pills', timesPerDay: 1 })).pillSlots).toEqual([
      { name: 'Morning', note: 'Vitamin D, magnesium', time: null },
    ]);
    expect((await api.updateHabit(created.id, { pillSlots: [] })).pillSlots).toEqual([]);
    await api.updateHabit(created.id, { pillSlots: [{ name: '', note: 'Iron' }] });
    expect((await api.updateHabit(created.id, { picture: 'kindling' })).pillSlots).toEqual([]);
    await api.updateHabit(created.id, { picture: 'pills', pillSlots: [{ name: 'Bedtime', note: '' }] });
    expect((await api.updateHabit(created.id, { clearPicture: true })).pillSlots).toEqual([]);
    expect((await store.load())?.habits.find((h) => h.id === created.id)).not.toHaveProperty('pillSlots');
  });

  it('keeps a time per pill slot as the API does, also for bodies and data from before slot times', async () => {
    const before = [
      { name: 'Morning', note: '' },
      { name: 'Evening', note: '' },
    ];
    await store.replace(
      seed([localHabit(1, { picture: 'pills', timesPerDay: 2, pillSlots: before, reminderTime: '08:00', reminderTimes: ['08:00', '20:00'] })]),
    );
    const refused = async (change: Promise<unknown>) => (await rejection(change)).problem?.errors;

    expect((await api.getHabit(uid(1))).pillSlots).toEqual([
      { name: 'Morning', note: '', time: '08:00' },
      { name: 'Evening', note: '', time: '20:00' },
    ]);
    const renamed = await api.updateHabit(uid(1), { pillSlots: [{ name: 'Breakfast', note: '' }] });
    expect([renamed.pillSlots, renamed.reminderTimes]).toEqual([
      [
        { name: 'Breakfast', note: '', time: '08:00' },
        { name: '', note: '', time: '20:00' },
      ],
      ['08:00', '20:00'],
    ]);
    const evening = await api.updateHabit(uid(1), {
      pillSlots: [
        { name: 'Breakfast', note: '', time: null },
        { name: '', note: '', time: '20:00' },
      ],
    });
    expect([evening.reminderTimes, evening.reminderTime]).toEqual([['20:00'], '20:00']);
    expect((await store.load())?.habits[0]!.pillSlots).toEqual([
      { name: 'Breakfast', note: '' },
      { name: '', note: '', time: '20:00' },
    ]);

    const order = 'Each time must be later than the slot times above it.';
    const slots = (...times: string[]) => times.map((time) => ({ name: '', note: '', time }));
    expect(await refused(api.updateHabit(uid(1), { pillSlots: slots('20:00', '08:00') }))).toEqual({ pillSlots: [order] });
    expect(await refused(api.updateHabit(uid(1), { pillSlots: slots('8am') }))).toEqual({ pillSlots: ['Each time must be a time as HH:mm.'] });
    expect(await refused(api.updateHabit(uid(1), { pillSlots: slots('') }))).toEqual({ pillSlots: ['Each time must be a time as HH:mm.'] });
    expect(
      await refused(api.createHabit({ name: 'Iron', frequency: 'daily', picture: 'pills', pillSlots: slots('') })),
    ).toEqual({ pillSlots: ['Each time must be a time as HH:mm.'] });
    expect(await refused(api.updateHabit(uid(1), { pillSlots: slots('08:00'), reminderTimes: ['09:00'] }))).toEqual({
      reminderTimes: ["Must be the pill slots' times."],
    });
    expect((await api.getHabit(uid(1))).reminderTimes).toEqual(['20:00']);

    const created = await api.createHabit({
      name: 'Iron',
      frequency: 'daily',
      timesPerDay: 2,
      picture: 'pills',
      pillSlots: [{ name: '', note: '', time: null }, ...slots('21:00')],
    });
    expect(created.reminderTimes).toEqual(['21:00']);
    const older = await api.createHabit({
      name: 'Zinc',
      frequency: 'daily',
      timesPerDay: 2,
      picture: 'pills',
      reminderTimes: ['20:00', '08:00'],
      pillSlots: [{ name: 'Morning', note: '' }],
    });
    expect(older.pillSlots).toEqual([
      { name: 'Morning', note: '', time: '08:00' },
      { name: '', note: '', time: '20:00' },
    ]);
  });

  it('refuses pill slots the API would refuse and writes nothing', async () => {
    await store.replace(seed([localHabit(1, { picture: 'bottle', portionAmount: 250, portionUnit: 'ml' })]));
    const refused = async (change: Promise<unknown>) => (await rejection(change)).problem?.errors;
    const one = [{ name: 'Morning', note: '' }];

    expect(await refused(api.updateHabit(uid(1), { name: 'Drink', pillSlots: one }))).toEqual({ pillSlots: ['Only for the pills picture.'] });
    expect(await refused(api.createHabit({ name: 'A', frequency: 'daily', pillSlots: one }))).toEqual({
      pillSlots: ['Only for the pills picture.'],
    });
    const eleven = Array.from({ length: 11 }, (_, i) => ({ name: `${i + 1}`, note: '' }));
    expect(await refused(api.updateHabit(uid(1), { picture: 'pills', pillSlots: eleven }))).toEqual({ pillSlots: ['At most 10 slots.'] });
    expect(await refused(api.updateHabit(uid(1), { picture: 'pills', pillSlots: [{ name: 'a'.repeat(25), note: '' }] }))).toEqual({
      pillSlots: ['Each name is at most 24 characters.'],
    });
    expect(await refused(api.updateHabit(uid(1), { picture: 'pills', pillSlots: [{ name: '', note: 'a'.repeat(81) }] }))).toEqual({
      pillSlots: ['Each note is at most 80 characters.'],
    });

    const kept = await api.updateHabit(uid(1), { pillSlots: [{ name: ' ', note: '' }] });
    expect([kept.name, kept.picture, kept.pillSlots]).toEqual(['Habit 1', 'bottle', []]);
  });

  it('keeps suggest pictures and units, defaulting to on and metric, and refuses another unit system', async () => {
    await store.replace(seed());

    expect(await api.getMe()).toMatchObject({ suggestPictures: true, units: 'metric' });
    expect(await api.updateMe({ suggestPictures: false, units: 'imperial' })).toMatchObject({ suggestPictures: false, units: 'imperial' });
    expect((await rejection(api.updateMe({ units: 'nautical' as never }))).problem?.errors).toEqual({ units: ['Must be metric or imperial.'] });
    expect(await api.getMe()).toMatchObject({ suggestPictures: false, units: 'imperial' });
  });

  describe('let-go habits', () => {
    const letGo = (id = 1) => localHabit(id, { kind: 'letGo' });

    it('creates a let-go habit as daily and records, counts, merges and undoes slips without fetch', async () => {
      await store.replace(seed());

      const created = await api.createHabit({ name: 'Coffee', kind: 'letGo', frequency: 'daily' });
      expect(created).toMatchObject({ kind: 'letGo', frequency: 'daily', timesPerDay: 1 });

      await api.addSlip(created.id, '2026-11-01', 'tired');
      const after = await api.addSlip(created.id, '2026-11-01', 'sad');
      expect(after.kind === 'letGo' && after.today).toMatchObject({
        date: today,
        state: 'slipped',
        slips: 2,
      });
      expect(await api.getSlips(created.id, '2026-10-30', today)).toEqual([
        { date: today, count: 2, reasons: ['tired', 'sad'] },
      ]);

      const undone = await api.clearSlips(created.id, today);
      expect(undone.kind === 'letGo' && undone.today.state).toBe('free');
      expect(await api.getSlips(created.id, '2026-10-30', today)).toEqual([]);
      expect((await api.clearSlips(created.id, today)).id).toBe(created.id);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('answers a bad slip with a validation problem on the field at fault', async () => {
      await store.replace(seed([letGo(1), localHabit(2)]));

      const reason = await rejection(api.addSlip(uid(1), today, 'angry' as never));
      expect(reason.status).toBe(400);
      expect(reason.type).toBe('validation');
      expect(reason.problem?.errors?.['reason']).toBeTruthy();
      expect(
        (await rejection(api.addSlip(uid(1), '2026-11-02'))).problem?.errors?.['date'],
      ).toBeTruthy();
      expect(
        (await rejection(api.addSlip(uid(1), '2026-10-19'))).problem?.errors?.['date'],
      ).toBeTruthy();
      expect((await rejection(api.addSlip(uid(2), today))).problem?.errors?.['kind']).toBeTruthy();
      expect((await rejection(api.clearSlips(uid(2), today))).problem?.errors?.['kind']).toBeTruthy();
      expect((await rejection(api.addSlip(uid(99), today))).type).toBe('not_found');
      expect(await api.getSlips(uid(2), '2026-10-30', today)).toEqual([]);
      expect((await store.load())?.slips ?? []).toEqual([]);
    });

    it('marks and unmarks a free day "made it" without changing any stat', async () => {
      await store.replace(seed([letGo(1)]));
      const before = await api.getHabit(uid(1));

      await api.markMadeIt(uid(1), '2026-10-28');
      const marked = await api.markMadeIt(uid(1), today);
      expect(marked.today).toEqual({ date: today, state: 'free', slips: 0, madeIt: true });
      expect(marked.stats).toEqual(before.stats);
      expect((await api.markMadeIt(uid(1), today)).today.madeIt).toBe(true);
      expect(await api.getMadeIt(uid(1), '2026-10-20', today)).toEqual([{ date: '2026-10-28' }, { date: today }]);
      expect(await api.getMadeIt(uid(1), '2026-10-29', today)).toEqual([{ date: today }]);

      const cleared = await api.clearMadeIt(uid(1), today);
      expect(cleared.today.madeIt).toBe(false);
      expect((await api.clearMadeIt(uid(1), today)).today.madeIt).toBe(false);
      expect(await api.getMadeIt(uid(1), '2026-10-20', today)).toEqual([{ date: '2026-10-28' }]);
    });

    it('refuses a "made it" mark in the contract order, naming the field and saving nothing', async () => {
      const paused = localHabit(3, { kind: 'letGo', pausedFrom: '2026-10-28', pausedUntil: '2026-10-30' });
      const data = seed([letGo(1), localHabit(2), paused]);
      data.slips = [{ habitId: uid(1), date: '2026-10-25', count: 1, reasons: [] }];
      await store.replace(data);
      const errors = async (habitId: string, date: string) =>
        (await rejection(api.markMadeIt(habitId, date))).problem?.errors;

      expect(await errors(uid(99), '2026-13-01')).toEqual({ date: [expect.any(String)] });
      expect((await rejection(api.markMadeIt(uid(99), today))).type).toBe('not_found');
      expect(await errors(uid(2), '2026-11-02')).toEqual({ kind: ['Only for let-go habits.'] });
      expect(await errors(uid(1), '2026-11-02')).toEqual({ date: ["Can't be after today."] });
      expect(await errors(uid(1), '2026-10-19')).toEqual({ date: ["Can't be before the habit's start."] });
      expect(await errors(uid(3), '2026-10-29')).toEqual({ date: ["Can't be on a paused day."] });
      expect(await errors(uid(1), '2026-10-25')).toEqual({ date: ['That day has a slip noted.'] });
      expect((await rejection(api.clearMadeIt(uid(2), today))).problem?.errors?.['kind']).toBeTruthy();
      expect(await api.getMadeIt(uid(2), '2026-10-20', today)).toEqual([]);
      expect((await store.load())?.madeIt ?? []).toEqual([]);
    });

    it('clears the mark when a slip is noted that day, and removing the slip does not bring it back', async () => {
      await store.replace(seed([letGo(1)]));
      await api.markMadeIt(uid(1), today);
      await api.markMadeIt(uid(1), '2026-10-30');

      const slipped = await api.addSlip(uid(1), today);
      expect(slipped.today).toMatchObject({ state: 'slipped', madeIt: false });
      const undone = await api.clearSlips(uid(1), today);
      expect(undone.today).toMatchObject({ state: 'free', madeIt: false });
      expect(await api.getMadeIt(uid(1), '2026-10-20', today)).toEqual([{ date: '2026-10-30' }]);
    });

    it('clearing slips also clears a mark left on that day', async () => {
      const data = seed([letGo(1)]);
      data.slips = [{ habitId: uid(1), date: '2026-10-30', count: 1, reasons: [] }];
      data.madeIt = [
        { habitId: uid(1), date: '2026-10-30' },
        { habitId: uid(1), date: '2026-10-29' },
      ];
      await store.replace(data);

      await api.clearSlips(uid(1), '2026-10-30');

      expect((await store.load())?.madeIt).toEqual([{ habitId: uid(1), date: '2026-10-29' }]);
    });

    it('exports the marks and drops them with the habit', async () => {
      const data = seed([letGo(1), letGo(2)]);
      data.madeIt = [
        { habitId: uid(2), date: '2026-10-26' },
        { habitId: uid(1), date: '2026-10-27' },
      ];
      await store.replace(data);
      const exported = async () => JSON.parse(await (await api.exportData('json')).blob.text()).madeItDays;

      expect(await exported()).toEqual([
        { habitId: uid(1), date: '2026-10-27' },
        { habitId: uid(2), date: '2026-10-26' },
      ]);
      await api.deleteHabit(uid(1));
      expect(await exported()).toEqual([{ habitId: uid(2), date: '2026-10-26' }]);
      expect((await store.load())?.madeIt).toEqual([{ habitId: uid(2), date: '2026-10-26' }]);
    });

    it('refuses check-ins on a let-go habit with a problem on kind', async () => {
      await store.replace(seed([letGo()]));

      expect((await rejection(api.setDay(uid(1), today, true))).problem?.errors?.['kind']).toBeTruthy();
    });

    it('refuses a schedule, a second reminder time or a routine for a let-go habit, naming the field', async () => {
      await store.replace(seed([letGo(1), localHabit(2)]));

      const field = async (body: Parameters<typeof api.createHabit>[0]) =>
        Object.keys((await rejection(api.createHabit(body))).problem?.errors ?? {});
      expect(
        await field({ name: 'A', kind: 'letGo', frequency: 'weekly', weeklyTarget: 2 }),
      ).toContain('frequency');
      expect(await field({ name: 'A', kind: 'letGo', frequency: 'daily', timesPerDay: 2 })).toEqual(
        ['timesPerDay'],
      );
      expect(
        await field({ name: 'A', kind: 'letGo', frequency: 'daily', weeklyTarget: 2 }),
      ).toEqual(['weeklyTarget']);
      expect(
        await field({
          name: 'A',
          kind: 'letGo',
          frequency: 'daily',
          reminderTimes: ['08:00', '20:00'],
        }),
      ).toEqual(['reminderTimes']);
      expect(
        (await rejection(api.updateHabit(uid(1), { timesPerDay: 3 }))).problem?.errors?.['timesPerDay'],
      ).toBeTruthy();
      expect(
        (await rejection(api.updateHabit(uid(2), { kind: 'letGo' } as never))).problem?.errors?.['kind'],
      ).toBeTruthy();
      expect(
        (await rejection(api.createRoutine({ name: 'Night', habitIds: [uid(1)] }))).problem?.errors?.[
          'habitIds'
        ],
      ).toBeTruthy();
    });

    it('exports kind letGo and its slips, and drops the slips with the habit', async () => {
      const data = seed([letGo(1), localHabit(2)]);
      data.slips = [{ habitId: uid(1), date: '2026-10-25', count: 2, reasons: ['lonely'] }];
      await store.replace(data);

      const doc = JSON.parse(await (await api.exportData('json')).blob.text());
      expect(doc.habits.map((h: { kind: string }) => h.kind)).toEqual(['letGo', 'build']);
      expect(doc.slips).toEqual([
        { habitId: uid(1), date: '2026-10-25', count: 2, reasons: ['lonely'] },
      ]);

      await api.deleteHabit(uid(1));
      expect(JSON.parse(await (await api.exportData('json')).blob.text()).slips).toEqual([]);
    });
  });

  describe('pausing', () => {
    it('pauses from today until a day, drops a pause that began today on resume and keeps the past part of an older one', async () => {
      await store.replace(
        seed([
          localHabit(1),
          localHabit(2, { pausedFrom: '2026-10-30', pausedUntil: '2026-11-05' }),
        ]),
      );

      expect(await api.pauseHabit(uid(1), '2026-11-05')).toMatchObject({
        pausedFrom: today,
        pausedUntil: '2026-11-05',
        pausedToday: true,
      });
      expect(await api.pauseHabit(uid(1), null)).toMatchObject({
        pausedFrom: null,
        pausedUntil: null,
        pausedToday: false,
      });
      expect(await api.pauseHabit(uid(2), null)).toMatchObject({
        pausedFrom: '2026-10-30',
        pausedUntil: '2026-10-31',
        pausedToday: false,
      });
    });

    it('refuses a day before today, a bad day and an unknown habit', async () => {
      await store.replace(seed([localHabit(1)]));

      const past = await rejection(api.pauseHabit(uid(1), '2026-10-31'));
      expect(past.type).toBe('validation');
      expect(past.problem?.errors).toEqual({ until: ["Can't be before today."] });
      expect(
        (await rejection(api.pauseHabit(uid(1), 'tomorrow'))).problem?.errors,
      ).toHaveProperty('until');
      expect((await rejection(api.pauseHabit(uid(42), '2026-11-05'))).type).toBe('not_found');
    });
  });

  it('lists all habits, let-go ones too, in creation order as GET /habits/:id shows them', async () => {
    await store.replace(
      seed([localHabit(1), localHabit(2, { kind: 'letGo' })]),
    );
    await api.setDay(uid(1), today, true);

    const list = await api.listHabits();

    expect(list.map((h) => h.id)).toEqual([uid(1), uid(2)]);
    expect(list).toEqual([await api.getHabit(uid(1)), await api.getHabit(uid(2))]);
    expect(list[0]?.today.state).toBe('done');
  });

  it('accepts the device consent and the DM reminders resume as no-ops, and refuses another policy version', async () => {
    const data = seed();
    await store.replace(data);

    await api.giveConsent('device', true);
    await api.resumeDmReminders();
    const other = await rejection(api.giveConsent('2', true));

    expect(other.problem?.errors).toEqual({ policyVersion: ['Not the current policy version.'] });
    expect((await api.getMe()).consent).toMatchObject({ given: true, withdrawnAt: null });
  });

  /**
   * Parity finding: the API contract answers 400 on `ageConfirmed` unless it is true; the local backend accepts
   * any value.
   */
  it('accepts consent without the age confirmation', async () => {
    await store.replace(seed());

    await expect(api.giveConsent('device', false)).resolves.toBeUndefined();
  });

  describe('routines', () => {
    it('renames a routine, sets and clears its reminder and replaces its members', async () => {
      await store.replace(seed([localHabit(1), localHabit(2)]));
      const routine = await api.createRoutine({ name: 'Morning', habitIds: [uid(1)] });

      const changed = await api.updateRoutine(routine.id, {
        name: '  Evening  ',
        reminderTime: '21:30',
        habitIds: [uid(2)],
      });
      expect(changed).toMatchObject({ name: 'Evening', reminderTime: '21:30', habitIds: [uid(2)] });
      expect((await api.getHabit(uid(1))).routineId).toBeNull();

      const cleared = await api.updateRoutine(routine.id, { clearReminder: true });
      expect(cleared).toMatchObject({ name: 'Evening', reminderTime: null, habitIds: [uid(2)] });
    });

    it('refuses an empty name, a clear mixed with a time, a bad time and an unknown routine', async () => {
      await store.replace(seed());
      const routine = await api.createRoutine({ name: 'Morning' });

      expect(
        (await rejection(api.updateRoutine(routine.id, { name: '  ' }))).problem?.errors,
      ).toHaveProperty('name');
      expect(
        (
          await rejection(
            api.updateRoutine(routine.id, { reminderTime: '08:00', clearReminder: true }),
          )
        ).problem?.errors,
      ).toEqual({ reminderTime: ["Can't be combined with clearReminder."] });
      expect(
        (await rejection(api.updateRoutine(routine.id, { reminderTime: '8am' }))).problem?.errors,
      ).toHaveProperty('reminderTime');
      expect((await rejection(api.updateRoutine(uid(99), { name: 'Ghost' }))).type).toBe('not_found');
    });

    /**
     * Parity finding: the API contract ignores `reminderChannels` in request bodies without validating them; the
     * local backend answers 400 for an unknown channel.
     */
    it('refuses an unknown reminder channel', async () => {
      await store.replace(seed());
      const routine = await api.createRoutine({ name: 'Morning' });

      const error = await rejection(
        api.updateRoutine(routine.id, { reminderChannels: ['carrier-pigeon'] as never }),
      );

      expect(error.problem?.errors).toHaveProperty('reminderChannels');
    });

    it('reorders routines, and refuses a repeated id, a missing routine or a non-list', async () => {
      await store.replace(seed());
      const a = await api.createRoutine({ name: 'A' });
      const b = await api.createRoutine({ name: 'B' });

      await api.setRoutineOrder([b.id, a.id]);
      expect((await api.listRoutines()).map((r) => r.id)).toEqual([b.id, a.id]);

      expect((await rejection(api.setRoutineOrder([a.id, a.id]))).problem?.errors).toHaveProperty(
        'ids',
      );
      expect((await rejection(api.setRoutineOrder([a.id]))).type).toBe('conflict');
      expect((await rejection(api.setRoutineOrder([a.id, uid(99)]))).type).toBe('conflict');
      expect((await api.listRoutines()).map((r) => r.id)).toEqual([b.id, a.id]);
      expect((await local(store).handle('PUT', '/api/routines/order', {})).status).toBe(400);
    });
  });

  describe('low days', () => {
    it('lists the marked days in the range oldest first, ends at today by default and forgets a cleared day', async () => {
      await store.replace(seed([localHabit(1)]));
      for (const day of ['2026-10-30', '2026-10-25', today]) await api.markLowDay(day);

      expect(await api.listLowDays()).toEqual(['2026-10-25', '2026-10-30', today]);
      expect(await api.listLowDays('2026-10-26', '2026-10-30')).toEqual(['2026-10-30']);

      await api.clearLowDay('2026-10-30');
      await api.clearLowDay('2026-10-29');
      expect(await api.listLowDays()).toEqual(['2026-10-25', today]);
    });

    it('defaults to the 366 days ending at the to date', async () => {
      const data = seed([localHabit(1)]);
      data.lowDays = ['2025-10-31', '2025-11-01'];
      await store.replace(data);

      expect(await api.listLowDays(undefined, today)).toEqual(['2025-11-01']);
    });

    it('refuses a future or too early day to mark, a from after to and a bad range', async () => {
      await store.replace(seed([localHabit(1)]));

      expect((await rejection(api.markLowDay('2026-11-02'))).type).toBe('in_future');
      expect((await rejection(api.markLowDay('2026-10-19'))).type).toBe('before_habit_start');
      expect(
        (await rejection(api.listLowDays('2026-11-01', '2026-10-01'))).problem?.errors,
      ).toEqual({
        from: ["Can't be after to."],
      });
      const raw = local(store);
      expect((await raw.handle('GET', '/api/low-days?from=nope', undefined)).status).toBe(400);
    });
  });

  describe('weekly stats', () => {
    it('sums the seven days ending yesterday per habit and leaves let-go habits out', async () => {
      await store.replace(
        seed([localHabit(1), localHabit(2, { frequency: 'weekly', weeklyTarget: 2 })]),
      );
      for (const day of ['2026-10-30', '2026-10-31', today]) await api.setDay(uid(1), day, true);
      await api.setDay(uid(2), '2026-10-29', true);

      const stats = await api.weeklyStats();

      expect(stats.habits).toEqual([
        { habitId: uid(1), name: 'Habit 1', done: 2, possible: 7, streak: 3 },
        { habitId: uid(2), name: 'Habit 2', done: 1, possible: 2, streak: null },
      ]);
      expect([stats.totalDone, stats.totalPossible]).toEqual([3, 9]);
      expect(stats.headline).not.toBe('');
      expect(stats.footer).not.toBe('');
    });

    /**
     * Parity finding: the API contract answers empty `headline` and `footer` when nothing was possible that week;
     * the local backend answers the quiet-week lines.
     */
    it('answers the quiet-week lines when no habit was possible', async () => {
      await store.replace(seed());

      const stats = await api.weeklyStats();

      expect(stats).toMatchObject({ totalDone: 0, totalPossible: 0, habits: [] });
      expect(stats.headline).not.toBe('');
    });
  });

  it('lists the habit templates with the contract fields, a weekly target only on weekly ones', async () => {
    const templates = await api.listTemplates();

    expect(templates.length).toBeGreaterThan(0);
    for (const template of templates) {
      expect(template).toMatchObject({
        key: expect.any(String),
        name: expect.any(String),
        description: expect.any(String),
        suggestedReminderTime: expect.stringMatching(/^\d\d:\d\d$/),
      });
      expect(template.weeklyTarget === null).toBe(template.frequency === 'daily');
    }
  });

  it('lists moods oldest first with archived ones marked, and a deleted note leaves the journal', async () => {
    await store.replace(seed([localHabit(1)]));
    const first = await api.createMood({ label: 'Calm' });
    const second = await api.createMood({ label: 'Tired' });
    await api.updateMood(first.id, { archived: true });
    await api.saveDayNote(today, { text: 'Hello' });

    expect(
      (await api.listMoods()).map((m) => [m.id, 'label' in m ? m.label : null, m.archived]),
    ).toEqual([
      [first.id, 'Calm', true],
      [second.id, 'Tired', false],
    ]);

    expect((await api.saveDayNote(today, null)).note).toBeNull();
    expect(await api.listDayNotes()).toEqual([]);
    expect((await api.saveDayNote(today, null)).note).toBeNull();
  });

  describe('requests the API would answer differently', () => {
    const problem = async (response: Response) => ({
      status: response.status,
      type: response.headers.get('Content-Type'),
      body: await response.json(),
    });

    it('answers an unknown route or a wrong method with 404 not_found as a problem document', async () => {
      await store.replace(seed());
      const raw = local(store);

      for (const [method, url] of [
        ['GET', '/api/nothing-here'],
        ['DELETE', '/api/me'],
        ['GET', '/api/habits/abc'],
      ] as const) {
        expect(await problem(await raw.handle(method, url, undefined))).toEqual({
          status: 404,
          type: 'application/problem+json',
          body: { type: 'not_found', status: 404 },
        });
      }
    });

    it('answers a bad or undecodable date in the path with 400 validation on date', async () => {
      await store.replace(seed([localHabit(1)]));
      const raw = local(store);

      for (const [method, url] of [
        ['PUT', '/api/low-days/2026-13-45'],
        ['DELETE', '/api/day-notes/not-a-date'],
        ['PUT', `/api/habits/${uid(1)}/days/%E0%A4%A`],
      ] as const) {
        const answer = await problem(
          await raw.handle(method, url, method === 'PUT' ? {} : undefined),
        );
        expect(answer.status).toBe(400);
        expect(answer.body).toMatchObject({
          type: 'validation',
          errors: { date: ['Must be a date as yyyy-MM-dd.'] },
        });
      }
    });

    it('answers 401 unauthenticated while the device has no data', async () => {
      const answer = await problem(await local(store).handle('GET', '/api/habits', undefined));

      expect(answer).toMatchObject({ status: 401, body: { type: 'unauthenticated' } });
    });
  });

  it.each([
    [false, []],
    [true, ['mobile']],
  ])(
    'gives new habits and routines the reminder channels of the build (native %s)',
    async (native, channels) => {
      await store.replace(seed());
      connect(native);

      expect(
        (await api.createHabit({ name: 'Read', frequency: 'daily' })).reminderChannels,
      ).toEqual(channels);
      expect((await api.createRoutine({ name: 'Night' })).reminderChannels).toEqual(channels);
    },
  );
});
