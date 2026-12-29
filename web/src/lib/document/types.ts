import type { HelpItem } from '../helps/types';

/**
 * The data document, format version 3 (contract "Data document v3 v1.35"): the account export, the device backup and
 * the body of `POST /api/me/import`. Mirrors `Ember.Core.Document.DataDocument`; the server goldens
 * `tests/Ember.Tests/Golden/document-v3*.json` pin every member. Dates are `yyyy-MM-dd`, instants ISO 8601 UTC, times
 * of day `HH:mm` and ids lowercase dashed UUIDs.
 */
export interface DataDocument {
  formatVersion: 3;
  settings: SettingsRecord;
  habits: HabitRecord[];
  routines: RoutineRecord[];
  logs: LogRecord[];
  slips: SlipRecord[];
  madeItDays: MadeItDayRecord[];
  habitNotes: HabitNoteRecord[] | null;
  dayMarks: DayMarkRecord[];
  dayNotes: DayNoteRecord[] | null;
  moods: MoodRecord[] | null;
  journalKey: JournalKeyRecord | null;
  helps: HelpsRecord | null;
  /** A report of the account's state; applying a document never reads it. */
  account: AccountRecord;
}

export interface SettingsRecord {
  timezone: string;
  /** Written only when it isn't 0 (midnight), from v1.51 on. */
  dayEndHour?: number;
  graceDaysPerWeek: number;
  theme: string | null;
  secondReminderMinutes: number;
  showStreaks: boolean;
  language: string;
  calmMode: boolean;
  tipsSeen: string[];
  /** `h:<habit id>` and `r:<routine id>`; null sorts by reminder time. */
  todayOrder: string[] | null;
  offerHabitNote: boolean;
  suggestPictures: boolean;
  units: string;
  discordWeeklySummary: boolean;
}

/** One pill box slot; `time` (HH:mm) is left out when the slot has none. */
export interface PillSlotRecord {
  name: string;
  note: string;
  time?: string | null;
}

export interface HabitRecord {
  id: string;
  name: string;
  kind: string;
  frequency: string;
  weeklyTarget: number | null;
  days: string[] | null;
  timesPerDay: number;
  reminderTimes: string[];
  timerMinutes: number | null;
  picture: string | null;
  portionAmount: number | null;
  portionUnit: string | null;
  pictureOfferAnswered: boolean;
  pillSlots: PillSlotRecord[];
  routineId: string | null;
  routinePosition: number | null;
  /** Reminder destination ids the habit doesn't remind on; a device writes `phone` when its own reminders are off. */
  reminderExclusions: string[];
  pausedFrom: string | null;
  pausedUntil: string | null;
  createdAt: string;
  nextReminderUtc: string | null;
  /** v1.41, always written last; optional when read, missing means true. */
  offerNote?: boolean;
  /** v1.43, always written last; optional when read. The pills slot names and notes sealed as one blob. */
  pillSlotText?: EncryptedRecord | null;
  /** v1.44, after `pillSlotText`, written only when set: 2 to 4 for a weekly habit due every that many weeks (read: 1 to 4). */
  periodWeeks?: number | null;
  /** v1.44, written only with `periodWeeks`: the Monday (`yyyy-MM-dd`) its periods are counted from. */
  periodAnchor?: string | null;
  /** v1.44, written only when set: the reminder weekday 1 to 7 of a weekly habit, the day of the month 1 to 31 of a monthly one. */
  reminderDay?: number | null;
  /** v1.45, last, written only when set: the day (`yyyy-MM-dd`) a habit counts from when it isn't its creation day. */
  startedOn?: string | null;
}

export interface RoutineRecord {
  id: string;
  name: string;
  reminderTime: string | null;
  reminderExclusions: string[];
  createdAt: string;
  nextReminderUtc: string | null;
}

export interface LogRecord {
  habitId: string;
  date: string;
  count: number;
  completed: boolean;
  skipped: boolean;
  guildId: string | null;
  /** v1.42: the slots the check-ins ticked, as many as `count`; missing in files from before, which reads as the first `count` slots. */
  slots?: number[];
}

export interface SlipRecord {
  habitId: string;
  date: string;
  count: number;
  reasons: string[];
}

export interface MadeItDayRecord {
  habitId: string;
  date: string;
}

/** A client-side AES-GCM ciphertext: format version `v`, base64 `iv` and `ct`. */
export interface EncryptedRecord {
  v: number;
  iv: string;
  ct: string;
}

export interface HabitNoteRecord {
  habitId: string;
  date: string;
  text: string | null;
  encrypted: EncryptedRecord | null;
}

export interface DayMarkRecord {
  date: string;
  kind: string;
}

export interface DayNoteRecord {
  date: string;
  text: string | null;
  /** A built-in mood or `custom:<mood id>`. */
  mood: string | null;
  encrypted: EncryptedRecord | null;
}

export interface MoodRecord {
  id: string;
  label: string | null;
  emoji: string | null;
  archived: boolean;
  encrypted: EncryptedRecord | null;
  createdAt: string;
}

export interface JournalKeyRecord {
  version: number;
  turningOff: boolean;
  passphrase: { salt: string; iterations: number; iv: string; wrapped: string } | null;
  recovery: { salt: string; iv: string; wrapped: string };
}

/** The "What helps me" list: sealed in `encrypted`, or plaintext in `items` (written only when set) with `encrypted` null. */
export interface HelpsRecord {
  encrypted: string | null;
  items?: HelpItem[];
}

export interface AccountRecord {
  email: string | null;
  discordId: string | null;
  createdAt: string | null;
  twoFactorEnabled: boolean;
  healthDataConsentAt: string | null;
  consentPolicyVersion: string | null;
  consentPromptedOn: string | null;
  consentWithdrawnAt: string | null;
  dmFailureCount: number;
  dmRemindersPausedAt: string | null;
  dmPauseNoticeSentAt: string | null;
  discordReminders: boolean | null;
  discordRemindersAskedAt: string | null;
  firesideEnabled: boolean;
  firesideName: string | null;
  firesideNotify: boolean;
  pushSubscriptions:
    { endpoint: string; label: string | null; enabled: boolean; createdAt: string }[] | null;
  phones: { label: string; enabled: boolean; createdAt: string }[] | null;
  sessions:
    | {
        createdAt: string;
        expiresAt: string;
        lastSeenAt: string | null;
        platform: string | null;
        appVersion: string | null;
        widgetKeySet: boolean;
      }[]
    | null;
  feedback:
    | {
        id: number;
        platform: string;
        appVersion: string | null;
        title: string;
        text: string;
        createdAt: string;
      }[]
    | null;
}

/** The sections of a document a private journal holds encrypted: the records, and the habits whose pill slot text is sealed. */
export interface JournalRecords {
  moods: MoodRecord[];
  dayNotes: DayNoteRecord[];
  habitNotes: HabitNoteRecord[];
  habits: HabitRecord[];
}

/** A file that isn't a readable data document; `path` is the first wrong document path (`''` for the whole file). */
export class DocumentError extends Error {
  constructor(readonly path: string) {
    super(path ? `Not a data document at ${path}.` : 'Not a data document.');
  }
}
