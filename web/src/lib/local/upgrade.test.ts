import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api-client';
import { AuthService } from '../auth';
import { DeviceStore } from '../device-store';
import type { DataDocument } from '../document/types';
import { Http } from '../http';
import { JournalService } from '../journal/journal';
import { Keyring } from '../journal/keyring';
import type { JournalKey, Me } from '../models';
import { OfflineQueue } from '../offline-queue';
import { Store } from '../store';
import {
  type FakeCall,
  type FetchMock,
  habit,
  me as baseMe,
  mockFetch,
  uid,
} from '@/test/test-support';
import { newLocalData } from './backend';
import { LocalStore } from './store';
import type { AppMode, LocalData } from './types';
import { UpgradeService, foreignIdDetail, notEmptyDetail } from './upgrade';

const noteText = 'Synthetic walk by the river';
const moodLabel = 'Synthetic calm';
const habitNoteText = 'Synthetic heavy day, went anyway';
const plaintexts = [noteText, moodLabel, 'Synthetic rest day', 'Synthetic old', habitNoteText];

type Row = Record<string, unknown>;

/**
 * The account side, with `POST /api/me/import` applying a data document v3 as the API does: records keep their ids, a
 * record the account already holds is kept as it is, an account holding other records answers 409, ids of another
 * account answer 409, and the journal must be encrypted exactly when the account has a journal key.
 */
class FakeServer {
  me: Me = { ...baseMe, id: 'account-1' };
  imports: DataDocument[] = [];
  habits = new Map<string, Row>();
  routines = new Map<string, Row>();
  moods = new Map<string, Row>();
  notes = new Map<string, Row>();
  habitNotes = new Map<string, Row>();
  /** Habit, routine and mood ids that belong to another account. */
  foreignIds = new Set<string>();
  key: JournalKey | null = null;
  loseImportAnswer = false;
  failImports = 0;
  /** `GET /api/me` fails while the account has a journal key. */
  failMeWithKey = false;
  patches: unknown[] = [];
  private timer = setInterval(() => {
    for (const call of this.mock.pending.splice(0)) this.handle(call);
  }, 1);

  constructor(private readonly mock: FetchMock) {}

  stop(): void {
    clearInterval(this.timer);
  }

  private import(call: FakeCall): void {
    const doc = call.body as DataDocument;
    this.imports.push(doc);
    if (this.failImports > 0) {
      this.failImports--;
      return call.fail();
    }
    const ids = [...doc.habits, ...doc.routines, ...(doc.moods ?? [])].map((r) => r.id);
    if (ids.some((id) => this.foreignIds.has(id)))
      return call.respond(409, { type: 'conflict', detail: foreignIdDetail });
    const holds = (held: Map<string, Row>, keys: string[]) =>
      [...held.keys()].every((key) => keys.includes(key));
    if (
      !holds(
        this.habits,
        doc.habits.map((h) => h.id),
      ) ||
      !holds(
        this.routines,
        doc.routines.map((r) => r.id),
      ) ||
      !holds(
        this.moods,
        (doc.moods ?? []).map((m) => m.id),
      ) ||
      !holds(
        this.notes,
        (doc.dayNotes ?? []).map((n) => n.date),
      )
    ) {
      return call.respond(409, { type: 'conflict', detail: notEmptyDetail });
    }
    const journal = [...(doc.moods ?? []), ...(doc.dayNotes ?? []), ...(doc.habitNotes ?? [])];
    if (journal.some((r) => (r.encrypted === null) === !!this.key))
      return call.respond(400, { type: 'validation' });

    const keep = (held: Map<string, Row>, key: string, row: Row) =>
      held.set(key, held.get(key) ?? row);
    for (const h of doc.habits) keep(this.habits, h.id, { ...habit, id: h.id, name: h.name });
    for (const r of doc.routines) keep(this.routines, r.id, { id: r.id, name: r.name });
    for (const m of doc.moods ?? []) {
      keep(
        this.moods,
        m.id,
        m.encrypted
          ? { id: m.id, encrypted: m.encrypted, archived: m.archived }
          : { id: m.id, label: m.label, emoji: m.emoji, archived: m.archived },
      );
    }
    for (const n of doc.dayNotes ?? [])
      keep(
        this.notes,
        n.date,
        n.encrypted
          ? { date: n.date, encrypted: n.encrypted }
          : { date: n.date, text: n.text, mood: n.mood },
      );
    for (const n of doc.habitNotes ?? []) {
      keep(
        this.habitNotes,
        `${n.habitId}|${n.date}`,
        n.encrypted
          ? { habitId: n.habitId, date: n.date, encrypted: n.encrypted }
          : { habitId: n.habitId, date: n.date, text: n.text },
      );
    }
    return this.loseImportAnswer ? call.fail() : call.respond(204);
  }

