import { isRecordId, uuidv7 } from '../ids';
import { deviceDestination, noAccount } from './write';
import { type DataDocument, DocumentError, type EncryptedRecord } from './types';

type Fields = Record<string, unknown>;

const fail = (path: string): never => {
  throw new DocumentError(path);
};

function fields(value: unknown, path: string): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path);
  return value as Fields;
}

function field(record: Fields, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** `record[key]`, or `fallback` when it is missing or null. */
function or(record: Fields, key: string, fallback: unknown): unknown {
  return field(record, key) ?? fallback;
}

function items(record: Fields, key: string, required = false): Fields[] {
  const value = field(record, key);
  if ((value === undefined || value === null) && !required) return [];
  if (!Array.isArray(value)) fail(key);
  return (value as unknown[]).map((item, index) => fields(item, `${key}[${index}]`));
}

/** A v2 file's own record id, an int (files from before v1.34) or a UUID string, as text. */
function fileId(value: unknown, path: string): string {
  if (typeof value === 'string' && isRecordId(value)) return value;
  if (Number.isSafeInteger(value)) return String(value);
  return fail(path);
}

/** A v2 file's reference to one of its records, as {@link fileId} keeps it; `''` (matching nothing) for anything else. */
function fileRef(value: unknown): string {
  return typeof value === 'number' || typeof value === 'string' ? String(value) : '';
}

function exclusions(channels: unknown): string[] {
  return Array.isArray(channels) && channels.includes('mobile') ? [] : [deviceDestination];
}

function cipher(record: Fields): EncryptedRecord | null {
  return (field(record, 'encrypted') ?? null) as EncryptedRecord | null;
}

/**
 * `doc` with every habit, routine and mood under a new UUIDv7 and every reference following it (routine of a habit,
 * habit of a log, slip, mark or note, `custom:<id>` moods of plain day notes, the Today order). A reference to no
 * record of the file stays as it is. Throws {@link DocumentError} when an id appears twice in its section.
 */
export function withFreshIds(doc: DataDocument): DataDocument {
  const fresh = (section: string, records: readonly { id: string }[]) => {
    const ids = new Map<string, string>();
    records.forEach((r, index) => {
      if (ids.has(r.id)) fail(`${section}[${index}].id`);
      ids.set(r.id, uuidv7());
    });
    return ids;
  };
  const routines = fresh('routines', doc.routines);
  const habits = fresh('habits', doc.habits);
  const moods = fresh('moods', doc.moods ?? []);
  const habit = <T extends { habitId: string }>(r: T): T => ({
    ...r,
    habitId: habits.get(r.habitId) ?? r.habitId,
  });
  const mood = (key: string | null) => {
    const match = key === null ? null : /^custom:(.+)$/.exec(key);
    return match ? `custom:${moods.get(match[1]!) ?? match[1]}` : key;
  };
  const entry = (key: string) => {
    const match = /^([hr]):(.+)$/.exec(key);
    const ids = match?.[1] === 'h' ? habits : routines;
    return match ? `${match[1]}:${ids.get(match[2]!) ?? match[2]}` : key;
  };

  return {
    ...doc,
    settings: { ...doc.settings, todayOrder: doc.settings.todayOrder?.map(entry) ?? null },
    habits: doc.habits.map((h) => ({
      ...h,
      id: habits.get(h.id)!,
      routineId: h.routineId === null ? null : (routines.get(h.routineId) ?? h.routineId),
    })),
    routines: doc.routines.map((r) => ({ ...r, id: routines.get(r.id)! })),
    logs: doc.logs.map(habit),
    slips: doc.slips.map(habit),
    madeItDays: doc.madeItDays.map(habit),
    habitNotes: doc.habitNotes?.map(habit) ?? null,
    dayNotes: doc.dayNotes?.map((n) => (n.encrypted ? n : { ...n, mood: mood(n.mood) })) ?? null,
    moods: doc.moods?.map((m) => ({ ...m, id: moods.get(m.id)! })) ?? null,
  };
}

/**
 * A backup or export file of format v2 (`format_version: 2`, snake_case, int or UUID ids) as a data document v3 with a
 * new UUIDv7 for every habit, routine and mood and its references kept ({@link withFreshIds}). Members missing from
 * older files take their defaults, as the v2 backup reader did; values are carried over as they are and checked by the
 * caller. `now` is the creation time of routines and moods, which v2 files don't have. Throws {@link DocumentError}
 * for a section or record of the wrong type or a missing or repeated id.
 */
export function v2ToV3(value: unknown, now: Date = new Date()): DataDocument {
  const doc = fields(value, '');
  if (field(doc, 'format_version') !== 2) fail('format_version');
  const settings = fields(field(doc, 'settings'), 'settings');
  const created = now.toISOString();

  const timesPerDay = new Map<string, unknown>();
  const habits = items(doc, 'habits', true).map((h, index) => {
    const id = fileId(field(h, 'id'), `habits[${index}].id`);
    const single = field(h, 'reminder_time') ?? null;
    timesPerDay.set(id, or(h, 'times_per_day', 1));
    return {
      id,
      name: field(h, 'name'),
      kind: field(h, 'kind') === 'let_go' ? 'letGo' : or(h, 'kind', 'build'),
      frequency: field(h, 'frequency'),
      weeklyTarget: or(h, 'weekly_target', null),
      days: or(h, 'days', null),
      timesPerDay: or(h, 'times_per_day', 1),
      reminderTimes: or(h, 'reminder_times', single === null ? [] : [single]),
      timerMinutes: or(h, 'timer_minutes', null),
      picture: or(h, 'picture', null),
      portionAmount: or(h, 'portion_amount', null),
      portionUnit: or(h, 'portion_unit', null),
      pictureOfferAnswered: or(h, 'picture_offer_answered', false),
      pillSlots: or(h, 'pill_slots', []),
      routineId: field(h, 'routine_id') == null ? null : fileRef(field(h, 'routine_id')),
      routinePosition: or(h, 'routine_position', null),
      reminderExclusions: exclusions(field(h, 'reminder_channels')),
      pausedFrom: or(h, 'paused_from', null),
      pausedUntil: or(h, 'paused_until', null),
      createdAt: field(h, 'created_at'),
      nextReminderUtc: null,
      offerNote: true,
    };
  });

  const v3 = {
    formatVersion: 3,
    settings: {
      timezone: field(settings, 'timezone'),
      graceDaysPerWeek: field(settings, 'grace_days_per_week'),
      theme: or(settings, 'theme', null),
      secondReminderMinutes: or(settings, 'second_reminder_minutes', 0),
      showStreaks: or(settings, 'show_streaks', true),
      language: or(settings, 'language', 'en'),
      calmMode: or(settings, 'calm_mode', false),
      tipsSeen: or(settings, 'tips_seen', []),
      todayOrder: or(settings, 'today_order', null),
      offerHabitNote: or(settings, 'offer_habit_note', false),
      suggestPictures: or(settings, 'suggest_pictures', true),
      units: or(settings, 'units', 'metric'),
      discordWeeklySummary: or(settings, 'discord_weekly_summary', true),
    },
    habits,
    routines: items(doc, 'routines').map((r, index) => ({
      id: fileId(field(r, 'id'), `routines[${index}].id`),
      name: field(r, 'name'),
      reminderTime: or(r, 'reminder_time', null),
      reminderExclusions: exclusions(field(r, 'reminder_channels')),
      createdAt: created,
      nextReminderUtc: null,
    })),
    logs: items(doc, 'logs', true).map((l) => {
      const habitId = fileRef(field(l, 'habit_id'));
      const completed = field(l, 'completed');
      return {
        habitId,
        date: field(l, 'date'),
        count: or(l, 'count', completed === true ? (timesPerDay.get(habitId) ?? 1) : 0),
        completed,
        skipped: or(l, 'skipped', false),
        guildId: null,
      };
    }),
    slips: items(doc, 'slips').map((s) => ({
      habitId: fileRef(field(s, 'habit_id')),
      date: field(s, 'date'),
      count: field(s, 'count'),
      reasons: or(s, 'reasons', []),
    })),
    madeItDays: items(doc, 'made_it_days').map((m) => ({
      habitId: fileRef(field(m, 'habit_id')),
      date: field(m, 'date'),
    })),
    habitNotes: items(doc, 'habit_notes').map((n) => ({
      habitId: fileRef(field(n, 'habit_id')),
      date: field(n, 'date'),
      text: or(n, 'text', null),
      encrypted: cipher(n),
    })),
    dayMarks: items(doc, 'day_marks').map((m) => ({
      date: field(m, 'date'),
      kind: field(m, 'kind') === 'low_day' ? 'lowDay' : field(m, 'kind'),
    })),
    dayNotes: items(doc, 'day_notes').map((n) => ({
      date: field(n, 'date'),
      text: or(n, 'text', null),
      mood: or(n, 'mood', null),
      encrypted: cipher(n),
    })),
    moods: items(doc, 'moods').map((m, index) => ({
      id: fileId(field(m, 'id'), `moods[${index}].id`),
      label: or(m, 'label', null),
      emoji: or(m, 'emoji', null),
      archived: or(m, 'archived', false),
      encrypted: cipher(m),
      createdAt: created,
    })),
    journalKey: null,
    helps: null,
    account: noAccount(),
  };
  return withFreshIds(v3 as DataDocument);
}
