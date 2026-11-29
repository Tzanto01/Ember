/** Typed shapes of the Ember API contract v1 (`docs/contracts/api-v1.md`). Dates are `yyyy-MM-dd`, times `HH:mm`. */

import type { ThemeId } from './theme';
import type { Language } from './i18n';

/** A local calendar day, `yyyy-MM-dd`. */
export type LocalDateString = string;

/** A local time of day, `HH:mm`. */
export type TimeOfDay = string;

/** A habit's reminder times: `reminderTimes`, or its single `reminderTime` from servers that don't send them. */
export function reminderTimesOf(habit: { reminderTime: TimeOfDay | null; reminderTimes?: TimeOfDay[] }): TimeOfDay[] {
  return habit.reminderTimes ?? (habit.reminderTime ? [habit.reminderTime] : []);
}

/** `GET /api/me`. */
export interface Me {
  id: string;
  /** Null for accounts created through Discord. */
  email: string | null;
  emailConfirmed: boolean;
  hasPassword: boolean;
  discord: { linked: boolean; id: string | null };
  /** IANA zone, for example `Europe/Berlin`. */
  timezone: string;
  timezoneSet: boolean;
  /** The user's local today. Use this, never the browser clock, for data. */
  localToday: LocalDateString;
  graceDaysPerWeek: number;
  /** v1.8: minutes after a reminder for one more nudge; 0 is off. */
  secondReminderMinutes: SecondReminderMinutes;
  /** The account's theme id; null when never chosen (the app shows the default). */
  theme: ThemeId | null;
  /**
   * Health-data consent. `withdrawnAt` (ISO UTC) is set while consent is withdrawn or declined, and `given` is then
   * false; `deletesAt` is when Ember deletes the health data, null when there is none to delete.
   */
  consent: {
    given: boolean;
    policyVersion: string | null;
    currentPolicyVersion: string;
    withdrawnAt: string | null;
    deletesAt: string | null;
  };
  dmReminders: { paused: boolean };
  /**
   * v1.7 private journal: `encrypted` once a journal key exists; `turningOff` while a switch-off is under way;
   * `plaintextLeft` / `encryptedLeft` entries and moods still to encrypt / decrypt.
   */
  journal: { encrypted: boolean; turningOff: boolean; plaintextLeft: number; encryptedLeft: number };
  /** v1.16: whether the app shows streaks; false for accounts created from v1.16 on. */
  showStreaks: boolean;
  /** v1.17: the account's language; missing from servers before v1.17. */
  language?: Language;
  /** v1.17: calm mode (no motion, softer colours, fewer decorations); missing from servers before v1.17. */
  calmMode?: boolean;
  /** v1.18: the tips this account has answered or dismissed; missing from servers before v1.18. */
  tipsSeen?: TipId[];
  /** The account's own Today order (`h:<habitId>`, `r:<routineId>` keys); null sorts by reminder time. */
  todayOrder: string[] | null;
  /** Whether Today offers a short note after a check-in; Ember never asks otherwise. */
  offerHabitNote: boolean;
  /** v1.30: offer pictures for matching habits; missing from older servers, which means true. */
  suggestPictures?: boolean;
  /** v1.30: how portions and totals are shown; missing from older servers, which means metric. */
  units?: UnitSystem;
  /** v1.32: the Sunday weekly summary DM on Discord; missing from older servers and in no-account mode, which means true. */
  discordWeeklySummary?: boolean;
}

/** v1.18 one-time tips, in priority order. */
export const tipIds = ['streaks', 'private-journal', 'routines', 'android', 'discord'] as const;
export type TipId = (typeof tipIds)[number];

/** `PATCH /api/me` body. */
export interface MePatch {
  timezone?: string;
  /** 0 to 3. */
  graceDaysPerWeek?: number;
  theme?: ThemeId;
  secondReminderMinutes?: SecondReminderMinutes;
  /** v1.16. */
  showStreaks?: boolean;
  /** v1.17. */
  language?: Language;
  /** v1.17. */
  calmMode?: boolean;
  offerHabitNote?: boolean;
  /** v1.30. */
  suggestPictures?: boolean;
  /** v1.30. */
  units?: UnitSystem;
  /** v1.32. */
  discordWeeklySummary?: boolean;
}

/** v1.30 display unit systems; canonical units are always stored. */
export type UnitSystem = 'metric' | 'imperial';

/** v1.30 habit pictures Today can show for a build habit. */
export const habitPictures = ['bottle', 'pills', 'kindling', 'shelf', 'trail'] as const;
export type HabitPicture = (typeof habitPictures)[number];