  private handle(call: FakeCall): void {
    const path = new URL(call.url, 'http://ember.test').pathname;
    const body = (call.body ?? {}) as Row;
    const route = `${call.method} ${path}`;
    if (route === 'PATCH /api/me') {
      this.patches.push(body);
      return call.respond(200, this.me);
    }
    if (route === 'POST /api/me/import') return this.import(call);
    if (route === 'GET /api/habits') return call.respond(200, [...this.habits.values()]);
    if (route === 'GET /api/me') {
      if (this.failMeWithKey && this.key) return call.fail();
      return call.respond(200, {
        ...this.me,
        journal: { encrypted: !!this.key, turningOff: false, plaintextLeft: 0, encryptedLeft: 0 },
      });
    }
    if (route === 'PUT /api/me/journal-key') {
      this.key = {
        version: 1,
        passphrase: body['passphrase'],
        recovery: body['recovery'],
      } as JournalKey;
      return call.respond(200, this.key);
    }
    if (route === 'GET /api/me/journal-key')
      return this.key ? call.respond(200, this.key) : call.respond(404);
    if (route === 'GET /api/moods') return call.respond(200, [...this.moods.values()]);
    if (route === 'GET /api/day-notes') return call.respond(200, [...this.notes.values()]);
    if (route === 'GET /api/habit-notes') return call.respond(200, [...this.habitNotes.values()]);
    call.respond(404, { type: 'not_found' });
  }
}

function deviceData(): LocalData {
  const data = newLocalData(
    { timezone: 'Europe/Berlin', theme: null },
    new Date('2026-10-01T00:00:00Z'),
  );
  data.habits = [
    {
      id: uid(1),
      name: 'Walk',
      frequency: 'daily',
      weeklyTarget: null,
      days: null,
      timesPerDay: 1,
      timerMinutes: 30,
      reminderTime: null,
      reminderChannels: [],
      pausedFrom: null,
      pausedUntil: null,
      createdAt: '2026-10-01T08:00:00.000Z',
      routineId: null,
      routinePosition: null,
    },
  ];
  data.logs = [{ habitId: uid(1), date: '2026-10-02', completed: true, count: 1 }];
  data.moods = [
    { id: uid(1), label: moodLabel, emoji: null, archived: false },
    { id: uid(2), label: 'Synthetic old', emoji: null, archived: true },
  ];
  data.notes = [
    { date: '2026-10-02', text: noteText, mood: `custom:${uid(1)}` },
    { date: '2026-10-03', text: 'Synthetic rest day', mood: `custom:${uid(2)}` },
  ];
  data.habitNotes = [{ habitId: uid(1), date: '2026-10-02', text: habitNoteText }];
  return data;
}

