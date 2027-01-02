/**
 * Typed shapes of the Ember API contract v1. Wire shapes come from `api-schema.gen.ts`, generated from
 * `docs/contracts/openapi.json` by `bun run api:types`; behavior is in `docs/contracts/api-v1.md`. The shapes declared
 * here by hand are client-only, or bodies the document can't describe. Dates are `yyyy-MM-dd`, times `HH:mm`.
 */

import type { components } from './api-schema.gen';
import type { ThemeId } from './theme';
import type { Language } from './i18n';

type Schemas = components['schemas'];

/**
 * `T` with the fields in `Fields` replaced: the API records type these fields as plain strings or numbers, and the
 * contract limits them to the values given here (or, in a request, the field the server requires).
 */
type Narrowed<T, Fields extends { [K in keyof T]?: unknown }> = Omit<T, keyof Fields> & Fields;

/** A local calendar day, `yyyy-MM-dd`. */
export type LocalDateString = string;

/** A local time of day, `HH:mm`. */
export type TimeOfDay = string;

/** A habit's reminder times: `reminderTimes`, or its single `reminderTime` from servers that don't send them. */
export function reminderTimesOf(habit: {
  reminderTime: TimeOfDay | null;
  reminderTimes?: TimeOfDay[];
}): TimeOfDay[] {
  return habit.reminderTimes ?? (habit.reminderTime ? [habit.reminderTime] : []);
}

/**
 * `GET /api/me`. `email` is null for Discord accounts; `localToday` is the user's local today (use it, never the
 * browser clock, for data); `theme` is null when never chosen; `todayOrder` holds `h:<habitId>` and `r:<routineId>`
 * keys, null sorts by reminder time; `secondReminderMinutes` 0 is off; `dayEndHour` is the local hour the user's day ends,
 * 0 for midnight (missing from servers and caches before v1.51). `consent.withdrawnAt` (ISO UTC) is set while
 * consent is withdrawn or declined, and `given` is then false; `consent.deletesAt` is when Ember deletes the health
 * data, null when there is none to delete. `journal.encrypted` once a journal key exists, `turningOff` while a
 * switch-off is under way, `plaintextLeft` / `encryptedLeft` the entries and moods still to encrypt / decrypt.
 */
export type Me = Narrowed<
  Schemas['MeDto'],
  {
    theme: ThemeId | null;
    secondReminderMinutes: SecondReminderMinutes;
    language: Language;
    tipsSeen: TipId[];
    units: UnitSystem;
  }
>;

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
  /** v1.51, 0 to {@link maxDayEndHour}; 0 is midnight. */
  dayEndHour?: number;
}

/** v1.30 display unit systems; canonical units are always stored. */
export type UnitSystem = 'metric' | 'imperial';

/** v1.30 habit pictures Today can show for a build habit. */
export const habitPictures = [
  'bottle',
  'pills',
  'kindling',
  'shelf',
  'trail',
] as const satisfies readonly NonNullable<Schemas['HabitPicture']>[];
export type HabitPicture = (typeof habitPictures)[number];

/** v1.30 canonical portion units: milliliters, minutes, pages, meters. */
export type PortionUnit = NonNullable<Schemas['PortionUnit']>;

/**
 * v1.31 one pill box slot; an empty name keeps the slot's default label, an empty note shows none. v1.39 `time` is the
 * slot's reminder time as HH:mm, null for none; the server always sends it, local data leaves it out when null.
 */
export type PillSlot = Omit<Schemas['PillSlotDto'], 'time'> & { time?: string | null };

/** A pill slot's name and note as plain text, for sealing and `pillSlotsWas`. */
export type PillSlotWas = Schemas['PillSlotWasDto'];

/** The `secondReminderMinutes` choices; 0 is off. */
export const secondReminderChoices = [0, 15, 30, 60, 120] as const;
export type SecondReminderMinutes = (typeof secondReminderChoices)[number];

