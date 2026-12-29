import type { ExportFile } from '../api-client';
import type { IdKind } from '../ids';
import type {
  Frequency,
  HabitKind,
  HabitPicture,
  LocalDateString,
  MoodKey,
  PillSlot,
  PortionUnit,
  ReminderChannel,
  SecondReminderMinutes,
  SlipReason,
  TimeOfDay,
  TipId,
  UnitSystem,
  Weekday,
} from '../models';
import type { Store } from '../store';
import type { ThemeId } from '../theme';

/** A habit as stored on the device (no-account mode). */
export interface LocalHabit {
  /** v1.21; missing means `build` (data saved before let-go habits). */
  kind?: HabitKind;
  id: string;
  name: string;
  frequency: Frequency;
  /** 1–6 for weekly habits due every week, else null. */
  weeklyTarget: number | null;
  /** v1.44; 2 to 4 for weekly habits due every that many weeks; missing or null means every week, always so for other frequencies. */
  periodWeeks?: number | null;
  /** v1.44; the Monday the periods of an every-few-weeks habit are counted from, set exactly while `periodWeeks` is. */
  periodAnchor?: LocalDateString | null;
  /** v1.44; the day reminders are for: weekly 1 (Monday) to 7, monthly 1 to 31; missing or null means none, always so for other frequencies. */
  reminderDay?: number | null;
  /** Monday-first scheduled weekdays for `weekdays` habits, else null. */
  days: Weekday[] | null;
  /** 1–10 for daily and weekdays habits, always 1 for weekly and monthly. */
  timesPerDay: number;
  /** Length of its timer in whole minutes, 1–240; missing or null means none, always so for let-go habits. */
  timerMinutes?: number | null;
  /** The picture Today shows; missing or null means plain, always so for let-go habits. */
  picture?: HabitPicture | null;
  /** What one tap means in `portionUnit`; set together with `portionUnit` (see `picture-rules.ts`), else missing or null. */
  portionAmount?: number | null;
  portionUnit?: PortionUnit | null;
  /** The picture offer for this habit was answered; missing reads as false. */
  pictureOfferAnswered?: boolean;
  /** The pill box slots, stored as `normalizePillSlots` leaves them; missing means none, always so unless the picture is pills. */
  pillSlots?: PillSlot[];
  /** The first of `reminderTimes`, or null. */
  reminderTime: TimeOfDay | null;
  /** Sorted, unique, 0 to `timesPerDay`; absent on data saved before multi-time reminders (then `reminderTime` alone). */
  reminderTimes?: TimeOfDay[];
  reminderChannels: ReminderChannel[];
  pausedFrom: LocalDateString | null;
  pausedUntil: LocalDateString | null;
  /** ISO 8601 UTC instant; its date in the profile's time zone is the creation day (as in Core). */
  createdAt: string;
  /** v1.45; the day a build habit counts from when the user chose one other than its creation day; missing or null means the creation day. */
  startedOn?: LocalDateString | null;
  routineId: string | null;
  routinePosition: number | null;
  /** Whether a check-in that finishes the day offers a note (v1.41); missing reads as true. */
  offerNote?: boolean;
}

/** One habit day with a check-in; `completed` is fixed when written (a done day stays done). */
export interface LocalLog {
  habitId: string;
  date: LocalDateString;
  completed: boolean;
  count: number;
  /** v1.27; true when the day was skipped: never completed, with a count below `timesPerDay` (local Not done writes 0). Missing means false. */
  skipped?: boolean;
  /** v1.42; the slots the check-ins ticked, as many as `count`; kept only when they are not the first `count` slots, which missing means. */
  slots?: number[];
}

/** The slips of a let-go habit on one day (one record per habit and date, `count` at least 1). */
export interface LocalSlip {
  habitId: string;
  date: LocalDateString;
  count: number;
  /** Distinct reason ids in the order they were first given; may be empty. */
  reasons: SlipReason[];
}

/** A let-go habit's "made it" mark on one day (v1.24; one record per habit and date). */
export interface LocalMadeItDay {
  habitId: string;
  date: LocalDateString;
}

