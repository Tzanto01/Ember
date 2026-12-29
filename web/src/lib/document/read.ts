import { isRecordId } from '../ids';
import { type DataDocument, DocumentError } from './types';

type Check = (value: unknown, path: string) => void;

const fail = (path: string): never => {
  throw new DocumentError(path);
};

const string: Check = (value, path) => {
  if (typeof value !== 'string') fail(path);
};
const int: Check = (value, path) => {
  if (!Number.isInteger(value)) fail(path);
};
const bool: Check = (value, path) => {
  if (typeof value !== 'boolean') fail(path);
};
const id: Check = (value, path) => {
  if (!isRecordId(value)) fail(path);
};

function nullable(check: Check): Check {
  return (value, path) => {
    if (value !== null) check(value, path);
  };
}

function list(check: Check): Check {
  return (value, path) => {
    if (!Array.isArray(value)) fail(path);
    (value as unknown[]).forEach((item, index) => check(item, `${path}[${index}]`));
  };
}

/** An object with exactly the `members` and any of the `optional` ones, each passing its check. */
function record(members: Record<string, Check>, optional: Record<string, Check> = {}): Check {
  const names = Object.keys(members);
  return (value, path) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path);
    const fields = value as Record<string, unknown>;
    const at = (name: string) => (path ? `${path}.${name}` : name);
    for (const name of Object.keys(fields)) {
      if (Object.hasOwn(optional, name)) optional[name]!(fields[name], at(name));
      else if (!Object.hasOwn(members, name)) fail(at(name));
    }
    for (const name of names) {
      if (!Object.hasOwn(fields, name)) fail(at(name));
      members[name]!(fields[name], at(name));
    }
  };
}

const strings = list(string);
const encrypted = nullable(record({ v: int, iv: string, ct: string }));

const document = record({
  formatVersion: (value, path) => {
    if (value !== 3) fail(path);
  },
  settings: record(
    {
      timezone: string,
      graceDaysPerWeek: int,
      theme: nullable(string),
      secondReminderMinutes: int,
      showStreaks: bool,
      language: string,
      calmMode: bool,
      tipsSeen: strings,
      todayOrder: nullable(strings),
      offerHabitNote: bool,
      suggestPictures: bool,
      units: string,
      discordWeeklySummary: bool,
    },
    { dayEndHour: int },
  ),
  habits: list(
    record(
      {
        id,
        name: string,
        kind: string,
        frequency: string,
        weeklyTarget: nullable(int),
        days: nullable(strings),
        timesPerDay: int,
        reminderTimes: strings,
        timerMinutes: nullable(int),
        picture: nullable(string),
        portionAmount: nullable(int),
        portionUnit: nullable(string),
        pictureOfferAnswered: bool,
        pillSlots: list(record({ name: string, note: string }, { time: nullable(string) })),
        routineId: nullable(id),
        routinePosition: nullable(int),
        reminderExclusions: strings,
        pausedFrom: nullable(string),
        pausedUntil: nullable(string),
        createdAt: string,
        nextReminderUtc: nullable(string),
      },
      {
        offerNote: bool,
        pillSlotText: encrypted,
        periodWeeks: nullable(int),
        periodAnchor: nullable(string),
        reminderDay: nullable(int),
        startedOn: nullable(string),
      },
    ),
  ),
  routines: list(
    record({
      id,
      name: string,
      reminderTime: nullable(string),
      reminderExclusions: strings,
      createdAt: string,
      nextReminderUtc: nullable(string),
    }),
  ),
  logs: list(
    record(
      {
        habitId: id,
        date: string,
        count: int,
        completed: bool,
        skipped: bool,
        guildId: nullable(string),
      },
      { slots: nullable(list(int)) },
    ),
  ),
  slips: list(record({ habitId: id, date: string, count: int, reasons: strings })),
  madeItDays: list(record({ habitId: id, date: string })),
  habitNotes: nullable(
    list(record({ habitId: id, date: string, text: nullable(string), encrypted })),
  ),
  dayMarks: list(record({ date: string, kind: string })),
  dayNotes: nullable(
    list(record({ date: string, text: nullable(string), mood: nullable(string), encrypted })),
  ),
  moods: nullable(
    list(
      record({
        id,
        label: nullable(string),
        emoji: nullable(string),
        archived: bool,
        encrypted,
        createdAt: string,
      }),
    ),
  ),
  journalKey: nullable(
    record({
      version: int,
      turningOff: bool,
      passphrase: nullable(record({ salt: string, iterations: int, iv: string, wrapped: string })),
      recovery: record({ salt: string, iv: string, wrapped: string }),
    }),
  ),
  helps: nullable(
    record(
      { encrypted: nullable(string) },
      {
        items: list(record({ id: string, text: string, addedAt: string }, { practiceId: string })),
      },
    ),
  ),
  account: record({
    email: nullable(string),
    discordId: nullable(string),
    createdAt: nullable(string),
    twoFactorEnabled: bool,
    healthDataConsentAt: nullable(string),
    consentPolicyVersion: nullable(string),
    consentPromptedOn: nullable(string),
    consentWithdrawnAt: nullable(string),
    dmFailureCount: int,
    dmRemindersPausedAt: nullable(string),
    dmPauseNoticeSentAt: nullable(string),
    discordReminders: nullable(bool),
    discordRemindersAskedAt: nullable(string),
    firesideEnabled: bool,
    firesideName: nullable(string),
    firesideNotify: bool,
    pushSubscriptions: nullable(
      list(record({ endpoint: string, label: nullable(string), enabled: bool, createdAt: string })),
    ),
    phones: nullable(list(record({ label: string, enabled: bool, createdAt: string }))),
    sessions: nullable(
      list(
        record({
          createdAt: string,
          expiresAt: string,
          lastSeenAt: nullable(string),
          platform: nullable(string),
          appVersion: nullable(string),
          widgetKeySet: bool,
        }),
      ),
    ),
    feedback: nullable(
      list(
        record({
          id: int,
          platform: string,
          appVersion: nullable(string),
          title: string,
          text: string,
          createdAt: string,
        }),
      ),
    ),
  }),
});

/** The file's `formatVersion` (or, in files before v3, `format_version`) when it is a whole number, else null. */
export function formatVersion(value: unknown): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const fields = value as Record<string, unknown>;
  const version = Object.hasOwn(fields, 'formatVersion')
    ? fields['formatVersion']
    : fields['format_version'];
  return Number.isInteger(version) ? (version as number) : null;
}

/**
 * Reads parsed JSON as a data document as strictly as the server (`DataDocumentReader`): `formatVersion` 3, every member
 * present with its type (null where allowed), ids as UUIDs, and no other member. What the values mean is checked by the
 * caller. Throws {@link DocumentError} at the first wrong path.
 */
export function readDocument(value: unknown): DataDocument {
  document(value, '');
  return value as DataDocument;
}