/** The latest `dayEndHour`: noon. */
export const maxDayEndHour = 12;

/** True for a value `dayEndHour` may hold: a whole hour from 0 to {@link maxDayEndHour}. */
export function isDayEndHour(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= maxDayEndHour;
}

/** The `graceDaysPerWeek` choices. */
export const graceOptions = [0, 1, 2, 3];

export type Frequency = Schemas['FrequencyType'];

/** A weekday key, Monday first. */
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** Every weekday, Monday first (the order the API returns `days` in). */
export const weekdays: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/**
 * Core `DayState`. `notdone` is just an empty day, never "missed". `offday` is a day outside a `weekdays`
 * schedule (rest, never missed); `partial` is a multi-count day with `0 < count < timesPerDay`.
 */
export type DayState = Schemas['DayState'];

export type ReminderChannel = 'discord' | 'webpush' | 'mobile';

/**
 * One day of a build habit. `count` is the check-ins that day, 0 to `timesPerDay`. `skipped` (v1.27): the day was
 * skipped (web Not done `{completed:false}` at count 0, or a Discord skip keeping a partial count); never on a done
 * day; any check-in, count or clear resets it. `slots` (v1.42) are the slots those check-ins ticked, 0-based and as many as
 * `count`; missing from older servers and caches, which `slotsOf` reads as the first `count` slots.
 */
export type DayEntry = Narrowed<Schemas['DayDto'], { slots?: number[] }>;

/**
 * `stats` of a build habit. `streak`, `graceUsed` and `bestStreak` are null for weekly and monthly habits; `week` is set
 * for weekly habits due every week only; `period` (v1.44) for every weekly and monthly habit, null for the others.
 */
export type HabitStats = Schemas['StatsDto'];

/** `stats.period` (v1.44): the period holding the user's local today, its completed check-ins and its target. */
export type PeriodStats = Schemas['PeriodDto'];

/**
 * The fields of every habit. `weeklyTarget` is 1 to 6 for weekly habits, else null; `days` 1 to 6 distinct weekdays,
 * Monday first, for `weekdays` habits, else null; `timesPerDay` 1 to 10 for `daily` and `weekdays`, always 1 for
 * `weekly`; `timerMinutes` 1 to 240 or null; `picture` the picture Today shows or null, with `portionAmount` and
 * `portionUnit` set together or both null; `reminderTime` the first of `reminderTimes` (sorted, unique, 0 to
 * `timesPerDay`); `reminderChannels` empty means no reminders, derived by the server in the account mode (v1.14);
 * `reminderExclusions` the ids of the caller's {@link ReminderDestination}s this habit does not remind on;
 * `serverReminders` true when a server destination (Discord or a browser) reminds for this habit, so the phone skips
 * its second reminder; `pillSlots` (v1.31) the pill box slots' names and notes and (v1.39) their own times, which give
 * `reminderTimes`, entry i for slot i, empty unless the picture is pills; `offerNote` (v1.41) whether a check-in that
 * finishes the day offers a note while the account's `offerHabitNote` is on, missing on habits saved before it and then
 * read as true (see {@link offersNote}); `pillSlotText` (v1.43) the pill slots' names and notes sealed by Private mode,
 * which are then empty in `pillSlots`, missing or null when they are plaintext. v1.44: `frequency` `monthly` is once per
 * calendar month; `periodWeeks` is 1 to 4 for weekly habits (1 every week, 2 to 4 once every that many weeks, then
 * `weeklyTarget` null), null for others; `reminderDay` is the day reminders are for, weekly 1 (Monday) to 7, monthly 1 to
 * 31 (a shorter month uses its last day), or null (see `isReminderDay` in `periods.ts`). v1.45: `startDate` is the
 * first day that can be logged, the day the user chose or else its creation day.
 */
