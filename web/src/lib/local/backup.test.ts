import { uid } from '@/test/test-support';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { isNewId } from '../ids';
import { reminderTimesOf } from '../models';
import { newLocalData } from './backend';
import { BackupService } from './backup';
import { LocalStore } from './store';
import type { LocalData, LocalHabit, ParsedBackup } from './types';

/** `data` as the backup file format v2 that devices wrote before data document v3. */
function v2File(data: LocalData): Record<string, unknown> {
  const order = (habitId: string) => data.habits.findIndex((h) => h.id === habitId);
  return {
    format_version: 2,
    settings: { timezone: data.profile.timezone, grace_days_per_week: data.profile.graceDaysPerWeek, theme: data.profile.theme },
    habits: data.habits.map((h) => ({
      id: h.id,
      kind: h.kind === 'letGo' ? 'let_go' : 'build',
      name: h.name,
      frequency: h.frequency,
      weekly_target: h.weeklyTarget,
      reminder_time: h.reminderTime,
      reminder_times: reminderTimesOf(h),
      paused_until: h.pausedUntil,
      paused_from: h.pausedFrom,
      created_at: h.createdAt,
      reminder_channels: h.reminderChannels,
      days: h.days,
      times_per_day: h.timesPerDay,
      timer_minutes: h.timerMinutes ?? null,
      picture: h.picture ?? null,
      portion_amount: h.portionAmount ?? null,
      portion_unit: h.portionUnit ?? null,
      picture_offer_answered: h.pictureOfferAnswered ?? false,
      pill_slots: h.pillSlots ?? [],
      routine_id: h.routineId,
      routine_position: h.routinePosition,
    })),
    logs: [...data.logs]
      .sort((a, b) => order(a.habitId) - order(b.habitId) || a.date.localeCompare(b.date))
      .map((l) => ({ habit_id: l.habitId, date: l.date, completed: l.completed, count: l.count, skipped: l.skipped === true })),
    slips: (data.slips ?? []).map((s) => ({ habit_id: s.habitId, date: s.date, count: s.count, reasons: s.reasons })),
    made_it_days: (data.madeIt ?? []).map((m) => ({ habit_id: m.habitId, date: m.date })),
    day_marks: data.lowDays.map((date) => ({ date, kind: 'low_day' })),
    routines: data.routines.map((r) => ({ id: r.id, name: r.name, reminder_time: r.reminderTime, reminder_channels: r.reminderChannels })),
    moods: data.moods.map((m) => ({ id: m.id, label: m.label, emoji: m.emoji, archived: m.archived })),
    day_notes: data.notes.map((n) => ({ date: n.date, text: n.text, mood: n.mood })),
    habit_notes: (data.habitNotes ?? []).map((n) => ({ habit_id: n.habitId, date: n.date, text: n.text })),
    journal_key: null,
  };
}

function habit(n: number, overrides: Partial<LocalHabit> = {}): LocalHabit {
  return {
    id: uid(n),
    name: `Habit ${n}`,
    frequency: 'daily',
    weeklyTarget: null,
    days: null,
    timesPerDay: 1,
    timerMinutes: null,
    picture: null,
    portionAmount: null,
    portionUnit: null,
    pictureOfferAnswered: false,
    reminderTime: null,
    reminderTimes: [],
    reminderChannels: [],
    pausedFrom: null,
    pausedUntil: null,
    createdAt: '2026-10-01T08:00:00.000Z',
    routineId: null,
    routinePosition: null,
    offerNote: true,
    ...overrides,
  };
}

