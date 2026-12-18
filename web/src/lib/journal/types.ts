import type { ExportFile } from '../api-client';
import type { DayNote, HabitNote, LocalDateString, OwnMood } from '../models';
import type { Store } from '../store';
import { t } from '../i18n';

/** `off`: plain journal. `locked`: private journal without its key on this device. `unlocked`: key at hand. */
export type JournalState = 'off' | 'locked' | 'unlocked';

/** A secret that unlocks the private journal on this device. */
export type JournalSecret = { passphrase: string } | { recoveryCode: string };

/** Thrown by reads and writes that need the key while the private journal is locked. */
export class JournalLockedError extends Error {
  constructor() {
    super(t('journal.error.locked'));
    this.name = 'JournalLockedError';
  }
}

/** Thrown when a passphrase or recovery code doesn't unwrap the journal key. */
export class WrongSecretError extends Error {
  constructor() {
    super(t('journal.error.wrongSecret'));
    this.name = 'WrongSecretError';
  }
}

/** Thrown for a scanned text that isn't a device link QR code, or a link answer with an invalid public key. */
export class LinkCodeError extends Error {
  constructor() {
    super('Not a device link code.');
    this.name = 'LinkCodeError';
  }
}

/** Thrown when a device link expired or was cancelled on either device (404). Nothing was unlocked or sent. */
export class LinkGoneError extends Error {
  constructor() {
    super('The device link expired or was cancelled.');
    this.name = 'LinkGoneError';
  }
}

/** Thrown when another device already answered this device link, or already sent its key (409). */
export class LinkTakenError extends Error {
  constructor() {
    super('Another device already answered this link.');
    this.name = 'LinkTakenError';
  }
}

/** Thrown when the key from the other device doesn't open for this journal key. Nothing was kept; the link is ended. */
export class LinkKeyError extends Error {
  constructor() {
    super('The key from the other device did not open.');
    this.name = 'LinkKeyError';
  }
}

/**
 * Thrown when this device can't send its key: it is locked, or it holds only a key the browser remembered, which it
 * can't read back. Unlocking with the passphrase or recovery code makes it possible.
 */
export class LinkUnavailableError extends Error {
  constructor() {
    super('Unlock with the passphrase or recovery code to link a device.');
    this.name = 'LinkUnavailableError';
  }
}

/** What either device sees while waiting: no check code yet, a check code to compare, or the link gone (404). */
export type LinkStatus = { state: 'waiting' } | { state: 'code'; code: string } | { state: 'gone' };

/** The new device's side of a device link (it shows the QR code and receives the key). */
export interface LinkReceiver {
  /** The text to show as a QR code. */
  readonly qrText: string;
  /** When the server drops the link (ISO instant), for display; only the server's 404 ends a link. */
  readonly expiresAt: string;
  /**
   * Reads the link once. Once a device answered, reveals this device's public key (`POST .../reveal`) and resolves
   * `code` (the same code stays for this link); `gone` after a 404 or once the link ended here. `LinkCodeError` when
   * the answer holds an invalid key, the link holds another revealed key, or either changes (the link is ended).
   * Network and server errors reject and may be retried.
   */
  status(): Promise<LinkStatus>;
  /**
   * Call only after the user confirmed that both devices show the same code. Reads the link afresh: `waiting` until
   * the other device sent its key, then opens, keeps (with `remember` as `unlock` does) and ends the link:
   * `unlocked`. Rejects with `LinkGoneError` on a 404, `LinkKeyError` when the key doesn't open (link ended, nothing
   * kept), `JournalLockedError` when the session changed meanwhile; network and server errors reject and may be retried.
   */
  accept(remember: boolean): Promise<'unlocked' | 'waiting'>;
  /** Ends the link (codes differ, or the user left). Never throws. */
  cancel(): Promise<void>;
}

/** The unlocked device's side of a device link (it scanned the QR code and sends the key). */
export interface LinkSender {
  /** When the server drops the link (ISO instant), for display; only the server's 404 ends a link. */
  readonly expiresAt: string;
  /**
   * Reads the link once. `waiting` until the new device revealed its key, then `code` (the same code stays for this
   * link); `gone` once the link expired, was cancelled or ended after the new device took the key (404).
   * `LinkCodeError` when the revealed key doesn't match the QR code or changes (the link is ended, nothing sent).
   * Network and server errors reject and may be retried.
   */
  status(): Promise<LinkStatus>;
  /**
   * Call only after `status` showed a code and the user confirmed that both devices show it (before that it throws):
   * sends the journal key sealed for the new device. `LinkGoneError` on a 404, `LinkTakenError` on a 409,
   * `LinkUnavailableError` when this device locked meanwhile.
   */
  confirm(): Promise<void>;
  /** Ends the link without sending anything (codes differ, or the user left). Never throws. */
  cancel(): Promise<void>;
}

/**
 * The day journal for the signed-in user, plain or end-to-end encrypted (contract "Journal for the day" and
 * "Private journal"). Screens use only this; it hides whether entries are encrypted.
 */