type HabitFields = Narrowed<
  Omit<Schemas['HabitDto'], 'kind' | 'today' | 'stats' | 'yesterday'>,
  {
    days: Weekday[] | null;
    reminderChannels: ReminderChannel[];
    offerNote?: boolean;
    pillSlotText?: EncryptedBlob | null;
  }
>;

/** The earliest day a habit can start on (Core `Limits.EarliestDate`). */
export const earliestStartDate: LocalDateString = '2020-01-01';

/** The habit's own note offer switch (v1.41): on unless it was turned off, so a habit saved before it reads as on. */
export function offersNote(habit: Pick<HabitFields, 'offerNote'>): boolean {
  return habit.offerNote !== false;
}

/** A build habit. The API types `today` and `stats` as either kind's form; this is what it sends for a build habit. */
export interface Habit extends HabitFields {
  kind: 'build';
  today: DayEntry;
  /** v1.50: the day before `today`, still open; missing from older servers and caches. */
  yesterday?: DayEntry | null;
  stats: HabitStats;
}

/** v1.21 habit kinds: `build` (every habit before v1.21) or `letGo` (something to stop or do less). */
export type HabitKind = Schemas['HabitKind'];

/** v1.21 slip reason ids, in the order the slip sheet offers them. */
export const slipReasons = [
  'stressed',
  'bored',
  'tired',
  'lonely',
  'sad',
  'aroundOthers',
  'other',
] as const;
export type SlipReason = (typeof slipReasons)[number];

/** A let-go day: `beforestart` wins over `slipped`, which wins over `paused`, else `free`. */
export type LetGoDayState = Schemas['LetGoDayState'];

/**
 * `today` of a let-go habit. `slips` are the slips recorded that day; `madeIt` (v1.24) is true only on a `free` day
 * that has a "made it" mark, and marks change no stat.
 */
export type LetGoToday = Schemas['LetGoDayDto'];

/**
 * `stats` of a let-go habit. Paused days are neither free nor slipped. `daysFree` counts the free days since the last
 * slip (or the start), today included while it is free.
 */
export type LetGoStats = Schemas['LetGoStatsDto'];

/** `GET /api/habits/{id}/slips` item: one day with at least one slip. */
export type SlipDay = Narrowed<Schemas['SlipDto'], { reasons: SlipReason[] }>;

/** `GET /api/habits/{id}/made-it` item (v1.24): one day marked "made it". */
export type MadeItDay = Schemas['MadeItDto'];

/**
 * A v1.21 let-go habit: no check-ins, no streak, no schedule; `frequency` is always `daily` and `timesPerDay` 1. The
 * API types `today` and `stats` as either kind's form; this is what it sends for a let-go habit.
 */
export interface LetGoHabit extends HabitFields {
  kind: 'letGo';
  today: LetGoToday;
  yesterday?: null;
  stats: LetGoStats;
}

/** What the API returns for a habit: a build {@link Habit} or a {@link LetGoHabit}. */
export type AnyHabit = Habit | LetGoHabit;

/** True for a let-go habit; anything else is a build habit. */
export function isLetGo(habit: AnyHabit): habit is LetGoHabit {
  return habit.kind === 'letGo';
}

/** The build habits of `habits`, the only ones that count check-ins. */
export function buildHabits(habits: readonly AnyHabit[]): Habit[] {
  return habits.filter((habit): habit is Habit => !isLetGo(habit));
}

/**
 * The reminder channels of a new or changed habit or routine without an account. Only the device backend reads them;
 * the server derives channels from the reminder destinations.
 */
interface DeviceReminderChannels {
  reminderChannels?: ReminderChannel[];
}