/** v1.30 canonical portion units: milliliters, minutes, pages, meters. */
export type PortionUnit = 'ml' | 'min' | 'pages' | 'm';

/** v1.31 one pill box slot; an empty name keeps the slot's default label, an empty note shows none. */
export interface PillSlot {
  name: string;
  note: string;
}

/** The `secondReminderMinutes` choices; 0 is off. */
export const secondReminderChoices = [0, 15, 30, 60, 120] as const;
export type SecondReminderMinutes = (typeof secondReminderChoices)[number];

/** The `graceDaysPerWeek` choices. */
export const graceOptions = [0, 1, 2, 3];

export type Frequency = 'daily' | 'weekly' | 'weekdays';

/** A weekday key, Monday first. */
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** Every weekday, Monday first (the order the API returns `days` in). */
export const weekdays: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/**
 * Core `DayState`. `notdone` is just an empty day, never "missed". `offday` is a day outside a `weekdays`
 * schedule (rest, never missed); `partial` is a multi-count day with `0 < count < timesPerDay`.
 */
export type DayState =
  | 'beforestart'
  | 'done'
  | 'notdone'
  | 'pending'
  | 'lowday'
  | 'paused'
  | 'offday'
  | 'partial';

export type ReminderChannel = 'discord' | 'webpush' | 'mobile';

export interface DayEntry {
  date: LocalDateString;
  state: DayState;
  completed: boolean | null;
  /** Check-ins that day, 0 to `timesPerDay`. */
  count: number;
  /**
   * v1.27: the day was skipped (web Not done `{completed:false}` at count 0, or a Discord skip keeping a partial
   * count); never on a done day; any check-in, count or clear resets it. Missing from older servers and caches, where it
   * means not skipped.
   */
  skipped: boolean;
}

export interface HabitStats {
  /** Null for weekly habits. */
  streak: number | null;
  graceUsed: number | null;
  bestStreak: number | null;
  last7: number;
  /** Null for daily habits. */
  week: { done: number; target: number } | null;
}

export interface Habit {
  /** v1.21: absent on older servers and caches, which means `build`. */
  kind?: 'build';
  id: number;
  name: string;
  frequency: Frequency;
  /** 1 to 6 for weekly habits, else null. */
  weeklyTarget: number | null;
  /** 1 to 6 distinct weekdays, Monday first, for `weekdays` habits; else null. */
  days: Weekday[] | null;
  /** 1 to 10 check-ins a day for `daily` and `weekdays`; always 1 for `weekly`. */
  timesPerDay: number;
  /** Length of its timer in whole minutes, 1 to 240, or null; always null for let-go habits. Missing from servers and caches before v1.28. */
  timerMinutes?: number | null;
  /** v1.30: the picture Today shows, or null (plain); always null for let-go habits. Missing from older servers and caches. */
  picture?: HabitPicture | null;
  /** v1.30: what one tap means in `portionUnit`; set together with `portionUnit`, else null. */
  portionAmount?: number | null;
  portionUnit?: PortionUnit | null;
  /** v1.30: the picture offer for this habit was answered either way; missing means not answered. */
  pictureOfferAnswered?: boolean;
  /** v1.31: the pill box slots' names and notes, entry i for slot i; empty unless the picture is pills. Missing means none. */
  pillSlots?: PillSlot[];
  /** The routine this habit belongs to, or null. */
  routineId: number | null;
  /** The first of `reminderTimes`, or null. */
  reminderTime: TimeOfDay | null;
  /** Sorted, unique, 0 to `timesPerDay`; absent from servers before multi-time reminders. */
  reminderTimes?: TimeOfDay[];
  pausedFrom: LocalDateString | null;
  pausedUntil: LocalDateString | null;
  pausedToday: boolean;
  createdAt: string;
  startDate: LocalDateString;
  today: DayEntry;
  stats: HabitStats;
  /** Absent until the push slice lands. Empty means no reminders. In the account mode, derived by the server (v1.14). */
  reminderChannels?: ReminderChannel[];
  /** v1.14: ids of the caller's {@link ReminderDestination}s this habit does not remind on; absent from older servers. */
  reminderExclusions?: string[];
  /** v1.14: true when a server destination (Discord or a browser) reminds for this habit; the phone then skips its second reminder. */
  serverReminders?: boolean;
}

/** v1.21 habit kinds: `build` (every habit before v1.21) or `letGo` (something to stop or do less). */
export type HabitKind = 'build' | 'letGo';

/** v1.21 slip reason ids, in the order the slip sheet offers them. */
export const slipReasons = ['stressed', 'bored', 'tired', 'lonely', 'sad', 'aroundOthers', 'other'] as const;
export type SlipReason = (typeof slipReasons)[number];