function sample(): LocalData {
  const data = newLocalData({ timezone: 'Europe/Berlin', theme: 'tidepool' }, new Date('2026-09-01T00:00:00Z'));
  data.profile.graceDaysPerWeek = 2;
  data.habits = [
    habit(1, { timerMinutes: 30, picture: 'bottle', portionAmount: 300, portionUnit: 'ml', pictureOfferAnswered: true, routineId: uid(11), routinePosition: 1, reminderTime: '07:30', reminderTimes: ['07:30'], reminderChannels: ['mobile'] }),
    habit(2, {
      frequency: 'weekdays',
      days: ['mon', 'fri'],
      timesPerDay: 3,
      reminderTime: '08:00',
      reminderTimes: ['08:00', '13:00', '20:00'],
      routineId: uid(11),
      routinePosition: 0,
    }),
    habit(3, { frequency: 'weekly', weeklyTarget: 4, pausedFrom: '2026-10-10', pausedUntil: '2026-10-20' }),
  ];
  data.logs = [
    { habitId: uid(1), date: '2026-10-02', completed: true, count: 1 },
    { habitId: uid(2), date: '2026-10-02', completed: false, count: 2 },
    { habitId: uid(3), date: '2026-10-05', completed: true, count: 1 },
  ];
  data.lowDays = ['2026-10-03'];
  data.routines = [{ id: uid(11), name: 'Morning', reminderTime: '07:00', reminderChannels: ['mobile'] }];
  data.moods = [
    { id: uid(21), label: 'Calm', emoji: '🌿', archived: false },
    { id: uid(22), label: 'Old', emoji: null, archived: true },
  ];
  data.notes = [
    { date: '2026-10-02', text: 'Walked.\nSlept well.', mood: `custom:${uid(21)}` },
    { date: '2026-10-03', text: null, mood: `custom:${uid(22)}` },
    { date: '2026-10-04', text: 'Quiet day', mood: 'good' },
  ];
  data.habitNotes = [{ habitId: uid(2), date: '2026-10-02', text: 'Felt heavy, went anyway.' }];
  return data;
}

/** `data` with every habit, routine and mood id (and reference to one) replaced by its kind and place, to compare content. */
function byPosition(data: Omit<LocalData, 'profile'>): unknown {
  const names = new Map<string, string>();
  for (const [kind, list] of [['habit', data.habits], ['routine', data.routines], ['mood', data.moods]] as const)
    list.forEach((record, i) => names.set(record.id, `${kind} ${i}`));
  const named = (id: string) => names.get(id) ?? id;
  return JSON.parse(JSON.stringify(data), (_key, value: unknown) =>
    typeof value === 'string' ? (value.startsWith('custom:') ? `custom:${named(value.slice(7))}` : named(value)) : value,
  );
}

function fileText(doc: Record<string, unknown>): string {
  return JSON.stringify(doc);
}

function parsed(result: ParsedBackup | { error: string }): ParsedBackup {
  if ('error' in result) throw new Error(result.error);
  return result;
}

