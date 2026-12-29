import { isOffday } from './calendar';
import { explicitSlots, resizeSlots, slotsOf } from './day-slots';
import type { AnyHabit, DayEntry, DayNoteBody, DayState, Habit, Routine } from './models';
import { isPeriodic } from './periods';

/**
 * One day edit made while offline: `completed` null means "clear the day"; `count` (v1.6) sends the absolute
 * `PUT { count }` instead and wins over `completed`; `slots` (v1.42) sends `PUT { slots }`, the exact slots ticked, and wins over
 * both. Entries stored before v1.6 have no `kind`.
 */
export interface DayEdit {
  kind?: 'day';
  habitId: string;
  date: string;
  completed: boolean | null;
  count?: number;
  slots?: number[];
}

/** One journal edit made while offline (v1.6): `body` null deletes the day's note. Encrypted already when private. */
export interface NoteEdit {
  kind: 'note';
  date: string;
  body: DayNoteBody | null;
}

/** Anything the offline queue replays. */
export type QueueEdit = DayEdit | NoteEdit;

/** A queued {@link QueueEdit}, keyed by the user who made it; `seq` keeps the replay order. */
export type QueuedEdit = QueueEdit & {
  seq: number;
  userId: string;
};

/** True for a habit day edit (including entries queued before v1.6). */
export function isDayEdit(edit: QueueEdit): edit is DayEdit {
  return edit.kind !== 'note';
}

/** The day state a count reaches: done at `timesPerDay`, partial below it, pending at zero. */
export function stateForCount(count: number, timesPerDay: number): DayState {
  return count >= timesPerDay ? 'done' : count > 0 ? 'partial' : 'pending';
}

/** The habit list last seen for a user, so the app can schedule reminders while offline. */
export interface CachedHabits {
  userId: string;
  timeZone: string;
  habits: AnyHabit[];
  /** The user's routines (v1.6); missing in entries cached before. */
  routines?: Routine[];
}

/**
 * The habit with `edit` applied to its `today` or `yesterday` entry when the edit is for that day (optimistic view). A
 * day left without check-ins rests the way the server shows it: paused, a low day (`lowDay` for today, by default when
 * the day shows one), off the habit's schedule (or shown as off), else pending. A weekly or monthly habit's `stats.period.done`
 * (and `stats.week.done` of a weekly one) follows a day that gains or loses its check-in.
 */
export function withDayEdit(habit: Habit, edit: QueueEdit, lowDay = habit.today.state === 'lowday'): Habit {
  if (!isDayEdit(edit) || edit.habitId !== habit.id) return habit;
  const { today, yesterday } = habit;
  if (yesterday && yesterday.date === edit.date)
    return {
      ...habit,
      yesterday: editedDay(habit, yesterday, edit, yesterday.state === 'paused', yesterday.state === 'lowday'),
    };
  if (today.date !== edit.date) return habit;
  const next = { ...habit, today: editedDay(habit, today, edit, habit.pausedToday, lowDay) };
  const { week, period } = habit.stats;
  const delta = Number(checkedIn(next.today)) - Number(checkedIn(today));
  if (!isPeriodic(habit.frequency) || !delta) return next;
  return {
    ...next,
    stats: {
      ...next.stats,
      week: week && { ...week, done: week.done + delta },
      period: period && { ...period, done: period.done + delta },
    },
  };
}

/** True when the day has a check-in, whatever state covers it (a low day or a pause keeps the count). */
export function checkedIn(day: DayEntry): boolean {
  return day.count > 0 || day.state === 'done';
}

/** True when the habit reached today's target: done, or its count at `timesPerDay` under a low day or a pause. */
export function reachedTarget(habit: Habit): boolean {
  return habit.today.state === 'done' || habit.today.count >= habit.timesPerDay;
}

function editedDay(habit: Habit, day: DayEntry, edit: DayEdit, paused: boolean, lowDay: boolean): DayEntry {
  const target = habit.timesPerDay ?? 1;
  const resting: DayState = paused
    ? 'paused'
    : lowDay
      ? 'lowday'
      : isOffday(habit, edit.date) || day.state === 'offday'
        ? 'offday'
        : 'pending';
  if (edit.slots !== undefined || edit.count !== undefined) {
    const slots = edit.slots ?? resizeSlots(slotsOf(day), edit.count!, target);
    const count = slots.length;
    const state = count === 0 ? resting : stateForCount(count, target);
    const completed = state === 'done' ? true : null;
    return { date: edit.date, state, completed, count, skipped: false, ...explicitSlots(slots) };
  }
  const state = edit.completed === true ? 'done' : resting;
  const count = edit.completed === true ? target : 0;
  return {
    date: edit.date,
    state,
    completed: edit.completed,
    count,
    skipped: edit.completed === false,
  };
}

/** A stored record as it was read (`before`) and what replaces it (`after`, under the same key). */
export interface Rewrite<T> {
  before: unknown;
  after: T;
}

const dbName = 'ember-device';
const edits = 'edits';
const cache = 'cache';

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function completed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/**
 * The device's IndexedDB: queued offline day edits (per user, in order) and the cached habit list.
 * Everything here belongs to one user and is wiped on logout and account deletion.
 */
