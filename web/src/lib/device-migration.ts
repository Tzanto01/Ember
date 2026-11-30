import type { CachedHabits, DeviceStore, QueuedEdit, Rewrite } from './device-store';
import { currentId, type IdKind, isLegacyId, legacyId, uuidv7 } from './ids';
import { localModeOn } from './local/mode';
import type { LocalStore } from './local/store';
import type { LegacyIds, LocalData } from './local/types';

type Row = Record<string, unknown>;

/** The no-account store's old int ids and the fresh UUIDv7 each got, for the rest of the device data of its user. */
interface LocalIds {
  userId: string;
  ids: LegacyIds;
}

const noIds = (): LegacyIds => ({ habit: {}, routine: {}, mood: {} });

/** Resolves an id of `kind` that may still be an old int, for the user the data belongs to. */
type Resolve = (kind: IdKind, id: unknown) => Promise<unknown>;

const asInt = (value: unknown): number | null => {
  const text = typeof value === 'number' ? String(value) : value;
  return typeof text === 'string' && isLegacyId(text) ? Number(text) : null;
};

const isNumbered = (records: Row[]) => records.some((r) => typeof r['id'] === 'number');

/**
 * Brings what this device stored before API v1.34 to UUID ids, before anything else reads it. Server records (queued
 * day edits, cached habit lists, the kept `me`) take the derived {@link legacyId}; the no-account store's own records
 * take fresh UUIDv7s, never derived ones, which could match another account's records once moved into an account, and
 * every reference to them follows, through the map the store keeps (`profile.legacyIds`). Data already in the current
 * form, and a fresh install's, are left alone, so it is safe on every start. A run that can't read the no-account store
 * changes nothing, and one that can't renumber it leaves its user's old ints for the next run. Never throws.
 */
export async function migrateDevice(
  device: DeviceStore,
  local: LocalStore,
  storage: () => Storage = () => localStorage,
): Promise<void> {
  const loaded = await local.load().then(
    (data) => ({ data }),
    () => null,
  );
  if (!loaded) return;
  const before = loaded.data;
  const localIds = before && (await migrateLocal(local, before).catch(() => keptIds(before)));
  const resolverFor =
    (userId: unknown): Resolve =>
    async (kind, id) => {
      if (!localIds || userId !== localIds.userId) return currentId(kind, id);
      const n = asInt(id);
      return n === null ? id : (localIds.ids[kind][n] ?? id);
    };
  await migrateDeviceStore(device, resolverFor).catch(() => undefined);
  await migrateStorage(storage, resolverFor, localIds).catch(() => undefined);
}

/** The renumbering an earlier run kept in `data`. */
function keptIds(data: LocalData): LocalIds {
  return { userId: data.profile.userId, ids: data.profile.legacyIds ?? noIds() };
}

async function migrateLocal(store: LocalStore, before: LocalData): Promise<LocalIds> {
  if (!needsLocal(before)) return keptIds(before);
  const accountMoods = new Map<number, string>();
  for (const value of Object.values(before.upgrade?.moodIds ?? {})) {
    const n = asInt(value);
    if (n !== null) accountMoods.set(n, await legacyId('mood', n));
  }
  const after = await store.update((data) => {
    if (needsLocal(data)) renumberLocal(data, accountMoods);
    return data;
  });
  return keptIds(after);
}

function needsLocal(data: LocalData): boolean {
  return (
    'nextIds' in data.profile ||
    [data.habits, data.routines, data.moods].some((list) => isNumbered(list as unknown as Row[]))
  );
}

/**
 * Gives the store's int-id habits, routines and moods fresh UUIDv7s (in their old order), rewrites every reference and
 * adds the old ids to `profile.legacyIds`.
 */