describe('UpgradeService', () => {
  let mock: FetchMock;
  let server: FakeServer;
  let store: LocalStore;
  let device: DeviceStore;
  let auth: AuthService;
  let journal: JournalService;
  let upgrade: UpgradeService;
  let mode: Store<AppMode>;
  let finishUpgrade: ReturnType<typeof vi.fn<() => void>>;

  const callIndex = (route: string) =>
    mock.all.findIndex(
      (c) => `${c.method} ${new URL(c.url, 'http://ember.test').pathname}` === route,
    );
  const calls = (route: string) =>
    mock.all.filter((c) => `${c.method} ${new URL(c.url, 'http://ember.test').pathname}` === route);
  const secret = {
    passphrase: 'synthetic harbour lantern quiver orbit meadow',
    remember: false,
    password: 'synthetic-pw',
  };
  const recoveryCode = /^[0-9A-Z]{4}(-[0-9A-Z]{4}){7}$/;

  beforeEach(async () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mock = mockFetch();
    server = new FakeServer(mock);
    store = new LocalStore();
    device = new DeviceStore();
    const queue = new OfflineQueue(device);
    const api = new ApiClient(new Http({ native: false, apiBase: '' }), queue);
    auth = new AuthService(api, queue, null, null);
    journal = new JournalService(api, auth, new Keyring(null), { iterations: 1000 });
    auth.journal = journal;
    await auth.loadMe(true);
    queue.userId.set(server.me.id);
    mode = new Store<AppMode>('upgrading');
    finishUpgrade = vi.fn<() => void>(() => mode.set('account'));
    upgrade = new UpgradeService(store, api, auth, journal, device, { mode, finishUpgrade });
    await store.replace(deviceData());
  });

  afterEach(() => {
    server.stop();
    vi.unstubAllGlobals();
  });

  it('moves everything in one v3 import that keeps the device ids, then removes the device copy', async () => {
    const local = (await store.load())!;
    await device.saveHabits({
      userId: local.profile.userId,
      habits: [],
    });

    const result = await upgrade.run();

    expect(result).toEqual({ ok: true, recoveryCode: null });
    expect(calls('POST /api/me/import')).toHaveLength(1);
    expect(server.imports[0]).toMatchObject({
      formatVersion: 3,
      habits: [{ id: uid(1), name: 'Walk', timerMinutes: 30 }],
      logs: [{ habitId: uid(1), date: '2026-10-02', completed: true, count: 1 }],
      moods: [
        { id: uid(1), label: moodLabel },
        { id: uid(2), archived: true },
      ],
      dayNotes: [
        { date: '2026-10-02', text: noteText, mood: `custom:${uid(1)}` },
        { date: '2026-10-03' },
      ],
      habitNotes: [{ habitId: uid(1), date: '2026-10-02', text: habitNoteText, encrypted: null }],
    });
    expect(await store.exists()).toBe(false);
    expect(await device.habits(local.profile.userId)).toBeNull();
    expect(finishUpgrade).toHaveBeenCalledOnce();
  });

  it('keeps the device data and the account settings when the account already has habits of its own', async () => {
    server.habits.set(uid(50), { ...habit, id: uid(50), name: 'Existing' });

    const result = await upgrade.run();

    expect(result).toEqual({
      ok: false,
      reason: 'conflict',
      message:
        'This account already has habits, so nothing was moved. Your device data is still here.',
    });
    expect((await store.load())?.habits).toHaveLength(1);
    expect(server.patches).toEqual([]);
    expect(server.imports).toEqual([]);
    expect(finishUpgrade).not.toHaveBeenCalled();
  });

  it('stores one copy when a retry follows an import whose answer was lost', async () => {
    server.loseImportAnswer = true;
    const first = await upgrade.run();
    server.loseImportAnswer = false;

    const second = await upgrade.run();

    expect(first.ok).toBe(false);
    expect(await store.exists()).toBe(false);
    expect(second).toEqual({ ok: true, recoveryCode: null });
    expect(server.imports).toHaveLength(2);
    expect(server.imports[1]!.habits.map((h) => h.id)).toEqual(
      server.imports[0]!.habits.map((h) => h.id),
    );
    expect([
      server.habits.size,
      server.moods.size,
      server.notes.size,
      server.habitNotes.size,
    ]).toEqual([1, 2, 2, 1]);
  });

  it('with the private journal, makes the key first and sends the journal encrypted, which the account reads back', async () => {
    const result = await upgrade.run({ privateJournal: secret });

    expect(result.ok && result.recoveryCode).toMatch(recoveryCode);
    expect(callIndex('PUT /api/me/journal-key')).toBeLessThan(callIndex('POST /api/me/import'));
    expect(calls('POST /api/me/import')).toHaveLength(1);
    for (const call of mock.all) {
      const sent = JSON.stringify(call.body ?? null);
      for (const plain of plaintexts) expect(sent).not.toContain(plain);
    }
    expect(server.imports[0]!.journalKey).toBeNull();
    expect((await journal.moods()).map((m) => [m.id, m.label, m.archived])).toEqual([
      [uid(1), moodLabel, false],
      [uid(2), 'Synthetic old', true],
    ]);
    expect((await journal.notes()).notes).toMatchObject([
      { date: '2026-10-02', text: noteText, mood: `custom:${uid(1)}` },
      { date: '2026-10-03', text: 'Synthetic rest day', mood: `custom:${uid(2)}` },
    ]);
    expect((await journal.habitNotes()).notes).toMatchObject([
      { habitId: uid(1), date: '2026-10-02', text: habitNoteText },
    ]);
    expect(await store.load()).toMatchObject({
      habits: [],
      logs: [],
      moods: [],
      notes: [],
      habitNotes: [],
    });
  });

  it('keeps the first key and recovery code when a retry after a lost answer drops the private journal choice', async () => {
    server.loseImportAnswer = true;
    const first = await upgrade.run({ privateJournal: secret });
    server.loseImportAnswer = false;
    const code = (await store.load())?.upgrade?.recoveryCode;

    const second = await upgrade.run();

    expect(first.ok).toBe(false);
    expect(code).toMatch(recoveryCode);
    expect(second).toEqual({ ok: true, recoveryCode: code });
    expect(calls('PUT /api/me/journal-key')).toHaveLength(1);
    expect(server.imports[1]!.dayNotes!.every((n) => n.encrypted !== null && n.text === null)).toBe(
      true,
    );
    expect([server.moods.size, server.notes.size, server.habitNotes.size]).toEqual([2, 2, 1]);
  });

  it('sends the journal encrypted when a retry picks the private journal after a send that never landed', async () => {
    server.failImports = 1;
    await upgrade.run();
    const firstCalls = mock.all.length;

    const second = await upgrade.run({ privateJournal: secret });

    expect(second.ok).toBe(true);
    expect(server.notes.size).toBe(2);
    for (const call of mock.all.slice(firstCalls)) {
      const sent = JSON.stringify(call.body ?? null);
      for (const plain of plaintexts) expect(sent).not.toContain(plain);
    }
  });

  it('sends no plaintext journal when the account cannot be read back after making the key, and moves it encrypted on a retry', async () => {
    server.failMeWithKey = true;

    const first = await upgrade.run({ privateJournal: secret });

    expect(first.ok).toBe(false);
    expect(server.key).not.toBeNull();
    for (const call of mock.all) {
      const sent = JSON.stringify(call.body ?? null);
      for (const plain of plaintexts) expect(sent).not.toContain(plain);
    }
    server.failMeWithKey = false;
    await auth.loadMe(true);

    const second = await upgrade.run();

    expect(second.ok).toBe(true);
    expect([...server.notes.values()].every((n) => n['encrypted'])).toBe(true);
  });

  it('asks to unlock the private journal of an account whose key is not on this device, sending nothing', async () => {
    server.key = { version: 1 } as JournalKey;
    await auth.loadMe(true);

    const result = await upgrade.run();

    expect(result).toEqual({
      ok: false,
      reason: 'failed',
      message: 'Unlock Private mode on this device, then try again.',
    });
    expect(server.imports).toEqual([]);
    expect(await store.exists()).toBe(true);
  });

  it('says the data already moved to another account when the account answers that its records are not its own', async () => {
    server.foreignIds.add(uid(1));

    const result = await upgrade.run();

    expect(result).toEqual({
      ok: false,
      reason: 'failed',
      message: 'Your data already moved to another account. Sign in to that account to finish.',
    });
    expect(await store.exists()).toBe(true);
  });

  it('sends the device settings to the account before the import, leaving the theme out when unset', async () => {
    await upgrade.run();

    expect(server.patches).toEqual([
      {
        timezone: 'Europe/Berlin',
        graceDaysPerWeek: 1,
        showStreaks: false,
        calmMode: false,
        offerHabitNote: false,
        suggestPictures: true,
        units: 'metric',
        dayEndHour: 0,
        language: 'en',
      },
    ]);
    expect(callIndex('PATCH /api/me')).toBeLessThan(callIndex('POST /api/me/import'));
  });

  it('sends the chosen theme and calm mode with the device settings, and shown streaks of an older profile', async () => {
    await store.update((d) => {
      const { showStreaks: _, ...older } = d.profile;
      return {
        ...d,
        profile: {
          ...older,
          theme: 'tidepool',
          graceDaysPerWeek: 2,
          calmMode: true,
          suggestPictures: false,
          units: 'imperial',
          dayEndHour: 10,
        },
      };
    });

    await upgrade.run();

    expect(server.patches).toEqual([
      {
        timezone: 'Europe/Berlin',
        graceDaysPerWeek: 2,
        showStreaks: true,
        calmMode: true,
        offerHabitNote: false,
        suggestPictures: false,
        units: 'imperial',
        dayEndHour: 10,
        language: 'en',
        theme: 'tidepool',
      },
    ]);
    expect(server.imports[0]!.settings).toMatchObject({
      theme: 'tidepool',
      graceDaysPerWeek: 2,
      showStreaks: true,
      calmMode: true,
      units: 'imperial',
      dayEndHour: 10,
    });
  });

  it('sends the tips seen on this device and its Today order in the import settings', async () => {
    await store.update((d) => ({
      ...d,
      routines: [
        { id: uid(1), name: 'Synthetic mornings', reminderTime: null, reminderChannels: [] },
      ],
      profile: {
        ...d.profile,
        tipsSeen: ['streaks', 'routines', 'android'],
        todayOrder: [`h:${uid(1)}`, `r:${uid(1)}`],
      },
    }));

    await upgrade.run();

    expect(server.imports[0]!.settings).toMatchObject({
      tipsSeen: ['streaks', 'routines', 'android'],
      todayOrder: [`h:${uid(1)}`, `r:${uid(1)}`],
    });
  });

  it('sends the backfilled Today order of a device that never ran the backfill', async () => {
    await store.update((d) => {
      const { todayOrderRestored: _, ...older } = d.profile;
      return {
        ...d,
        habits: [
          ...d.habits,
          { ...d.habits[0], id: uid(2), name: 'Stretch', routineId: uid(1), routinePosition: 0 },
        ],
        routines: [
          { id: uid(1), name: 'Synthetic mornings', reminderTime: null, reminderChannels: [] },
        ],
        profile: { ...older, todayOrder: null },
      };
    });

    await upgrade.run();

    expect(server.imports[0]!.settings.todayOrder).toEqual([`r:${uid(1)}`, `h:${uid(1)}`]);
  });

  it('keeps the device data when the account got other habits after a send that never landed', async () => {
    server.failImports = 1;
    await upgrade.run();
    server.habits.set(uid(50), { ...habit, id: uid(50), name: 'Someone else' });

    const result = await upgrade.run();

    expect(result).toMatchObject({ ok: false, reason: 'conflict' });
    expect(server.imports).toHaveLength(1);
    expect(await store.exists()).toBe(true);
    expect(finishUpgrade).not.toHaveBeenCalled();
  });

  it('reports and leaves out notes and low days dated before the earliest habit start, and habit notes before their habit', async () => {
    await store.update((d) => ({
      ...d,
      lowDays: ['2026-09-25', '2026-10-05'],
      notes: [...d.notes, { date: '2026-09-20', text: 'Synthetic early note', mood: null }],
      habitNotes: [...(d.habitNotes ?? []), { habitId: uid(1), date: '2026-09-28', text: 'Synthetic early habit note' }],
    }));

    expect((await upgrade.summary())?.leftOut).toEqual({ notes: 1, habitNotes: 1, lowDays: 1 });
    await upgrade.run();

    expect(server.imports[0]!.dayMarks).toEqual([{ date: '2026-10-05', kind: 'lowDay' }]);
    expect(server.imports[0]!.dayNotes!.map((n) => n.date)).toEqual(['2026-10-02', '2026-10-03']);
    expect(server.imports[0]!.habitNotes!.map((n) => n.date)).toEqual(['2026-10-02']);
  });

  it('leaves early notes out of the private journal upload too', async () => {
    await store.update((d) => ({
      ...d,
      notes: [...d.notes, { date: '2026-09-20', text: 'Synthetic early note', mood: null }],
    }));

    const result = await upgrade.run({ privateJournal: secret });

    expect(result.ok).toBe(true);
    expect([...server.notes.keys()].sort()).toEqual(['2026-10-02', '2026-10-03']);
  });

  it('counts every note and low day as left out when there are no habits', async () => {
    await store.update((d) => ({
      ...d,
      habits: [],
      logs: [],
      habitNotes: [],
      lowDays: ['2026-10-05'],
    }));

    expect((await upgrade.summary())?.leftOut).toEqual({ notes: 2, habitNotes: 0, lowDays: 1 });
  });

  it('keeps the recovery code on the device after the move until it is acknowledged', async () => {
    const result = await upgrade.run({ privateJournal: secret });
    const code = result.ok ? result.recoveryCode : null;
    const sent = mock.all.length;

    expect(code).toMatch(recoveryCode);
    expect(finishUpgrade).not.toHaveBeenCalled();
    expect(await upgrade.pendingRecoveryCode()).toBe(code);
    expect(await upgrade.run()).toEqual({ ok: true, recoveryCode: code });
    expect(mock.all.length).toBe(sent);

    await upgrade.acknowledge();

    expect(await store.exists()).toBe(false);
    expect(await upgrade.pendingRecoveryCode()).toBeNull();
    expect(finishUpgrade).toHaveBeenCalledOnce();
  });

  it('keeps no slips or made-it days on the device while the recovery code waits', async () => {
    await store.update((d) => ({
      ...d,
      slips: [{ habitId: uid(1), date: '2026-10-02', count: 1, reasons: ['stressed'] }],
      madeIt: [{ habitId: uid(1), date: '2026-10-03' }],
    }));

    const result = await upgrade.run({ privateJournal: secret });

    const code = result.ok ? result.recoveryCode : null;
    const left = (await store.load())!;
    expect(code).toMatch(recoveryCode);
    expect(left.slips ?? []).toEqual([]);
    expect(left.madeIt ?? []).toEqual([]);
    expect(left.upgrade).toMatchObject({ finished: true, recoveryCode: code });
  });

  it('shows nothing waiting and no recovery code to another account after the move finished', async () => {
    await upgrade.run({ privateJournal: secret });
    auth.setMe({ ...server.me, id: 'account-2' });

    expect(await upgrade.summary()).toBeNull();
    expect(await upgrade.pendingRecoveryCode()).toBeNull();
    expect((await store.load())?.upgrade?.recoveryCode).toMatch(recoveryCode);
  });

  it('keeps device data added after a finished move instead of returning the old recovery code', async () => {
    await upgrade.run({ privateJournal: secret });
    await store.update((d) => ({ ...d, habits: deviceData().habits }));
    const sent = mock.all.length;

    const result = await upgrade.run();

    expect(result).toMatchObject({ ok: false, reason: 'failed' });
    expect(await upgrade.pendingRecoveryCode()).toBeNull();
    expect((await store.load())?.habits).toHaveLength(1);
    expect(mock.all.length).toBe(sent);
  });

  it('clears the device caches of the local user when the recovery code is acknowledged', async () => {
    await upgrade.run({ privateJournal: secret });
    const localUser = (await store.load())!.profile.userId;
    await device.saveHabits({ userId: localUser, habits: [] });

    await upgrade.acknowledge();

    expect(await device.habits(localUser)).toBeNull();
  });
});