/**
 * `POST /api/habits` body. `kind` (v1.21) defaults to `build`; `name` is 1 to 100 characters after trimming;
 * `reminderTimes` wins over `reminderTime`; `reminderExclusions` (v1.14) are destination ids this habit does not remind
 * on; `timerMinutes` (v1.28) 1 to 240, build habits only; `picture` (v1.30) build habits only, without a portion the
 * picture's default portion, and `portionAmount` together with `portionUnit`; `pillSlots` (v1.31) pills only, names
 * and notes trimmed and trailing empty slots dropped; `offerNote` (v1.41) defaults to true. `periodWeeks` (v1.44) weekly
 * only, 1 to 4 (2 to 4 without `weeklyTarget`); `reminderDay` (v1.44) weekly 1 to 7 or monthly 1 to 31. `startDate`
 * (v1.45) the day to count the habit from, {@link earliestStartDate} to today; missing means today.
 */
export type NewHabit = Narrowed<
  Schemas['CreateHabitRequest'],
  {
    kind?: HabitKind;
    name: string;
    frequency: Frequency;
    days?: Weekday[] | null;
    picture?: HabitPicture | null;
    portionUnit?: PortionUnit | null;
    pillSlots?: PillSlot[];
    offerNote?: boolean;
  }
> &
  DeviceReminderChannels;

/**
 * `PATCH /api/habits/{id}` body; an absent field is unchanged. `reminderTimes` wins over `reminderTime`, empty clears the
 * reminder. `timerMinutes` (v1.28) 1 to 240, null leaves it unchanged, and `clearTimer` removes it (not together).
 * `picture` (v1.30) sets the picture, null leaves it unchanged; without a portion the same picture keeps its portion and
 * another one gets its default portion. `portionAmount` goes with `portionUnit`, and without `picture` changes the current
 * picture's portion. `clearPicture` removes the picture and its portion (not together with `picture` or a portion).
 * `pictureOfferAnswered` true records the answer, false changes nothing. `pillSlots` (v1.31) replaces the pill slots
 * (pills only), `[]` clears them, and a picture other than pills clears them too. `reminderExclusions` (v1.14) replaces
 * the whole set. `offerNote` (v1.41) sets the habit's note offer switch. `periodWeeks` (v1.44) missing keeps it while
 * the habit stays weekly; `reminderDay` missing keeps it while the frequency stays, `clearReminderDay` or `clearReminder`
 * removes it (not together with `reminderDay`). `startDate` (v1.45) the day to count the habit from,
 * {@link earliestStartDate} to today and not after the habit's first entry; one equal to the habit's `startDate` changes nothing.
 */
export type HabitPatch = Narrowed<
  Omit<Schemas['UpdateHabitRequest'], 'kind'>,
  {
    name?: string;
    frequency?: Frequency;
    days?: Weekday[] | null;
    picture?: HabitPicture | null;
    portionUnit?: PortionUnit | null;
    pillSlots?: PillSlot[];
    offerNote?: boolean;
  }
> &
  DeviceReminderChannels;

/** `GET /api/habit-templates` item, a habit to build up. `name` includes its emoji. */
export type HabitTemplate = Schemas['TemplateDto'];

/**
 * `GET /api/account/merge`. `kept` are the signed-in account's settings, which win; `firesideDropped` (v1.22) the
 * Fireside friends that won't come along.
 */
export type MergePreview = Schemas['MergePreviewDto'];

/** `GET /api/stats/weekly`, the 7 days ending yesterday. */
export type WeeklyStats = Schemas['WeeklyDto'];

/** Sign-in and sign-up body. `twoFactorCode` (v1.7) after a `RequiresTwoFactor` answer, or one `twoFactorRecoveryCode`. */
export type Credentials = Schemas['LoginRequest'] & {
  /** v1.17, sign-up only: the language the new account starts with. */
  language?: Language;
};

/**
 * `POST /api/auth/confirm-email-code` body: the emailed 6-digit code with the account's email or user id, the sign-up
 * key of this device when it has one, and the password when the server asked for it (`password_required`).
 */
export type EmailCode = Narrowed<
  Omit<Schemas['ConfirmEmailCodeRequest'], 'email' | 'userId'>,
  { code: string }
