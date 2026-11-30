import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrateDevice } from './device-migration';
import { type CachedHabits, DeviceStore, type QueueEdit } from './device-store';
import { isNewId, legacyId } from './ids';
import { storedIds } from './local/legacy-ids';
import { LocalStore } from './local/store';
import type { LocalData } from './local/types';

const account = 'account-user';
const device = 'device-user';

/** A no-account store as saved before UUID ids: int ids, `nextIds`, and every kind of reference to them. */
const oldLocal = {
  profile: {
    userId: device,
    timezone: 'Europe/Berlin',
    graceDaysPerWeek: 1,
    theme: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastBackupAt: null,
    backupReminderSnoozedUntil: null,
    todayOrder: ['r:1', 'h:2', 'h:9'],
    nextIds: { habit: 3, routine: 2, mood: 2 },
  },
  habits: [
    {
      id: 2,
      name: 'Walk',
      routineId: null,
      routinePosition: null,
      createdAt: '2026-01-02T00:00:00.000Z',
    },
    {
      id: 1,
      name: 'Stretch',
      routineId: 1,
      routinePosition: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ],
  logs: [{ habitId: 1, date: '2026-02-01', completed: true, count: 1 }],
  slips: [{ habitId: 2, date: '2026-02-02', count: 1, reasons: [] }],
  madeIt: [{ habitId: 2, date: '2026-02-03' }],
  lowDays: [],
  routines: [{ id: 1, name: 'Morning', reminderTime: null, reminderChannels: [] }],
  moods: [{ id: 1, label: 'Cozy', emoji: null, archived: true }],
  notes: [{ date: '2026-02-01', text: 'ok', mood: 'custom:1' }],
  habitNotes: [{ habitId: 1, date: '2026-02-01', text: 'easy' }],
  upgrade: {
    userId: account,
    importSent: true,
    imported: true,
    journalOmitted: true,
    journalEnabled: true,
    recoveryCode: null,
    moodIds: { '1': 7 },
    archivedMoods: [1],
    notesDone: [],
    habitNotesDone: ['1|2026-02-01'],
  },
};

async function snapshot(deviceStore: DeviceStore, local: LocalStore) {
  return {
    device: await deviceStore.everything(),
    local: await local.load(),
    storage: { ...localStorage },
  };
}

describe('migrateDevice', () => {
  let deviceStore: DeviceStore;
  let local: LocalStore;

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    localStorage.clear();
    deviceStore = new DeviceStore();
    local = new LocalStore();
  });

  afterEach(() => vi.restoreAllMocks());

  it('moves an old device to UUID ids consistently, and a second run changes nothing', async () => {
    await local.replace(oldLocal as unknown as LocalData);
    await deviceStore.addEdit(account, {
      habitId: 3,
      date: '2026-02-04',
      completed: true,
    } as unknown as QueueEdit);
    await deviceStore.addEdit(account, {
      kind: 'note',
      date: '2026-02-04',
      body: { text: 'hi', mood: 'custom:5' },
    } as QueueEdit);
    await deviceStore.saveHabits({
      userId: account,
      timeZone: 'Europe/Berlin',
      habits: [{ id: 3, routineId: 4, name: 'Read' }],
      routines: [{ id: 4, name: 'Evening', habitIds: [3] }],
    } as unknown as CachedHabits);
    localStorage.setItem('ember.mode', 'local');
    localStorage.setItem('ember.openRoutines', '1');
    localStorage.setItem(
      'ember.habitTimer',
      JSON.stringify({ userId: device, habitId: 2, name: 'Walk' }),
    );
    localStorage.setItem(
      'ember.offlineMe',
      JSON.stringify({ id: account, todayOrder: ['h:3', 'r:4'] }),
    );

    await migrateDevice(deviceStore, local);

    const habit3 = await legacyId('habit', 3);
    const routine4 = await legacyId('routine', 4);
    const { edits, habits: cached } = await deviceStore.everything();
    expect(edits).toMatchObject([
      { habitId: habit3 },
      { body: { text: 'hi', mood: `custom:${await legacyId('mood', 5)}` } },
    ]);
    expect(cached).toMatchObject([
      {
        habits: [{ id: habit3, routineId: routine4 }],
        routines: [{ id: routine4, habitIds: [habit3] }],
      },
    ]);

    const data = (await local.load())!;
    const stretch = data.habits.find((h) => h.name === 'Stretch')!.id;
    const walk = data.habits.find((h) => h.name === 'Walk')!.id;
    const morning = data.routines[0]!.id;
    const cozy = data.moods[0]!.id;
    for (const id of [stretch, walk, morning, cozy]) expect(isNewId(id)).toBe(true);
    expect(stretch < walk).toBe(true);
    expect(data.habits.find((h) => h.id === stretch)!.routineId).toBe(morning);
    expect(data.logs[0]!.habitId).toBe(stretch);
    expect(data.slips![0]!.habitId).toBe(walk);
    expect(data.madeIt![0]!.habitId).toBe(walk);
    expect(data.habitNotes![0]!.habitId).toBe(stretch);
    expect(data.notes[0]!.mood).toBe(`custom:${cozy}`);
    expect(data.profile.todayOrder).toEqual([`r:${morning}`, `h:${walk}`, 'h:9']);
    expect('nextIds' in data.profile).toBe(false);
    expect(data.upgrade).toMatchObject({
      moodIds: { [cozy]: await legacyId('mood', 7) },
      archivedMoods: [cozy],
      habitNotesDone: [`${stretch}|2026-02-01`],
    });

    expect(localStorage.getItem('ember.openRoutines')).toBe(morning);
    expect(JSON.parse(localStorage.getItem('ember.habitTimer')!)).toMatchObject({ habitId: walk });
    expect(JSON.parse(localStorage.getItem('ember.offlineMe')!)).toMatchObject({
      todayOrder: [`h:${habit3}`, `r:${routine4}`],
    });

    const once = await snapshot(deviceStore, local);
    await migrateDevice(deviceStore, local);
    expect(await snapshot(deviceStore, local)).toEqual(once);
  });

  it("keeps the no-account store's old ids, so ids handed over later still find its records", async () => {
    await local.replace(oldLocal as unknown as LocalData);

    await migrateDevice(deviceStore, local);

    const data = (await local.load())!;
    const walk = data.habits.find((h) => h.name === 'Walk')!.id;
    const ids = storedIds(local);
    expect(await ids('habit', '2', device)).toBe(walk);
    expect(await ids('routine', 1, device)).toBe(data.routines[0]!.id);
    expect(await ids('mood', '1')).toBe(data.moods[0]!.id);
    expect(await ids('habit', '9', device)).toBe('9');
    expect(await ids('habit', '2', account)).toBe(await legacyId('habit', 2));
  });

  describe('with a no-account user whose cached rows and habit timer still hold int ids', () => {
    beforeEach(async () => {
      await local.replace(oldLocal as unknown as LocalData);
      await deviceStore.saveHabits({
        userId: device,
        timeZone: 'Europe/Berlin',
        habits: [{ id: 2, routineId: null, name: 'Walk' }],
        routines: [{ id: 1, name: 'Morning', habitIds: [1] }],
      } as unknown as CachedHabits);
      await deviceStore.addEdit(account, {
        habitId: 3,
        date: '2026-02-04',
        completed: true,
      } as unknown as QueueEdit);
      localStorage.setItem(
        'ember.habitTimer',
        JSON.stringify({ userId: device, habitId: 2, name: 'Walk' }),
      );
    });

    async function expectRenumbered() {
      const data = (await local.load())!;
      const walk = data.habits.find((h) => h.name === 'Walk')!.id;
      const stretch = data.habits.find((h) => h.name === 'Stretch')!.id;
      expect(await deviceStore.habits(device)).toMatchObject({
        habits: [{ id: walk }],
        routines: [{ id: data.routines[0]!.id, habitIds: [stretch] }],
      });
      expect(JSON.parse(localStorage.getItem('ember.habitTimer')!)).toMatchObject({
        habitId: walk,
      });
      expect(await deviceStore.edits(account)).toMatchObject([
        { habitId: await legacyId('habit', 3) },
      ]);
    }

    it('leaves them for the next run when the store update fails, and that run renumbers them', async () => {
      vi.spyOn(local, 'update').mockRejectedValueOnce(new Error('QuotaExceededError'));

      await migrateDevice(deviceStore, local);

      expect(await deviceStore.habits(device)).toMatchObject({
        habits: [{ id: 2 }],
        routines: [{ id: 1, habitIds: [1] }],
      });
      expect(JSON.parse(localStorage.getItem('ember.habitTimer')!)).toMatchObject({ habitId: 2 });
      expect(await deviceStore.edits(account)).toMatchObject([
        { habitId: await legacyId('habit', 3) },
      ]);

      await migrateDevice(deviceStore, local);

      await expectRenumbered();
    });

    it('renumbers them on the next run when this one stopped after renumbering the store', async () => {
      vi.spyOn(deviceStore, 'everything').mockRejectedValueOnce(new Error('stopped'));
      vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
        throw new Error('stopped');
      });

      await migrateDevice(deviceStore, local);
      vi.restoreAllMocks();
      expect(JSON.parse(localStorage.getItem('ember.habitTimer')!)).toMatchObject({ habitId: 2 });

      await migrateDevice(deviceStore, local);

      await expectRenumbered();
    });

    it('changes nothing while the store cannot be read', async () => {
      const before = await snapshot(deviceStore, local);
      vi.spyOn(local, 'load').mockRejectedValueOnce(new Error('blocked'));

      await migrateDevice(deviceStore, local);

      expect(await snapshot(deviceStore, local)).toEqual(before);
    });
  });

  it('keeps what another tab changed while its run overlapped: a replayed edit stays gone, a newer habit list stays', async () => {
    await deviceStore.addEdit(account, {
      habitId: 3,
      date: '2026-02-04',
      completed: true,
    } as unknown as QueueEdit);
    await deviceStore.saveHabits({
      userId: account,
      timeZone: 'Europe/Berlin',
      habits: [{ id: 3, routineId: null, name: 'Read' }],
    } as unknown as CachedHabits);
    const newer = { id: await legacyId('habit', 3), routineId: null, name: 'Read more' };
    const read = deviceStore.everything.bind(deviceStore);
    vi.spyOn(deviceStore, 'everything').mockImplementationOnce(async () => {
      const seen = await read();
      const otherTab = new DeviceStore();
      await migrateDevice(otherTab, local);
      const [replayed] = await otherTab.edits(account);
      await otherTab.deleteEdit(replayed!.seq);
      await otherTab.saveHabits({
        userId: account,
        timeZone: 'Europe/Berlin',
        habits: [newer],
      } as unknown as CachedHabits);
      return seen;
    });

    await migrateDevice(deviceStore, local);

    expect(await deviceStore.edits(account)).toEqual([]);
    expect((await deviceStore.habits(account))!.habits).toEqual([newer]);
  });

  it('still converts the queue when the browser blocks localStorage', async () => {
    await deviceStore.addEdit(account, {
      habitId: 3,
      date: '2026-02-04',
      completed: true,
    } as unknown as QueueEdit);
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });

    await migrateDevice(deviceStore, local);

    expect(await deviceStore.edits(account)).toMatchObject([
      { habitId: await legacyId('habit', 3) },
    ]);
  });

  it('leaves a fresh install as it is', async () => {
    await migrateDevice(deviceStore, local);

    expect(await snapshot(deviceStore, local)).toEqual({
      device: { edits: [], habits: [] },
      local: null,
      storage: {},
    });
  });
});