export interface LocalRoutine {
  id: string;
  name: string;
  reminderTime: TimeOfDay | null;
  reminderChannels: ReminderChannel[];
}

export interface LocalMood {
  id: string;
  label: string;
  emoji: string | null;
  archived: boolean;
}

export interface LocalNote {
  date: LocalDateString;
  text: string | null;
  mood: MoodKey | null;
}

/** A short note on one habit's day (plaintext; no-account mode has no private journal). */
export interface LocalHabitNote {
  habitId: string;
  date: LocalDateString;
  text: string;
}

/** The device profile: settings and bookkeeping of no-account mode. */
export interface LocalProfile {
  /** A random UUID made on this device; the local `Me.id` (reminders, widget and caches are keyed by it). */
  userId: string;
  timezone: string;
  graceDaysPerWeek: number;
  theme: ThemeId | null;
  /** Minutes after a local reminder for one more nudge; missing or 0 is off. */
  secondReminderMinutes?: SecondReminderMinutes;
  /** The local hour the user's day ends; missing or 0 is midnight. */
  dayEndHour?: number;
  /** Whether the app shows streaks; missing reads as true (profiles made before v1.16), new profiles write false. */
  showStreaks?: boolean;
  /** Calm mode; missing reads as false. */
  calmMode?: boolean;
  /** Today's own order (`h:<id>`, `r:<id>`); missing or null sorts by reminder time. */
  todayOrder?: string[] | null;
  /**
   * Whether the one-time Today order backfill (`restoreTodayOrder`) ran; when missing it runs on the next read or
   * write. Once true, it never runs again.
   */
  todayOrderRestored?: boolean;
  /** Offer a note after a check-in; missing reads as false. */
  offerHabitNote?: boolean;
  /** Suggest pictures for habits; missing reads as true. */
  suggestPictures?: boolean;
  /** How portions and totals are shown; missing reads as metric. */
  units?: UnitSystem;
  /** Tips answered or dismissed on this device; missing reads as `["streaks"]` with habits, else empty. */
  tipsSeen?: TipId[];
  /** ISO instant the local profile was made. */
  createdAt: string;
  /** ISO instant of the last successful backup export, or null. */
  lastBackupAt: string | null;
  /** ISO instant until which the backup reminder stays quiet, or null. */
  backupReminderSnoozedUntil: string | null;
  /**
   * The int ids this store's habits, routines and moods had before API v1.34 (as digits) and the UUIDv7 each got then,
   * so an old id handed over later (an Android widget tap or notification, a link, a queued edit) still finds its
   * record. Missing on stores that never had int ids. Step 5 drops it.
   */
  legacyIds?: LegacyIds;
}

/** Old int id (as digits) to the UUIDv7 that replaced it, per kind of record. */
export type LegacyIds = Record<IdKind, Record<string, string>>;

/** Everything no-account mode keeps, stored as one IndexedDB record so every write is all or nothing. */
export interface LocalData {
  profile: LocalProfile;
  habits: LocalHabit[];
  logs: LocalLog[];
  /** v1.21; missing on data saved before let-go habits. */
  slips?: LocalSlip[];
  /** v1.24; missing on data saved before "made it" marks. */
  madeIt?: LocalMadeItDay[];
  lowDays: LocalDateString[];
  routines: LocalRoutine[];
  moods: LocalMood[];
  notes: LocalNote[];
  /** Missing on data saved before habit notes. */
  habitNotes?: LocalHabitNote[];
  /** Progress of a move into an account, so a retry keeps the journal key and recovery code it already made. */
  upgrade?: UpgradeProgress;
}

/** What an upgrade already did for the account `userId`. */
export interface UpgradeProgress {
  userId: string;
  /** Private journal: the journal key exists in the account. */
  journalEnabled: boolean;
  /** Private journal: the one-time recovery code, kept on the device only until the user acknowledges it. */
  recoveryCode: string | null;
  /** Everything moved and the device data is gone; only the recovery code waits to be acknowledged. */
  finished?: boolean;
}

/** Which data source the app runs on: the server (`account`), the device (`local`), or the server while device data waits for import (`upgrading`). */
export type AppMode = 'account' | 'local' | 'upgrading';