> &
  ({ email: string; userId?: never } | { userId: string; email?: never });

/**
 * `Routine` (v1.6). `habitIds` is ordered and sets membership; `reminderExclusions` and `serverReminders` (v1.14)
 * mean what they mean on a {@link Habit}.
 */
export type Routine = Narrowed<Schemas['RoutineDto'], { reminderChannels: ReminderChannel[] }>;

/**
 * `POST /api/routines` body. `name` is 1 to 50 characters after trimming; `reminderExclusions` (v1.14) are destination
 * ids this routine does not remind on.
 */
export type NewRoutine = Narrowed<Schemas['CreateRoutineRequest'], { name: string }> &
  DeviceReminderChannels;

/** `PATCH /api/routines/{id}` body; an absent field is unchanged and `reminderExclusions` replaces the whole set. */
export type RoutinePatch = Schemas['UpdateRoutineRequest'] & DeviceReminderChannels;

/** The five built-in moods, lowest first. */
export type BuiltinMood = 'low' | 'meh' | 'okay' | 'good' | 'great';

export const builtinMoods: readonly BuiltinMood[] = ['low', 'meh', 'okay', 'good', 'great'];

/** A built-in mood key or `custom:<id>` for one of the user's own moods. */
export type MoodKey = BuiltinMood | `custom:${string}`;

/** v1.7 ciphertext (all base64): AES-GCM `ct` with its 12-byte `iv`. */
export type EncryptedBlob = Narrowed<Schemas['EncryptedBlobDto'], { v: 1 }>;

/** The journal for one local day, as plaintext. `text` 1 to 2000 characters after trimming, line breaks kept. */
export type DayNote = Narrowed<Schemas['DayNoteDto'], { mood: MoodKey | null }>;

/** A day note as the API returns it: plaintext, or (private journal) only the ciphertext. */
export type StoredDayNote =
  DayNote | Narrowed<Schemas['EncryptedDayNoteDto'], { encrypted: EncryptedBlob }>;

/** `PUT /api/day-notes/{date}` body: plaintext, or `{ encrypted }` while a journal key exists. */
export type DayNoteBody =
  { text?: string | null; mood?: MoodKey | null } | { encrypted: EncryptedBlob };

/** A short note on one habit's day, as plaintext. `text` 1 to 280 characters after trimming. */
export type HabitNote = Narrowed<Schemas['HabitNoteDto'], { text: string }>;

/** A habit note as the API returns it: plaintext, or (private journal) only the ciphertext. */
export type StoredHabitNote =
  HabitNote | Narrowed<Schemas['EncryptedHabitNoteDto'], { encrypted: EncryptedBlob }>;

/** `PUT /api/habits/{id}/notes/{date}` body: plaintext, or `{ encrypted }` while a journal key exists. */
export type HabitNoteBody = { text: string } | { encrypted: EncryptedBlob };

/**
 * One of the user's own moods, as plaintext. `label` is 1 to 24 characters after trimming, `emoji` one emoji grapheme
 * or null. Archived moods leave the picker but past days keep them.
 */
export type OwnMood = Narrowed<Schemas['MoodDto'], { label: string }>;

/** An own mood as the API returns it: plaintext, or (private journal) only the ciphertext. */
export type StoredMood =
  OwnMood | Narrowed<Schemas['EncryptedMoodDto'], { encrypted: EncryptedBlob }>;

/** `POST /api/moods` body; `id` (v1.34) is the new mood's UUIDv7, so a retried create stores it once. */
export type NewMoodBody = { id?: string } & ({ label: string; emoji?: string | null } | { encrypted: EncryptedBlob });

/** `PATCH /api/moods/{id}` body. */
export type MoodPatchBody =
  | { label?: string; emoji?: string | null; archived?: boolean }
  | { encrypted?: EncryptedBlob; archived?: boolean };