export class DeviceStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(edits))
          db.createObjectStore(edits, { keyPath: 'seq', autoIncrement: true }).createIndex('userId', 'userId');
        if (!db.objectStoreNames.contains(cache)) db.createObjectStore(cache, { keyPath: 'userId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  }

  private async store(name: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.open()).transaction(name, mode).objectStore(name);
  }

  /** Appends an edit to the user's queue. */
  async addEdit(userId: string, edit: QueueEdit): Promise<void> {
    await done((await this.store(edits, 'readwrite')).add({ ...edit, userId }));
  }

  /** The user's queued edits, oldest first. */
  async edits(userId: string): Promise<QueuedEdit[]> {
    const all = await done((await this.store(edits, 'readonly')).index('userId').getAll(userId));
    return (all as QueuedEdit[]).sort((a, b) => a.seq - b.seq);
  }

  async deleteEdit(seq: number): Promise<void> {
    await done((await this.store(edits, 'readwrite')).delete(seq));
  }

  /**
   * Stores the user's habit list; without `routines` it keeps the routines already stored for the user. A habit whose pill
   * slot text is sealed (Private mode) is stored sealed, even when the caller read it: the names and notes never reach disk.
   */
  async saveHabits(entry: CachedHabits): Promise<void> {
    const habits = entry.habits.map((habit) =>
      habit.pillSlotText
        ? { ...habit, pillSlots: habit.pillSlots.map((slot) => ({ ...slot, name: '', note: '' })) }
        : habit,
    );
    await this.updateCached(entry.userId, (stored) => ({ ...entry, habits, routines: entry.routines ?? stored?.routines }));
  }

  /**
   * Stores the user's routines in their cached habit list; without a cached list it stores nothing, since an entry needs
   * the habits and time zone.
   */
  async saveRoutines(userId: string, routines: Routine[]): Promise<void> {
    await this.updateCached(userId, (stored) => stored && { ...stored, routines });
  }

  private async updateCached(
    userId: string,
    next: (stored: CachedHabits | undefined) => CachedHabits | undefined,
  ): Promise<void> {
    const transaction = (await this.open()).transaction(cache, 'readwrite');
    const objects = transaction.objectStore(cache);
    const current = objects.get(userId);
    current.onsuccess = () => {
      const after = next(current.result as CachedHabits | undefined);
      if (after) objects.put(after);
    };
    await completed(transaction);
  }

  async habits(userId: string): Promise<CachedHabits | null> {
    return (
      ((await done((await this.store(cache, 'readonly')).get(userId))) as
        CachedHabits | undefined) ?? null
    );
  }

  /** Removes the user's cached habits and keeps the queued edits. */
  async deleteHabits(userId: string): Promise<void> {
    await done((await this.store(cache, 'readwrite')).delete(userId));
  }

  /** Removes every cached habit list but `userId`'s (null: all of them) and keeps the queued edits. */
  async keepHabitsOf(userId: string | null): Promise<void> {
    const habits = await this.store(cache, 'readwrite');
    const others = (await done(habits.getAllKeys())).filter((key) => key !== userId);
    await Promise.all(others.map((key) => done(habits.delete(key))));
  }

  /** Every user's queued edits and cached habit lists, as stored (for the device migration). */
  async everything(): Promise<{ edits: unknown[]; habits: unknown[] }> {
    const [queued, cached] = await Promise.all([
      done((await this.store(edits, 'readonly')).getAll()),
      done((await this.store(cache, 'readonly')).getAll()),
    ]);
    return { edits: queued, habits: cached };
  }

  /**
   * Replaces queued edits (by `seq`) and cached habit lists (by `userId`) read through {@link everything}, in one
   * transaction that writes each `after` only while the store still holds exactly its `before`: a record that another
   * tab deleted (a replayed edit) or rewrote since is left as it is now.
   */
  async rewrite(
    queued: Rewrite<QueuedEdit>[],
    cached: Rewrite<CachedHabits>[],
  ): Promise<void> {
    if (!queued.length && !cached.length) return;
    const transaction = (await this.open()).transaction([edits, cache], 'readwrite');
    const replace = <T>(name: string, key: IDBValidKey, { before, after }: Rewrite<T>) => {
      const objects = transaction.objectStore(name);
      const current = objects.get(key);
      current.onsuccess = () => {
        if (current.result !== undefined && JSON.stringify(current.result) === JSON.stringify(before))
          objects.put(after);
      };
    };
    for (const change of queued) replace(edits, change.after.seq, change);
    for (const change of cached) replace(cache, change.after.userId, change);
    await completed(transaction);
  }

  /** Removes the user's queued edits and cached habits. */
  async clearUser(userId: string): Promise<void> {
    const queue = await this.store(edits, 'readwrite');
    const keys = await done(queue.index('userId').getAllKeys(userId));
    await Promise.all(keys.map((key) => done(queue.delete(key))));
    await done((await this.store(cache, 'readwrite')).delete(userId));
  }
}