function renumberLocal(data: LocalData, accountMoods: Map<number, string>): void {
  const renumber = (records: Row[]) => {
    const ids: Record<string, string> = {};
    const numbered = records.filter((r) => typeof r['id'] === 'number');
    for (const record of numbered.sort((a, b) => (a['id'] as number) - (b['id'] as number))) {
      const id = uuidv7();
      ids[String(record['id'])] = id;
      record['id'] = id;
    }
    return ids;
  };
  const ids: LegacyIds = {
    habit: renumber(data.habits as unknown as Row[]),
    routine: renumber(data.routines as unknown as Row[]),
    mood: renumber(data.moods as unknown as Row[]),
  };
  const ref = (kind: IdKind, value: unknown) => {
    const n = asInt(value);
    return n === null ? value : (ids[kind][n] ?? value);
  };
  for (const habit of data.habits as unknown as Row[])
    habit['routineId'] = ref('routine', habit['routineId']);
  const byHabit = [
    data.logs,
    data.slips ?? [],
    data.madeIt ?? [],
    data.habitNotes ?? [],
  ].flat() as unknown as Row[];
  for (const row of byHabit) row['habitId'] = ref('habit', row['habitId']);
  for (const note of data.notes) note.mood = moodRef(note.mood, (n) => ids.mood[n]);
  const profile = data.profile as typeof data.profile & { nextIds?: unknown };
  if (profile.todayOrder)
    profile.todayOrder = profile.todayOrder.map((key) => keyRef(key, (kind, n) => ids[kind][n]));
  delete profile.nextIds;
  const kept = profile.legacyIds ?? noIds();
  profile.legacyIds = {
    habit: { ...kept.habit, ...ids.habit },
    routine: { ...kept.routine, ...ids.routine },
    mood: { ...kept.mood, ...ids.mood },
  };
  const upgrade = data.upgrade;
  if (upgrade) {
    upgrade.moodIds = Object.fromEntries(
      Object.entries(upgrade.moodIds).map(([device, account]) => [
        String(ref('mood', device)),
        accountMoods.get(asInt(account) ?? 0) ?? account,
      ]),
    );
    upgrade.archivedMoods = upgrade.archivedMoods.map((id) => String(ref('mood', id)));
    upgrade.habitNotesDone = upgrade.habitNotesDone?.map((done) => {
      const at = done.indexOf('|');
      if (at < 0) return done;
      return `${String(ref('habit', done.slice(0, at)))}${done.slice(at)}`;
    });
  }
}

/** `custom:<n>` with `n` replaced by `lookup(n)` when it has one; anything else unchanged. */
function moodRef<T extends string | null>(mood: T, lookup: (n: number) => string | undefined): T {
  const n = mood?.startsWith('custom:') ? asInt(mood.slice(7)) : null;
  const id = n === null ? undefined : lookup(n);
  return id === undefined ? mood : (`custom:${id}` as T);
}

/** A Today order key `h:<n>` or `r:<n>` with `n` replaced by `lookup`'s id when it has one; anything else unchanged. */
function keyRef(key: string, lookup: (kind: IdKind, n: number) => string | undefined): string {
  const kind = key.startsWith('h:') ? 'habit' : key.startsWith('r:') ? 'routine' : null;
  const n = kind ? asInt(key.slice(2)) : null;
  const id = kind && n !== null ? lookup(kind, n) : undefined;
  return id === undefined ? key : `${key.slice(0, 2)}${id}`;
}

async function keyNow(key: string, resolve: Resolve): Promise<string> {
  const kind = key.startsWith('h:') ? 'habit' : key.startsWith('r:') ? 'routine' : null;
  if (!kind) return key;
  const id = await resolve(kind, key.slice(2));
  return typeof id === 'string' ? `${key.slice(0, 2)}${id}` : key;
}