/** `GET /api/stats/days` item: one local day across all habits. `showedUp` is any check-in that day (offdays included). */
export type DayStat = Schemas['DayStatDto'];

/**
 * `GET /api/me/journal-key` (binary fields base64). `turningOff` is true after `POST /api/me/journal-key/turn-off`:
 * plaintext writes are accepted again until the key is deleted.
 */
export type JournalKey = Schemas['JournalKeyDto'];

/** `PUT /api/me/journal-key` body. `ifVersion` when replacing; `password` when the account has one. */
export type JournalKeyPut = Narrowed<
  Schemas['JournalKeyRequest'],
  { passphrase: JournalKey['passphrase']; recovery: JournalKey['recovery'] }
>;

/** `POST /api/me/journal-link` (v1.49): a new device link; `id` is 16 bytes as unpadded base64url. */
export type JournalLinkCreated = Schemas['JournalLinkCreatedDto'];

/**
 * `GET /api/me/journal-link/{id}` (v1.49): `offer` is the answering device's key, `reveal` the new device's (after an
 * offer), `key` the sealed journal key, only for the session that created the link.
 */
export type JournalLink = Schemas['JournalLinkDto'];

/** `POST /api/me/journal-link/{id}/offer` and `.../reveal` body (v1.49): a device's 65-byte public key, base64. */
export type JournalLinkPublicKey = Schemas['JournalLinkPublicKeyDto'];

/** `POST /api/me/journal-link/{id}/key` body (v1.49): the sealed journal key, `iv` 12 and `ct` 48 bytes, base64. */
export type JournalLinkKey = Schemas['JournalLinkKeyDto'];

/** `GET /api/me/2fa`. */
export type TwoFactorStatus = Schemas['TwoFactorState'];

/** `POST /api/me/2fa/setup`. `authenticatorUri` is an `otpauth://` URI, issuer `Ember`. */
export type TwoFactorSetup = Schemas['SetupDto'];

export type ResetPasswordRequest = Schemas['ResetPasswordRequest'];

/** `POST /api/me/delete`. `password` when the account has one, else `confirm: "DELETE"`. */
export type DeleteAccountRequest = Narrowed<Schemas['DeleteRequest'], { confirm: 'DELETE' }>;

/**
 * `POST /api/me/push-subscriptions` body (same shape as `PushSubscription.toJSON()`). `showNames`: whether reminders to
 * this browser name the habit or routine; omitted keeps the stored value.
 */
export type PushSubscriptionRequest = Narrowed<
  Schemas['PushSubscriptionRequest'],
  { endpoint: string; keys: { p256dh: string; auth: string } }
>;

/**
 * v1.14 `GET /api/me/reminder-destinations` item: where the account's reminders can go. `id` is `discord`,
 * `browser-<n>` or `phone-<n>`; `current` marks the browser or phone registered by this sign-in session.
 */
export type ReminderDestination = Narrowed<
  Schemas['ReminderDestinationDto'],
  { kind: 'discord' | 'browser' | 'phone' }
>;

/**
 * `POST /api/feedback` body (v1.15). `title` trimmed, 1-100 characters, one line; `text` the description, 1-2000
 * characters; `version` only when the app knows it. Signed in only: `images` up to 5 pictures, 10 MiB decoded in total,
 * each a plain base64 string (no `data:` prefix), and `anonymous` true sends the report without the account.
 */
export type FeedbackRequest = Narrowed<
  Schemas['FeedbackRequest'],
  { title: string; text: string; platform: 'web' | 'android' }
>;

export type ExportFormat = 'json' | 'csv';

/** Problem type codes from the contract. Identity endpoints may send other `type` values. */
export type ProblemType = Schemas['ProblemType'];

/** RFC 7807 problem details as sent by the API. `errors` maps a field name (or Identity error code) to messages. */
export type ProblemDetails = Schemas['HttpValidationProblemDetails'];