describe('BackupService', () => {
  let store: LocalStore;
  let backup: BackupService;

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    store = new LocalStore();
    backup = new BackupService(store);
  });

  it('restores an exported backup to the same data on a fresh device, keeping that device’s id', async () => {
    const original = sample();
    await store.replace(original);
    const text = await (await backup.exportBackup()).blob.text();
    expect(JSON.parse(text)).toMatchObject({ formatVersion: 3 });

    const other = new LocalStore();
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    const fresh = newLocalData({ timezone: 'UTC', theme: null }, new Date('2026-10-30T00:00:00Z'));
    await other.replace(fresh);
    const target = new BackupService(other);
    const result = parsed(target.parseBackup(text));
    await target.restoreBackup(result);
    const restored = (await other.load())!;

    expect(result.summary).toEqual({
      habits: 3,
      checkIns: 3,
      lowDays: 1,
      routines: 1,
      notes: 4,
      moods: 2,
      skippedEncrypted: 0,
    });
    const { profile, ...rest } = restored;
    const { profile: originalProfile, ...originalRest } = original;
    expect(byPosition(rest)).toEqual(byPosition(originalRest));
    expect(profile).toEqual({
      ...fresh.profile,
      timezone: originalProfile.timezone,
      dayEndHour: 0,
      graceDaysPerWeek: 2,
      theme: 'tidepool',
      todayOrder: null,
    });
  });

  it('carries the hour the day ends only when it is set, and refuses one past noon', async () => {
    const original = sample();
    await store.replace(original);
    expect(await (await backup.exportBackup()).blob.text()).not.toContain('dayEndHour');

    original.profile.dayEndHour = 10;
    await store.replace(original);
    const text = await (await backup.exportBackup()).blob.text();
    await store.replace(newLocalData({ timezone: 'UTC', theme: null }, new Date('2026-10-30T00:00:00Z')));
    await backup.restoreBackup(parsed(backup.parseBackup(text)));
    expect((await store.load())?.profile.dayEndHour).toBe(10);

    expect('error' in backup.parseBackup(text.replace('"dayEndHour": 10', '"dayEndHour": 13'))).toBe(true);
  });

  it('keeps the slots a day ticked through a backup, and refuses slots that disagree with the count', async () => {
    const original = sample();
    original.logs = original.logs.map((l) => (l.habitId === uid(2) ? { ...l, slots: [0, 2] } : l));
    await store.replace(original);
    const text = await (await backup.exportBackup()).blob.text();
    const twoCheckIns = (logs: { count: number; slots?: number[] }[]) => logs.find((l) => l.count === 2);

    const file = JSON.parse(text) as { logs: { count: number; slots?: number[] }[] };
    expect(twoCheckIns(file.logs)?.slots).toEqual([0, 2]);
    expect(twoCheckIns(parsed(backup.parseBackup(text)).data.logs)?.slots).toEqual([0, 2]);

    const damaged = JSON.parse(text) as typeof file;
    twoCheckIns(damaged.logs)!.slots = [0];
    expect('error' in backup.parseBackup(JSON.stringify(damaged))).toBe(true);
  });

  it('restores a v2 backup, with int or UUID ids, to the same data as before', async () => {
    const original = sample();
    const uuidText = fileText(v2File(original));
    const intText = uuidText
      .replace(/"00000000-0000-7000-8000-0*(\d+)"/g, '$1')
      .replace(/custom:00000000-0000-7000-8000-0*(\d+)/g, 'custom:$1');
    expect(intText).toContain('"habit_id":1,');

    for (const text of [uuidText, intText]) {
      await backup.restoreBackup(parsed(backup.parseBackup(text)));
      const { profile: _p, ...restored } = (await store.load())!;
      const { profile: _o, ...expected } = original;
      expect(byPosition(restored)).toEqual(byPosition(expected));
    }
  });

  it('refuses a v3 file with a member the format does not have, like the server', async () => {
    await store.replace(sample());
    const doc = JSON.parse(await (await backup.exportBackup()).blob.text()) as Record<string, Record<string, unknown>[]>;
    doc['habits']![0]!['colour'] = 'red';

    expect(backup.parseBackup(fileText(doc))).toEqual({ error: "Part of this backup can't be read, so nothing was changed." });
  });

  it('gives restored records new ids of their own, references following them', async () => {
    const current = sample();
    await store.replace(current);

    await backup.restoreBackup(parsed(backup.parseBackup(fileText(v2File(sample())))));
    const restored = (await store.load())!;

    const ids = [...restored.habits, ...restored.routines, ...restored.moods].map((r) => r.id);
    for (const id of ids) expect(isNewId(id) && ![uid(1), uid(2), uid(3)].includes(id)).toBe(true);
    expect(restored.logs.map((l) => l.habitId)).toEqual(restored.habits.map((h) => h.id));
    expect(restored.habits[0].routineId).toBe(restored.routines[0].id);
    expect(restored.notes.map((n) => n.mood)).toEqual([...restored.moods.map((m) => `custom:${m.id}`), 'good']);
  });

  it('leaves encrypted moods and entries out, keeping the text of an entry whose mood was encrypted', () => {
    const doc = v2File(sample());
    doc['moods'] = [{ id: uid(9), encrypted: { v: 1, iv: 'aaaa', ct: 'bbbb' }, archived: false }];
    doc['day_notes'] = [
      { date: '2026-10-02', text: 'Kept text', mood: `custom:${uid(9)}` },
      { date: '2026-10-03', encrypted: { v: 1, iv: 'aaaa', ct: 'bbbb' } },
    ];

    const result = parsed(backup.parseBackup(fileText(doc)));

    expect(result.summary.skippedEncrypted).toBe(2);
    expect(result.data.moods).toEqual([]);
    expect(result.data.notes).toEqual([{ date: '2026-10-02', text: 'Kept text', mood: null }]);
  });

  it.each<[string, (doc: Record<string, unknown>) => unknown, string]>([
    ['no format version', (doc) => delete doc['format_version'], 'different version'],
    ['format version 1', (doc) => (doc['format_version'] = 1), 'different version'],
    ['a log for an unknown habit', (doc) => (doc['logs'] as unknown[]).push({ habit_id: 77, date: '2026-10-09', completed: true, count: 1 }), "can't be read"],
    ['two logs for one habit day', (doc) => (doc['logs'] as unknown[]).push({ habit_id: 1, date: '2026-10-02', completed: true, count: 1 }), "can't be read"],
    ['an unknown routine', (doc) => ((doc['habits'] as Record<string, unknown>[])[0]['routine_id'] = 5), "can't be read"],
    ['an unknown own mood', (doc) => ((doc['day_notes'] as Record<string, unknown>[])[0]['mood'] = `custom:${uid(42)}`), "can't be read"],
    ['a count above 10', (doc) => ((doc['logs'] as Record<string, unknown>[])[0]['count'] = 11), "can't be read"],
    ['a count above the habit’s times a day', (doc) => ((doc['logs'] as Record<string, unknown>[])[1]['count'] = 4), "can't be read"],
    ['a skipped flag that isn’t true or false', (doc) => ((doc['logs'] as Record<string, unknown>[])[0]['skipped'] = 'yes'), "can't be read"],
    ['a skipped day with every check-in', (doc) => (doc['logs'] as unknown[]).push({ habit_id: 2, date: '2026-10-09', completed: false, count: 3, skipped: true }), "can't be read"],
    ['a skipped day that is done', (doc) => (doc['logs'] as unknown[]).push({ habit_id: 1, date: '2026-10-09', completed: true, count: 0, skipped: true }), "can't be read"],
    ['a bad date', (doc) => ((doc['logs'] as Record<string, unknown>[])[0]['date'] = '2026-02-30'), "can't be read"],
    ['a bad time', (doc) => Object.assign((doc['habits'] as Record<string, unknown>[])[0], { reminder_time: '25:00', reminder_times: null }), "can't be read"],
    ['a bad time in a list', (doc) => ((doc['habits'] as Record<string, unknown>[])[1]['reminder_times'] = ['08:00', '25:00']), "can't be read"],
    ['more times than check-ins', (doc) => ((doc['habits'] as Record<string, unknown>[])[0]['reminder_times'] = ['07:30', '12:00']), "can't be read"],
    ['all seven weekdays', (doc) => ((doc['habits'] as Record<string, unknown>[])[1]['days'] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']), "can't be read"],
    ['a note over 2000 characters', (doc) => ((doc['day_notes'] as Record<string, unknown>[])[0]['text'] = 'x'.repeat(2001)), "can't be read"],
    ['101 habits', (doc) => (doc['habits'] = Array.from({ length: 101 }, (_, i) => ({ ...(doc['habits'] as object[])[0], id: i + 1, routine_id: null }))), 'more than 100 habits'],
    ['11 routines', (doc) => (doc['routines'] = Array.from({ length: 11 }, (_, i) => ({ id: i + 1, name: `R${i}` }))), 'more than 10 routines'],
  ])('rejects a file with %s', (_name, change, message) => {
    const doc = v2File(sample());
    change(doc);

    const result = backup.parseBackup(fileText(doc));

    expect('error' in result && result.error).toContain(message);
  });

  it('reads a log whose count reaches its habit’s times a day as done, like the account import', () => {
    const doc = v2File(sample());
    (doc['logs'] as Record<string, unknown>[])[1]['count'] = 3;

    const result = parsed(backup.parseBackup(fileText(doc)));

    expect(result.data.logs[1]).toEqual({ habitId: result.data.habits[1]!.id, date: '2026-10-02', completed: true, count: 3 });
  });

  it('carries a skipped day through export and restore, and reads an older file without the field as not skipped', () => {
    const data = sample();
    data.logs.push({ habitId: uid(1), date: '2026-10-04', completed: false, count: 0, skipped: true });
    const doc = v2File(data);
    const logs = doc['logs'] as Record<string, unknown>[];

    expect(logs.map((l) => l['skipped'])).toEqual([false, true, false, false]);
    const first = parsed(backup.parseBackup(fileText(doc))).data;
    expect(first.logs[1]).toEqual({
      habitId: first.habits[0]!.id,
      date: '2026-10-04',
      completed: false,
      count: 0,
      skipped: true,
    });

    logs[2]['skipped'] = true;
    const second = parsed(backup.parseBackup(fileText(doc))).data;
    expect(second.logs[2]).toEqual({
      habitId: second.habits[1]!.id,
      date: '2026-10-02',
      completed: false,
      count: 2,
      skipped: true,
    });

    for (const log of logs) delete log['skipped'];
    expect(parsed(backup.parseBackup(fileText(doc))).data.logs.some((l) => l.skipped)).toBe(false);
  });

  it("carries a habit's note offer through a backup ahead of the sealed slot text as the habit's second-last member, and restores older files with it on", async () => {
    const data = sample();
    data.habits[2]!.offerNote = false;
    await store.replace(data);
    const doc = JSON.parse(await (await backup.exportBackup()).blob.text()) as Record<string, Record<string, unknown>[]>;
    const offers = (text: string) => parsed(backup.parseBackup(text)).data.habits.map((h) => h.offerNote);

    expect(doc['habits']!.map((h) => Object.keys(h).at(-2))).toEqual(['offerNote', 'offerNote', 'offerNote']);
    expect(offers(fileText(doc))).toEqual([true, true, false]);

    for (const h of doc['habits']!) delete h['offerNote'];
    expect(offers(fileText(doc))).toEqual([true, true, true]);
    expect(offers(fileText(v2File(data)))).toEqual([true, true, true]);

    doc['habits']![0]!['offerNote'] = 'no';
    expect(backup.parseBackup(fileText(doc))).toHaveProperty('error');
  });

  it('carries period weeks, anchor and reminder day through a backup only on habits that have them, and refuses ones that break a rule', async () => {
    const data = sample();
    data.habits.push(
      habit(4, { frequency: 'weekly', periodWeeks: 2, periodAnchor: '2026-09-14', reminderDay: 3 }),
      habit(5, { frequency: 'monthly', reminderDay: 31 }),
    );
    await store.replace(data);
    const doc = JSON.parse(await (await backup.exportBackup()).blob.text()) as Record<string, Record<string, unknown>[]>;
    const habits = doc['habits']!;
    const restored = () => parsed(backup.parseBackup(fileText(doc))).data.habits;
    const period = ({ frequency, weeklyTarget, periodWeeks, periodAnchor, reminderDay }: LocalHabit) =>
      ({ frequency, weeklyTarget, periodWeeks, periodAnchor, reminderDay });

    expect(habits.map((h) => Object.keys(h).filter((k) => ['periodWeeks', 'periodAnchor', 'reminderDay'].includes(k)))).toEqual(
      [[], [], [], ['periodWeeks', 'periodAnchor', 'reminderDay'], ['reminderDay']],
    );
    expect(restored().map(period).slice(2)).toEqual([
      { frequency: 'weekly', weeklyTarget: 4, periodWeeks: undefined, periodAnchor: undefined, reminderDay: undefined },
      { frequency: 'weekly', weeklyTarget: null, periodWeeks: 2, periodAnchor: '2026-09-14', reminderDay: 3 },
      { frequency: 'monthly', weeklyTarget: null, periodWeeks: undefined, periodAnchor: undefined, reminderDay: 31 },
    ]);

    habits[3]!['periodAnchor'] = '2026-09-16';
    expect(restored()[3]!.periodAnchor).toBe('2026-09-28');
    delete habits[3]!['periodAnchor'];
    expect(restored()[3]!.periodAnchor).toBe('2026-09-28');
    habits[3]!['periodWeeks'] = 1;
    expect(period(restored()[3]!)).toMatchObject({ weeklyTarget: 3, periodWeeks: undefined, periodAnchor: undefined });

    for (const [index, change] of [
      [3, { periodWeeks: 5 }],
      [3, { periodWeeks: 2, weeklyTarget: 3 }],
      [3, { reminderDay: 8 }],
      [4, { periodWeeks: 2 }],
      [4, { reminderDay: 32 }],
      [0, { reminderDay: 1 }],
    ] as const) {
      const damaged = { ...doc, habits: habits.map((h, i) => (i === index ? { ...h, ...change } : h)) };
      expect(backup.parseBackup(fileText(damaged))).toHaveProperty('error');
    }
  });

  it('carries a start day through a backup only on the habit that has one, with its check-ins before the creation day', async () => {
    const data = sample();
    data.habits.push(habit(4, { startedOn: '2026-09-20' }), habit(5, { kind: 'letGo', startedOn: '2026-08-01' }));
    data.logs.push({ habitId: uid(4), date: '2026-09-22', completed: true, count: 1 });
    await store.replace(data);
    const doc = JSON.parse(await (await backup.exportBackup()).blob.text()) as Record<string, Record<string, unknown>[]>;
    const habits = doc['habits']!;
    const restored = parsed(backup.parseBackup(fileText(doc))).data;

    expect(habits.map((h) => Object.keys(h).includes('startedOn'))).toEqual([false, false, false, true, true]);
    expect(Object.keys(habits[3]!).at(-1)).toBe('startedOn');
    expect(restored.habits.map((h) => h.startedOn)).toEqual([undefined, undefined, undefined, '2026-09-20', '2026-08-01']);
    expect(restored.logs).toContainEqual({ habitId: restored.habits[3]!.id, date: '2026-09-22', completed: true, count: 1 });

    for (const [index, startedOn] of [
      [3, '2026-9-20'],
      [3, '2999-01-01'],
      [3, '2019-12-31'],
      [4, '2999-01-01'],
    ] as const) {
      const damaged = { ...doc, habits: habits.map((h, i) => (i === index ? { ...h, startedOn } : h)) };
      expect(backup.parseBackup(fileText(damaged))).toHaveProperty('error');
    }
  });

  it('reads a file from before timers as having none, and refuses a damaged length or one on a let-go habit', () => {
    const doc = v2File(sample());
    const habits = doc['habits'] as Record<string, unknown>[];
    delete habits[0]['timer_minutes'];
    expect(parsed(backup.parseBackup(fileText(doc))).data.habits[0].timerMinutes).toBeNull();

    for (const value of [0, 241, 1.5, '30']) {
      habits[0]['timer_minutes'] = value;
      expect(backup.parseBackup(fileText(doc))).toHaveProperty('error');
    }

    const letGo = v2File({ ...sample(), habits: [habit(1, { kind: 'letGo', timerMinutes: 30 })], logs: [], habitNotes: [] });
    expect(backup.parseBackup(fileText(letGo))).toHaveProperty('error');
  });

  it('reads a file from before pictures as plain and not answered, and refuses an invalid picture or portion', () => {
    const doc = v2File(sample());
    const habits = doc['habits'] as Record<string, unknown>[];
    const { picture: _p, portion_amount: _a, portion_unit: _u, picture_offer_answered: _o, ...older } = habits[0];
    habits[0] = older;
    expect(parsed(backup.parseBackup(fileText(doc))).data.habits[0]).toMatchObject({
      picture: null,
      portionAmount: null,
      portionUnit: null,
      pictureOfferAnswered: false,
    });

    for (const change of [{ picture: 'cup' }, { picture: 'bottle', portion_amount: 2001, portion_unit: 'ml' }, { picture: 'pills', portion_amount: 1, portion_unit: 'min' }, { picture: 'bottle', picture_offer_answered: 'yes' }]) {
      expect(backup.parseBackup(fileText({ ...doc, habits: [{ ...habits[0], ...change }, ...habits.slice(1)] }))).toHaveProperty('error');
    }

    const letGo = v2File({ ...sample(), habits: [habit(1, { kind: 'letGo', picture: 'kindling' })], logs: [], habitNotes: [] });
    expect(backup.parseBackup(fileText(letGo))).toHaveProperty('error');
  });

  it('carries pill slots through a backup, reads a file without them as none, and refuses slots that break a rule', () => {
    const slots = [
      { name: '', note: 'Iron' },
      { name: 'Bedtime', note: 'Zinc' },
    ];
    const doc = v2File({ ...sample(), habits: [habit(1, { picture: 'pills', pillSlots: slots })], logs: [], habitNotes: [] });
    const habits = doc['habits'] as Record<string, unknown>[];
    expect(habits[0]['pill_slots']).toEqual(slots);
    expect(parsed(backup.parseBackup(fileText(doc))).data.habits[0]!.pillSlots).toEqual(slots);

    const { pill_slots: _s, ...older } = habits[0]!;
    expect(parsed(backup.parseBackup(fileText({ ...doc, habits: [older] }))).data.habits[0]).not.toHaveProperty('pillSlots');

    for (const change of [
      { picture: 'bottle', portion_amount: 250, portion_unit: 'ml' },
      { pill_slots: [{ name: 'a'.repeat(25), note: '' }] },
      { pill_slots: 'Morning' },
      { pill_slots: [{ name: 1, note: '' }] },
    ]) {
      expect(backup.parseBackup(fileText({ ...doc, habits: [{ ...habits[0], ...change }] }))).toHaveProperty('error');
    }
  });

  it('puts the reminder times of a pill habit from a file without slot times on its slots from the top', () => {
    const doc = v2File({
      ...sample(),
      habits: [
        habit(1, {
          picture: 'pills',
          timesPerDay: 3,
          reminderTime: '08:00',
          reminderTimes: ['08:00', '20:00'],
          pillSlots: [{ name: 'Morning', note: 'Iron' }],
        }),
      ],
      logs: [],
      habitNotes: [],
    });

    const restored = parsed(backup.parseBackup(fileText(doc))).data.habits[0]!;

    expect([restored.pillSlots, restored.reminderTimes]).toEqual([
      [
        { name: 'Morning', note: 'Iron', time: '08:00' },
        { name: '', note: '', time: '20:00' },
      ],
      ['08:00', '20:00'],
    ]);
  });

  it('reads reminder times sorted from reminder_times, and a file without them as its one reminder_time', () => {
    const doc = v2File(sample());
    const habits = doc['habits'] as Record<string, unknown>[];
    habits[1]['reminder_times'] = ['20:00:00', '08:00:00', '13:00:00'];
    delete habits[0]['reminder_times'];

    const result = parsed(backup.parseBackup(fileText(doc)));

    expect(result.data.habits[1]).toMatchObject({ reminderTime: '08:00', reminderTimes: ['08:00', '13:00', '20:00'] });
    expect(result.data.habits[0]).toMatchObject({ reminderTime: '07:30', reminderTimes: ['07:30'] });
  });

  describe('let-go habits', () => {
    function withLetGo(): LocalData {
      const data = sample();
      data.habits.push(habit(4, { kind: 'letGo', createdAt: '2026-10-01T08:00:00.000Z' }));
      data.slips = [{ habitId: uid(4), date: '2026-10-12', count: 2, reasons: ['stressed', 'tired'] }];
      return data;
    }

    it('writes kind let_go with its slips and restores both, with ids remapped to this device', async () => {
      await store.replace(sample());
      const doc = v2File(withLetGo());
      expect((doc['habits'] as { kind: string }[]).map((h) => h.kind)).toEqual(['build', 'build', 'build', 'let_go']);
      expect(doc['slips']).toEqual([{ habit_id: uid(4), date: '2026-10-12', count: 2, reasons: ['stressed', 'tired'] }]);

      await backup.restoreBackup(parsed(backup.parseBackup(fileText(doc))));
      const restored = (await store.load())!;

      const letGo = restored.habits[3];
      expect(letGo).toMatchObject({ kind: 'letGo', frequency: 'daily', routineId: null });
      expect(letGo.id).not.toBe(uid(4));
      expect(restored.habits[0].kind).toBeUndefined();
      expect(restored.slips).toEqual([{ habitId: letGo.id, date: '2026-10-12', count: 2, reasons: ['stressed', 'tired'] }]);
    });

    it('reads a file with no kind as a build habit and no slips', () => {
      const doc = v2File(sample());
      for (const h of doc['habits'] as Record<string, unknown>[]) delete h['kind'];
      delete doc['slips'];

      const result = parsed(backup.parseBackup(fileText(doc)));

      expect(result.data.habits.every((h) => h.kind !== 'letGo')).toBe(true);
      expect(result.data.slips ?? []).toEqual([]);
    });

    it.each([
      ['a slip on a build habit', (slip: Record<string, unknown>) => (slip['habit_id'] = uid(1))],
      ['a slip for an unknown habit', (slip: Record<string, unknown>) => (slip['habit_id'] = uid(99))],
      ['a slip count below 1', (slip: Record<string, unknown>) => (slip['count'] = 0)],
      ['an unknown reason', (slip: Record<string, unknown>) => (slip['reasons'] = ['angry'])],
      ['a slip before the habit started', (slip: Record<string, unknown>) => (slip['date'] = '2026-09-30')],
      ['a slip in the future', (slip: Record<string, unknown>) => (slip['date'] = '2999-01-01')],
    ])('refuses the whole file for %s and leaves this device untouched', async (_, damage) => {
      const original = sample();
      await store.replace(original);
      const doc = v2File(withLetGo());
      damage((doc['slips'] as Record<string, unknown>[])[0]);

      const result = backup.parseBackup(fileText(doc));

      expect('error' in result).toBe(true);
      expect((await store.load())!.habits).toEqual(original.habits);
    });

    it('writes the "made it" marks and restores them with ids remapped to this device', async () => {
      await store.replace(sample());
      const data = withLetGo();
      data.madeIt = [{ habitId: uid(4), date: '2026-10-13' }];
      const doc = v2File(data);
      expect(doc['made_it_days']).toEqual([{ habit_id: uid(4), date: '2026-10-13' }]);

      await backup.restoreBackup(parsed(backup.parseBackup(fileText(doc))));
      const restored = (await store.load())!;

      expect(restored.madeIt).toEqual([{ habitId: restored.habits[3].id, date: '2026-10-13' }]);
    });

    it('reads a file from before "made it" marks as having none', () => {
      const doc = v2File(withLetGo());
      delete doc['made_it_days'];

      expect(parsed(backup.parseBackup(fileText(doc))).data.madeIt).toEqual([]);
    });

    it('skips a mark on a day the file has a slip for and keeps the rest', () => {
      const data = withLetGo();
      data.madeIt = [
        { habitId: uid(4), date: '2026-10-12' },
        { habitId: uid(4), date: '2026-10-13' },
      ];

      const restored = parsed(backup.parseBackup(fileText(v2File(data)))).data;

      expect(restored.madeIt?.map((mark) => mark.date)).toEqual(['2026-10-13']);
      expect(restored.slips?.map((slip) => slip.date)).toContain('2026-10-12');
    });

    it.each([
      ['a mark on a build habit', (mark: Record<string, unknown>) => (mark['habit_id'] = 1)],
      ['a mark before the habit started', (mark: Record<string, unknown>) => (mark['date'] = '2026-09-30')],
      ['a mark in the future', (mark: Record<string, unknown>) => (mark['date'] = '2999-01-01')],
    ])('refuses the whole file for %s', (_, damage) => {
      const data = withLetGo();
      data.madeIt = [{ habitId: uid(4), date: '2026-10-13' }];
      const doc = v2File(data);
      damage((doc['made_it_days'] as Record<string, unknown>[])[0]);

      expect('error' in backup.parseBackup(fileText(doc))).toBe(true);
    });

    it('refuses a repeated "made it" day', () => {
      const data = withLetGo();
      data.madeIt = [{ habitId: uid(4), date: '2026-10-13' }];
      const doc = v2File(data);
      const marks = doc['made_it_days'] as Record<string, unknown>[];
      marks.push({ ...marks[0] });

      expect('error' in backup.parseBackup(fileText(doc))).toBe(true);
    });

    it('refuses a repeated slip day and a let-go habit with a weekly schedule or two reminder times', () => {
      const repeated = v2File(withLetGo());
      const slips = repeated['slips'] as Record<string, unknown>[];
      slips.push({ ...slips[0] });
      expect('error' in backup.parseBackup(fileText(repeated))).toBe(true);

      for (const damage of [
        (h: Record<string, unknown>) => (h['frequency'] = 'weekly'),
        (h: Record<string, unknown>) => (h['reminder_times'] = ['08:00:00', '20:00:00']),
        (h: Record<string, unknown>) => (h['kind'] = 'nonsense'),
      ]) {
        const doc = v2File(withLetGo());
        damage((doc['habits'] as Record<string, unknown>[])[3]);
        expect('error' in backup.parseBackup(fileText(doc))).toBe(true);
      }
    });
  });

  it('rejects text that is too big or not an Ember backup', () => {
    expect(backup.parseBackup(' '.repeat(5 * 1024 * 1024 + 1))).toEqual({
      error: 'This file is too big to be an Ember backup.',
    });
    expect(backup.parseBackup('not json')).toEqual({ error: "This file isn't an Ember backup." });
    expect(backup.parseBackup('[1,2]')).toEqual({ error: "This file isn't an Ember backup." });
    expect(backup.parseBackup('{"hello":"world"}')).toEqual({ error: "This file isn't an Ember backup." });
  });

  it('ignores __proto__ and unknown keys without polluting objects', () => {
    const text = fileText(v2File(sample()))
      .replace('{"format_version":2', '{"__proto__":{"polluted":true},"format_version":2')
      .replace('"name":"Habit 1"', '"name":"Habit 1","__proto__":{"polluted":true},"constructor":{"x":1},"extra":5');

    const result = parsed(backup.parseBackup(text));

    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.getPrototypeOf(result.data.habits[0])).toBe(Object.prototype);
    expect(Object.keys(result.data.habits[0]).sort()).toEqual(Object.keys(habit(1)).sort());
    expect((result.data.habits[0] as unknown as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('is due 30 days after the last backup, and a snooze quiets it for 30 days', async () => {
    const data = sample();
    data.profile.createdAt = '2026-09-01T00:00:00.000Z';
    await store.replace(data);

    expect(await backup.backupReminderDue(new Date('2026-09-30T23:59:00Z'))).toBe(false);
    expect(await backup.backupReminderDue(new Date('2026-10-01T00:00:00Z'))).toBe(true);

    await backup.snoozeBackupReminder(new Date('2026-10-01T00:00:00Z'));
    expect(await backup.backupReminderDue(new Date('2026-10-30T00:00:00Z'))).toBe(false);
    expect(await backup.backupReminderDue(new Date('2026-10-31T00:00:00Z'))).toBe(true);

    await store.update((d) => ({ ...d, profile: { ...d.profile, lastBackupAt: '2026-10-25T00:00:00.000Z' } }));
    expect(await backup.backupReminderDue(new Date('2026-11-01T00:00:00Z'))).toBe(false);
  });
});