/** A let-go day: `beforestart` wins over `slipped`, which wins over `paused`, else `free`. */
export type LetGoDayState = 'free' | 'slipped' | 'paused' | 'beforestart';

/** `today` of a let-go habit. */
export interface LetGoToday {
  date: LocalDateString;
  state: LetGoDayState;
  /** Slips recorded that day. */
  slips: number;
  /** v1.24: true only on a `free` day that has a "made it" mark; marks change no stat. */
  madeIt: boolean;
}

/** `stats` of a let-go habit. Paused days are neither free nor slipped. */
export interface LetGoStats {
  /** Free days since the last slip (or the start), today included while it is free. */
  daysFree: number;
  longestStretch: number;
  freeDaysThisMonth: number;
  slipDaysLast30: number;
}

/** `GET /api/habits/{id}/slips` item: one day with at least one slip. */
export interface SlipDay {
  date: LocalDateString;
  count: number;
  reasons: SlipReason[];
}

/** `GET /api/habits/{id}/made-it` item (v1.24): one day marked "made it". */
export interface MadeItDay {
  date: LocalDateString;
}

/** A v1.21 let-go habit: no check-ins, no streak, no schedule; `frequency` is always `daily` and `timesPerDay` 1. */
export interface LetGoHabit extends Omit<Habit, 'kind' | 'today' | 'stats'> {
  kind: 'letGo';
  today: LetGoToday;
  stats: LetGoStats;
}

/** What the API returns for a habit: a build {@link Habit} or a {@link LetGoHabit}. */
export type AnyHabit = Habit | LetGoHabit;

/** True for a let-go habit; anything else (including a missing `kind`) is a build habit. */
export function isLetGo(habit: AnyHabit): habit is LetGoHabit {
  return habit.kind === 'letGo';
}

/** The build habits of `habits`, the only ones that count check-ins. */
export function buildHabits(habits: readonly AnyHabit[]): Habit[] {
  return habits.filter((habit): habit is Habit => !isLetGo(habit));
}

/** `POST /api/habits` body. */
export interface NewHabit {
  /** v1.21, default `build`. */
  kind?: HabitKind;
  /** 1 to 100 characters after trimming. */
  name: string;
  reminderTime?: TimeOfDay | null;
  /** Wins over `reminderTime` when present. */
  reminderTimes?: TimeOfDay[];
  reminderChannels?: ReminderChannel[];
  /** v1.14: destination ids this habit does not remind on. */
  reminderExclusions?: string[];
  frequency: Frequency;
  weeklyTarget?: number | null;
  days?: Weekday[] | null;
  timesPerDay?: number;
  /** v1.28: 1 to 240, build habits only. */
  timerMinutes?: number | null;
  /** v1.30: build habits only; without a portion the picture's default portion. */
  picture?: HabitPicture | null;
  /** v1.30: together with `portionUnit`. */
  portionAmount?: number | null;
  portionUnit?: PortionUnit | null;
  pictureOfferAnswered?: boolean;
  /** v1.31: pills only; names and notes are trimmed and trailing empty slots dropped. */
  pillSlots?: PillSlot[];
}

/** `PATCH /api/habits/{id}` body. */
export interface HabitPatch {
  name?: string;
  reminderTime?: TimeOfDay | null;
  /** Wins over `reminderTime` when present; empty clears the reminder. */
  reminderTimes?: TimeOfDay[];
  clearReminder?: boolean;
  frequency?: Frequency;
  weeklyTarget?: number | null;
  days?: Weekday[] | null;
  timesPerDay?: number;
  /** v1.28: 1 to 240; absent or null leaves it unchanged. */
  timerMinutes?: number | null;
  /** v1.28: removes the timer; not together with `timerMinutes`. */
  clearTimer?: boolean;
  /**
   * v1.30: sets the picture; null leaves it unchanged. Without a portion the same picture keeps its portion and
   * another one gets its default portion.
   */
  picture?: HabitPicture | null;
  /** v1.30: together with `portionUnit`; without `picture` changes the current picture's portion. */
  portionAmount?: number | null;
  portionUnit?: PortionUnit | null;
  /** v1.30: removes the picture and its portion; not together with `picture` or a portion. */
  clearPicture?: boolean;
  /** v1.30: true records the answer; false changes nothing. */
  pictureOfferAnswered?: boolean;
  /** v1.31: replaces the pill slots (pills only); `[]` clears, absent leaves them. A picture other than pills clears them. */
  pillSlots?: PillSlot[];
  reminderChannels?: ReminderChannel[];
  /** v1.14: replaces the whole set; absent leaves it unchanged. */
  reminderExclusions?: string[];
}