/** Switches between no-account mode and the account; the composition root wires it to `Http`, `AuthService` and the local backend. */
export interface LocalModeApi {
  readonly mode: Store<AppMode>;
  /** True after start-up found the local-mode flag but no device data (the browser likely cleared site data). */
  readonly evicted: Store<boolean>;
  /** Enters no-account mode: makes the profile if none exists, asks the browser to keep storage (web), loads the local `me`. */
  start(): Promise<void>;
  /** Leaves for sign-up or sign-in while keeping the device data (mode `upgrading`); the app talks to the server again. */
  beginUpgrade(): Promise<void>;
  /** Back to no-account mode from `upgrading` (signs out of the account on this device first when signed in). */
  cancelUpgrade(): Promise<void>;
  /** Deletes the device data and returns to the welcome screen (mode `account`, signed out). */
  wipe(): Promise<void>;
  /** Leaves `upgrading` for the account mode (after the move, or when no device data is left to move). */
  finishUpgrade(): void;
}

/** What a backup file holds, for the confirmation before it replaces the device data. */
export interface BackupSummary {
  habits: number;
  checkIns: number;
  lowDays: number;
  routines: number;
  notes: number;
  moods: number;
  /** Encrypted journal entries and moods in the file that can't be read without the account's passphrase; left out. */
  skippedEncrypted: number;
}

/** A parsed, validated backup file waiting for confirmation. */
export interface ParsedBackup {
  summary: BackupSummary;
  data: Omit<LocalData, 'profile'> & { settings: Pick<LocalProfile, 'timezone' | 'graceDaysPerWeek' | 'theme' | 'dayEndHour'> };
}

export interface BackupApi {
  /** The device data as a data document v3 (`formatVersion: 3`). */
  exportBackup(): Promise<ExportFile>;
  /** Parses and validates an untrusted file's text; never throws. `error` is short user-facing copy. */
  parseBackup(text: string): ParsedBackup | { error: string };
  /** Replaces all device data with the backup in one write (keeps this device's profile id and backup bookkeeping). */
  restoreBackup(backup: ParsedBackup): Promise<void>;
  /** True when a backup is due: 30 days since the last backup (or since the profile was made) and not snoozed. */
  backupReminderDue(now?: Date): Promise<boolean>;
  /** Records the backup time; call once the exported file was saved. */
  markBackedUp(now?: Date): Promise<void>;
  /** Quiets the backup reminder for 30 days. */
  snoozeBackupReminder(now?: Date): Promise<void>;
}

/** What the device holds, shown before moving it to the new account. */
export interface UpgradeSummary {
  habits: number;
  checkIns: number;
  notes: number;
  moods: number;
  /**
   * Day notes and low days dated before the earliest habit start (all of them when there are no habits), and habit notes dated
   * before their habit's start: the move can't take them along, and they go with the device copy.
   */
  leftOut?: { notes: number; habitNotes: number; lowDays: number };
}

export type UpgradeResult =
  | { ok: true; recoveryCode: string | null }
  /** `conflict`: the account already has habits (nothing changed); `consent`: the consent step is shown first; `failed`: try again. */
  | { ok: false; reason: 'conflict' | 'consent' | 'failed'; message: string };

export interface UpgradeApi {
  /** Null when there is no device data waiting. */
  summary(): Promise<UpgradeSummary | null>;
  /**
   * Uploads the device data into the signed-in account (`POST /api/me/import`), then removes the local copy and
   * leaves `upgrading` mode. With `privateJournal`, the journal is encrypted on the device before it is uploaded and
   * `recoveryCode` is the new journal's recovery code; then the code stays on the device and the mode stays `upgrading`
   * until {@link acknowledge}. Safe to call again after an interruption.
   */
  run(options?: { privateJournal?: { passphrase: string | null; remember: boolean; password?: string } }): Promise<UpgradeResult>;
  /** The recovery code of a finished upgrade into the signed-in account that hasn't been acknowledged yet, else null. */
  pendingRecoveryCode(): Promise<string | null>;
  /** The recovery code is saved: removes it with the rest of the device record and leaves `upgrading` mode. */
  acknowledge(): Promise<void>;
}