export interface JournalApi {
  /** Follows `me.journal` and whether this device holds the key. */
  readonly state: Store<JournalState>;
  /** Bumps after any journal or mood write, so screens can reload. */
  readonly changed: Store<number>;
  /**
   * True while a switch back to a plain journal is under way (`me.journal.turningOff`). Writes go as plaintext then;
   * the re-upload happens only when the user confirms with `disable(password)`.
   */
  readonly turningOff: Store<boolean>;
  /** True when this device keeps the unlocked key (remember on this device); false for memory only or locked. */
  readonly remembered: Store<boolean>;
  /**
   * True while this device can send its key to a new device: unlocked in this session from the passphrase, recovery
   * code, Private mode switch-on or a device link, or (native) from the key it remembers. False for a key the browser
   * remembered (`unlock` again makes it true), and from the moment Private mode is off or turning off.
   */
  readonly canLink: Store<boolean>;

  /** Readable entries in the range, oldest first. `hidden` counts encrypted entries this device can't read (locked). */
  notes(from?: LocalDateString, to?: LocalDateString): Promise<{ notes: DayNote[]; hidden: number }>;
  /** Saves (encrypting when private) or, with both null, deletes the day's entry. Offline it is queued. */
  save(date: LocalDateString, entry: { text: string | null; mood: DayNote['mood'] }): Promise<{ queued: boolean }>;

  /**
   * Appends `block` after a blank line to that day's entry (contract companion-v1 `appendReflection`):
   * encrypted while the private journal is on, plaintext while it is off. Throws while it is turning off or locked,
   * while offline, and when the result would pass 2000 characters. Never sends plaintext while it is on and never queues.
   */
  appendReflection(date: LocalDateString, block: string): Promise<void>;

  /** Readable habit notes in the range (one habit with `habitId`); `hidden` counts encrypted ones this device can't read. */
  habitNotes(from?: LocalDateString, to?: LocalDateString, habitId?: string): Promise<{ notes: HabitNote[]; hidden: number }>;
  /**
   * Saves a habit's note for `date` (encrypting when private) or, with empty text, deletes it. Online only: never
   * queued, a failure rejects. `RangeError` past 280 characters, `JournalLockedError` while locked.
   */
  saveHabitNote(habitId: string, date: LocalDateString, text: string | null): Promise<void>;

  /** Own moods, archived included; empty while locked. */
  moods(): Promise<OwnMood[]>;
  /** Adds an own mood; `id` is its UUIDv7, kept across tries so a retry stores it once (new one when absent). */
  addMood(mood: { id?: string; label: string; emoji: string | null }): Promise<OwnMood>;
  updateMood(id: string, patch: { label?: string; emoji?: string | null; archived?: boolean }): Promise<OwnMood>;

  /** Re-reads the key state for the signed-in user (remembered key on this device). Call after `me` loads. */
  restore(): Promise<void>;
  /**
   * Turns Private mode on: new key, encrypts existing entries, moods and pill slot text. Resolves the one-time recovery
   * code. A null `passphrase` makes a key the recovery code alone opens.
   */
  enable(passphrase: string | null, remember: boolean, password?: string): Promise<{ recoveryCode: string }>;
  /**
   * Unlocks this device. After a recovery code `needsNewPassphrase` is true when the key has a passphrase the user
   * probably forgot: a new one may follow with `setPassphrase`, nothing forces it.
   */
  unlock(secret: JournalSecret, remember: boolean): Promise<{ needsNewPassphrase: boolean }>;
  /**
   * Re-wraps the key with a new passphrase (`PUT` with `ifVersion`). Needs a passphrase or recovery-code `unlock` (or
   * `enable`) in the last 10 minutes (a key remembered on this device can't be re-wrapped); `JournalLockedError` otherwise.
   */
  setPassphrase(passphrase: string, password?: string): Promise<void>;
  /** Whether the key has a passphrase wrap (asks the server); false means only the recovery code unlocks. */
  hasPassphrase(): Promise<boolean>;
  /** Drops the passphrase wrap, so only the recovery code unlocks. Same conditions as `setPassphrase`. */
  removePassphrase(password?: string): Promise<void>;
  /**
   * Encrypts plaintext entries, moods, pill slot text and the "What helps me" list left over while
   * `me.journal.plaintextLeft > 0`.
   */
  finishMigration(): Promise<void>;
  /**
   * Back to a plain journal: `turn-off` (unless already turning off), decrypts and re-uploads everything, then deletes
   * the key. Also finishes an interrupted switch-off. Needs the key unlocked.
   */
  disable(password?: string): Promise<void>;
  /** "Lost both": deletes every encrypted entry, mood and a sealed "What helps me" list with the key. */
  discard(password?: string): Promise<void>;
  /** The readable journal as a file, built on the client. */
  exportDecrypted(): Promise<ExportFile>;
  /**
   * Starts a device link (`POST /api/me/journal-link`) so this device receives the key: a fresh key pair and the QR text
   * to show. Nothing is kept before `accept`. `JournalLockedError` while Private mode is off or turning off.
   */
  receiveLink(): Promise<LinkReceiver>;
  /**
   * Answers a scanned device link (`POST .../offer`); the check code follows from `status` once the new device revealed
   * its key, and nothing is sent before `confirm`. `LinkUnavailableError` unless `canLink`, `LinkCodeError` for a text
   * that isn't a link code, `LinkGoneError` on a 404, `LinkTakenError` on a 409.
   */
  sendLink(qrText: string): Promise<LinkSender>;
  /** Forgets the key on this device (sign-out, session end, account delete). Never throws. */
  forget(): Promise<void>;
}