/** `GET /api/habit-templates` item. `name` includes its emoji. */
export interface HabitTemplate {
  key: string;
  name: string;
  description: string;
  suggestedReminderTime: TimeOfDay;
  frequency: Frequency;
  weeklyTarget: number | null;
  /** Set only on the app's own let-go templates; the server's templates are habits to build up. */
  kind?: HabitKind;
}

/** `GET /api/account/merge`. `kept` are the signed-in account's settings, which win. */
export interface MergePreview {
  habits: number;
  logs: number;
  dayMarks: number;
  habitNames: string[];
  kept: { timezone: string; graceDaysPerWeek: number };
  /** v1.22: Fireside friends that won't come along. */
  firesideDropped?: number;
}

/** `GET /api/stats/weekly`, the 7 days ending yesterday. */
export interface WeeklyStats {
  totalDone: number;
  totalPossible: number;
  headline: string;
  footer: string;
  habits: {
    habitId: number;
    name: string;
    done: number;
    possible: number;
    streak: number | null;
  }[];
}

export interface Credentials {
  email: string;
  password: string;
  /** v1.7: the authenticator code, after a `RequiresTwoFactor` answer. */
  twoFactorCode?: string;
  /** v1.7: one of the recovery codes instead of `twoFactorCode`. */
  twoFactorRecoveryCode?: string;
  /** v1.17, sign-up only: the language the new account starts with. */
  language?: Language;
}

/**
 * `POST /api/auth/confirm-email-code` body: the emailed 6-digit code with the account's email or user id, the sign-up
 * key of this device when it has one, and the password when the server asked for it (`password_required`).
 */
export type EmailCode = ({ email: string; userId?: never } | { userId: string; email?: never }) & {
  code: string;
  signupKey?: string;
  password?: string;
};

/** `Routine` (v1.6). `habitIds` is ordered and sets membership. */
export interface Routine {
  id: number;
  name: string;
  reminderTime: TimeOfDay | null;
  reminderChannels: ReminderChannel[];
  habitIds: number[];
  /** v1.14: see {@link Habit.reminderExclusions}. */
  reminderExclusions?: string[];
  /** v1.14: see {@link Habit.serverReminders}. */
  serverReminders?: boolean;
}

/** `POST /api/routines` body. */
export interface NewRoutine {
  /** 1 to 50 characters after trimming. */
  name: string;
  reminderTime?: TimeOfDay | null;
  reminderChannels?: ReminderChannel[];
  /** v1.14: destination ids this routine does not remind on; on PATCH replaces the whole set, absent leaves it unchanged. */
  reminderExclusions?: string[];
  habitIds?: number[];
}

/** `PATCH /api/routines/{id}` body. */
export interface RoutinePatch {
  name?: string;
  reminderTime?: TimeOfDay | null;
  clearReminder?: boolean;
  reminderChannels?: ReminderChannel[];
  /** v1.14: destination ids this routine does not remind on; on PATCH replaces the whole set, absent leaves it unchanged. */
  reminderExclusions?: string[];
  habitIds?: number[];
}

/** The five built-in moods, lowest first. */
export type BuiltinMood = 'low' | 'meh' | 'okay' | 'good' | 'great';

export const builtinMoods: readonly BuiltinMood[] = ['low', 'meh', 'okay', 'good', 'great'];

/** A built-in mood key or `custom:<id>` for one of the user's own moods. */
export type MoodKey = BuiltinMood | `custom:${number}`;

/** v1.7 ciphertext (all base64): AES-GCM `ct` with its 12-byte `iv`. */
export interface EncryptedBlob {
  v: 1;
  iv: string;
  ct: string;
}

/** The journal for one local day, as plaintext. `text` 1 to 2000 characters after trimming, line breaks kept. */
export interface DayNote {
  date: LocalDateString;
  text: string | null;
  mood: MoodKey | null;
}

/** A day note as the API returns it: plaintext, or (private journal) only the ciphertext. */
export type StoredDayNote = DayNote | { date: LocalDateString; encrypted: EncryptedBlob };

/** `PUT /api/day-notes/{date}` body: plaintext, or `{ encrypted }` while a journal key exists. */
export type DayNoteBody = { text?: string | null; mood?: MoodKey | null } | { encrypted: EncryptedBlob };

/** A short note on one habit's day, as plaintext. `text` 1 to 280 characters after trimming. */
export interface HabitNote {
  habitId: number;
  date: LocalDateString;
  text: string;
}

/** A habit note as the API returns it: plaintext, or (private journal) only the ciphertext. */
export type StoredHabitNote = HabitNote | { habitId: number; date: LocalDateString; encrypted: EncryptedBlob };