async function migrateDeviceStore(
  device: DeviceStore,
  resolverFor: (userId: unknown) => Resolve,
): Promise<void> {
  const { edits, habits } = await device.everything();
  const changedEdits: Rewrite<QueuedEdit>[] = [];
  for (const stored of edits as Row[]) {
    const resolve = resolverFor(stored['userId']);
    const next: Row = { ...stored };
    if (next['kind'] === 'note') {
      const body = next['body'] as Row | null;
      if (body && typeof body['mood'] === 'string') {
        const mood = await resolveMood(body['mood'], resolve);
        if (mood !== body['mood']) next['body'] = { ...body, mood };
      }
    } else {
      next['habitId'] = await resolve('habit', next['habitId']);
    }
    if (JSON.stringify(next) !== JSON.stringify(stored))
      changedEdits.push({ before: stored, after: next as unknown as QueuedEdit });
  }
  const changedHabits: Rewrite<CachedHabits>[] = [];
  for (const stored of habits as Row[]) {
    const resolve = resolverFor(stored['userId']);
    const list = (key: string) => (Array.isArray(stored[key]) ? (stored[key] as Row[]) : []);
    const next: Row = {
      ...stored,
      habits: await Promise.all(
        list('habits').map(async (habit) => ({
          ...habit,
          id: await resolve('habit', habit['id']),
          ...('routineId' in habit
            ? { routineId: await resolve('routine', habit['routineId']) }
            : {}),
        })),
      ),
    };
    if (Array.isArray(stored['routines'])) {
      next['routines'] = await Promise.all(
        list('routines').map(async (routine) => ({
          ...routine,
          id: await resolve('routine', routine['id']),
          habitIds: await Promise.all(
            (Array.isArray(routine['habitIds']) ? routine['habitIds'] : []).map((id) =>
              resolve('habit', id),
            ),
          ),
        })),
      );
    }
    if (JSON.stringify(next) !== JSON.stringify(stored))
      changedHabits.push({ before: stored, after: next as unknown as CachedHabits });
  }
  await device.rewrite(changedEdits, changedHabits);
}

async function resolveMood(mood: string, resolve: Resolve): Promise<string> {
  const n = mood.startsWith('custom:') ? asInt(mood.slice(7)) : null;
  if (n === null) return mood;
  const id = await resolve('mood', n);
  return typeof id === 'string' ? `custom:${id}` : mood;
}

const openRoutinesKey = 'ember.openRoutines';
const timerKey = 'ember.habitTimer';
const offlineMeKey = 'ember.offlineMe';

/**
 * localStorage items naming habits or routines: the routines open on Today (the no-account store's while that mode is
 * on, else the account's), the habit timer and the kept `me`'s Today order. Unreadable items are left for their readers.
 */
async function migrateStorage(
  storageOf: () => Storage,
  resolverFor: (userId: unknown) => Resolve,
  localIds: LocalIds | null,
): Promise<void> {
  const storage = storageOf();
  const open = storage.getItem(openRoutinesKey);
  if (open) {
    const resolve = resolverFor(localModeOn() ? localIds?.userId : null);
    const ids = await Promise.all(open.split(',').map((id) => resolve('routine', id)));
    const next = ids.map(String).join(',');
    if (next !== open) storage.setItem(openRoutinesKey, next);
  }
  await rewriteJson(storage, timerKey, async (timer) => {
    if (!('habitId' in timer)) return timer;
    return { ...timer, habitId: await resolverFor(timer['userId'])('habit', timer['habitId']) };
  });
  await rewriteJson(storage, offlineMeKey, async (me) => {
    if (!Array.isArray(me['todayOrder'])) return me;
    const resolve = resolverFor(me['id']);
    return {
      ...me,
      todayOrder: await Promise.all(
        (me['todayOrder'] as unknown[]).map((key) =>
          typeof key === 'string' ? keyNow(key, resolve) : key,
        ),
      ),
    };
  });
}

async function rewriteJson(
  storage: Storage,
  key: string,
  fn: (value: Row) => Promise<Row>,
): Promise<void> {
  const raw = storage.getItem(key);
  if (raw === null) return;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
  const next = JSON.stringify(await fn(value as Row));
  if (next !== raw) storage.setItem(key, next);
}