/** `PUT /api/habits/{id}/notes/{date}` body: plaintext, or `{ encrypted }` while a journal key exists. */
export type HabitNoteBody = { text: string } | { encrypted: EncryptedBlob };

/** One of the user's own moods, as plaintext. Archived moods leave the picker but past days keep them. */
export interface OwnMood {
  id: number;
  /** 1 to 24 characters after trimming. */
  label: string;
  /** One emoji grapheme, or null. */
  emoji: string | null;
  archived: boolean;
}

/** An own mood as the API returns it: plaintext, or (private journal) only the ciphertext. */
export type StoredMood = OwnMood | { id: number; encrypted: EncryptedBlob; archived: boolean };

/** `POST /api/moods` body. */
export type NewMoodBody = { label: string; emoji?: string | null } | { encrypted: EncryptedBlob };

/** `PATCH /api/moods/{id}` body. */
export type MoodPatchBody =
  | { label?: string; emoji?: string | null; archived?: boolean }
  | { encrypted?: EncryptedBlob; archived?: boolean };

/** `GET /api/stats/days` item: one local day across all habits. */
export interface DayStat {
  date: LocalDateString;
  scheduled: number;
  done: number;
  partial: number;
  /** Any check-in that day (offdays included). */
  showedUp: boolean;
}

/** `GET /api/me/journal-key` (binary fields base64). */
export interface JournalKey {
  version: number;
  /** True after `POST /api/me/journal-key/turn-off`: plaintext writes are accepted again until the key is deleted. */
  turningOff?: boolean;
  passphrase: { salt: string; iterations: number; iv: string; wrapped: string };
  recovery: { salt: string; iv: string; wrapped: string };
}

/** `PUT /api/me/journal-key` body. `ifVersion` when replacing; `password` when the account has one. */
export interface JournalKeyPut {
  passphrase: JournalKey['passphrase'];
  recovery: JournalKey['recovery'];
  password?: string;
  ifVersion?: number;
}

/** `GET /api/me/2fa`. */
export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

/** `POST /api/me/2fa/setup`. */
export interface TwoFactorSetup {
  sharedKey: string;
  /** `otpauth://` URI, issuer `Ember`. */
  authenticatorUri: string;
}

export interface ResetPasswordRequest {
  email: string;
  resetCode: string;
  newPassword: string;
}

/** `POST /api/me/delete`. `password` when the account has one, else `confirm: "DELETE"`. */
export interface DeleteAccountRequest {
  password?: string;
  confirm: 'DELETE';
}

/** `POST /api/me/push-subscriptions` body (same shape as `PushSubscription.toJSON()`). */
export interface PushSubscriptionRequest {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Whether reminders to this browser name the habit or routine; omitted keeps the stored value. */
  showNames?: boolean;
}

/**
 * v1.14 `GET /api/me/reminder-destinations` item: where the account's reminders can go. `id` is `discord`,
 * `browser-<n>` or `phone-<n>`; `current` marks the browser or phone registered by this sign-in session.
 */
export interface ReminderDestination {
  id: string;
  kind: 'discord' | 'browser' | 'phone';
  label: string;
  enabled: boolean;
  current: boolean;
}

/** `POST /api/feedback` body (v1.15): `version` only when the app knows it. */
export interface FeedbackRequest {
  /** v1.15: required, trimmed, 1-100 characters, one line. */
  title: string;
  /** The description, 1-2000 characters. */
  text: string;
  platform: 'web' | 'android';
  version?: string;
  /** v1.15, signed in only: up to 5 pictures, 10 MiB decoded in total, each a plain base64 string (no `data:` prefix). */
  images?: string[];
  /** v1.15, signed in only: true sends the report without the account. */
  anonymous?: boolean;
}

export type ExportFormat = 'json' | 'csv';

/** Problem type codes from the contract. Identity endpoints may send other `type` values. */
export type ProblemType =
  | 'validation'
  | 'unauthenticated'
  | 'forbidden'
  | 'consent_required'
  | 'fireside_consent_required'
  | 'antiforgery'
  | 'not_found'
  | 'habit_limit'
  | 'conflict'
  | 'before_habit_start'
  | 'in_future'
  | 'rate_limited'
  | 'internal';

/** RFC 7807 problem details as sent by the API. */
export interface ProblemDetails {
  // eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents -- names the known problem types while accepting any the API sends
  type?: ProblemType | string;
  title?: string;
  status?: number;
  detail?: string;
  /** Field name (or Identity error code) to messages. */
  errors?: Record<string, string[]>;
}
