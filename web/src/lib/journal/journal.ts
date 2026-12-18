import type { ApiClient, ExportFile } from '../api-client';
import type { NoteEdit } from '../device-store';
import { compareIds, currentMood } from '../ids';
import { addDays } from '../local-date';
import type {
  DayNote,
  DayNoteBody,
  AnyHabit,
  EncryptedBlob,
  HabitNote,
  HabitNoteBody,
  HabitPatch,
  JournalKey,
  JournalLink,
  LocalDateString,
  Me,
  MoodKey,
  MoodPatchBody,
  NewHabit,
  OwnMood,
  PillSlot,
  StoredDayNote,
  StoredHabitNote,
  StoredMood,
} from '../models';
import type { EncryptedRecord, JournalRecords } from '../document/types';
import type { DroppedNote, ResealResult } from '../offline-queue';
import { ApiError, asApiError } from '../problem';
import { Store } from '../store';
import type { HelpItem, HelpsList } from '../helps/types';
import {
  decryptHabitNote,
  decryptHelps,
  decryptMood,
  decryptNote,
  decryptPillSlots,
  encryptHabitNote,
  encryptHelps,
  encryptMood,
  encryptNote,
  encryptPillSlots,
  importJournalKey,
  newJournalKeyBytes,
  newRecoveryCode,
  passphraseIterations,
  type PillSlotText,
  recoveryCodeBytes,
  toBase64,
  unwrapWithPassphrase,
  unwrapWithRecovery,
  wrapWithPassphrase,
  wrapWithRecovery,
} from './crypto';
import type { Keyring } from './keyring';
import {
  deriveLinkSecrets,
  linkCommitment,
  linkIdBytes,
  linkPublicKey,
  linkQrText,
  linkRevealedKey,
  type LinkSecrets,
  newLinkKeyPair,
  openLinkKey,
  parseLinkQr,
  sealLinkKey,
} from './link';
import { requireStrongPassphrase } from './passphrase';
import { t } from '../i18n';
import {
  type JournalApi,
  JournalLockedError,
  type JournalSecret,
  type JournalState,
  LinkCodeError,
  LinkGoneError,
  type LinkReceiver,
  type LinkSender,
  type LinkStatus,
  LinkTakenError,
  LinkUnavailableError,
  WrongSecretError,
} from './types';

/** The API calls the journal uses; a local data source (no-account mode) can provide the same. */
export type JournalSource = Pick<
  ApiClient,
  | 'listDayNotes'
  | 'saveDayNote'
  | 'sendNoteEdit'
  | 'listHabitNotes'
  | 'saveHabitNote'
  | 'listMoods'
  | 'createMood'
  | 'updateMood'
  | 'getJournalKey'
  | 'putJournalKey'
  | 'deleteJournalKey'
  | 'turnOffJournal'
  | 'listHabits'
  | 'updateHabit'
  | 'sealPillSlotText'
  | 'getHelps'
  | 'putHelps'
  | 'createJournalLink'
  | 'getJournalLink'
  | 'offerJournalLink'
  | 'revealJournalLink'
  | 'sendJournalLinkKey'
  | 'deleteJournalLink'
>;

/** The signed-in user, as `AuthService` provides it. */
export interface JournalSession {
  readonly me: Store<Me | null>;
  loadMe(force?: boolean): Promise<Me | null>;
}

export interface JournalOptions {
  /** PBKDF2 iterations for new wraps and the least accepted on unlock. Tests only; the default is the contract's. */
  iterations?: number;
  /** Rejects a new passphrase that is too easy to guess; the default is {@link requireStrongPassphrase}. Tests only. */
  passphraseCheck?: (passphrase: string, me: Me) => Promise<void>;
}

/** How long the unwrapped key bytes stay available for `setPassphrase` after an unlock. */
const rewrapMs = 10 * 60 * 1000;
/** Scans for entries go back at least this far, further when a habit started earlier. */
const minScanDays = 3660;
const maxText = 2000;
/** The longest habit note, in characters after trimming. */
export const maxHabitNote = 280;
const maxLabel = 24;

type Bytes = Uint8Array<ArrayBuffer>;

function entryText(text: string | null): string | null {
  const trimmed = text?.trim() ?? '';
  if (!trimmed) return null;
  if (trimmed.length > maxText) throw new RangeError(t('journal.error.tooLong'));
  return trimmed;
}

function moodLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed || trimmed.length > maxLabel)
    throw new RangeError(t('journal.error.moodName'));
  return trimmed;
}

const isEncrypted = <T extends object>(value: T): value is Extract<T, { encrypted: unknown }> =>
  'encrypted' in value && !!value.encrypted;

type SlotLike = Pick<PillSlot, 'name' | 'note'>;

const holdsSlotText = (slots: readonly SlotLike[]): boolean => slots.some((slot) => slot.name || slot.note);

const slotTexts = (slots: readonly SlotLike[]): PillSlotText[] => slots.map(({ name, note }) => ({ name, note }));

/** `slots` with their names and notes emptied: what the server stores next to the sealed text. */
const blankSlotText = <T extends SlotLike>(slots: readonly T[]): T[] => slots.map((slot) => ({ ...slot, name: '', note: '' }));

/**
 * `slots` with the sealed `texts` put back, entry i on slot i; a slot without an entry reads as empty. The server drops
 * trailing slots that hold neither text nor a time, so entries past the stored slots come back as slots without a time,
 * as plaintext slots past the check-ins a day do.
 */
function withSlotText<T extends SlotLike>(slots: readonly T[], texts: readonly PillSlotText[]): T[] {
  const length = Math.max(slots.length, texts.length);
  return Array.from({ length }, (_, i) => ({
    ...(slots[i] ?? { time: null }),
    name: texts[i]?.name ?? '',
    note: texts[i]?.note ?? '',
  })) as T[];
}

const sealedHelps = async (key: CryptoKey, items: HelpItem[]): Promise<string> =>
  JSON.stringify(await encryptHelps(key, { v: 1, items }));

const openSealedHelps = async (key: CryptoKey, encrypted: string): Promise<HelpsList> =>
  decryptHelps(key, JSON.parse(encrypted) as EncryptedBlob);

const isGone = (error: unknown): boolean => asApiError(error).status === 404;

/** A device link request's 404 as `LinkGoneError` and 409 as `LinkTakenError`; anything else unchanged. */
function linkError(error: unknown): unknown {
  const status = asApiError(error).status;
  return status === 404 ? new LinkGoneError() : status === 409 ? new LinkTakenError() : error;
}

/**
 * The day journal (contract "Journal for the day" and "Private journal"): plain, or end-to-end encrypted with a
 * journal key that only this client sees unwrapped. The passphrase, recovery code and raw key never leave the
 * service except in their wrapped forms.
 */
export class JournalService implements JournalApi {
  readonly state = new Store<JournalState>('off');
  readonly changed = new Store(0);
  readonly turningOff = new Store(false);
  readonly remembered = new Store(false);
  readonly canLink = new Store(false);

  private key: CryptoKey | null = null;
  private keyUser: string | null = null;
  /** The raw bytes of `key` while this session holds them, for a device link; never stored. */
  private raw: { userId: string; keyId: string; bytes: Bytes } | null = null;
  private epoch = 0;
  private rewrap: {
    userId: string;
    raw: Bytes;
    version: number;
    recovery: JournalKey['recovery'];
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private migrating: Promise<void> | null = null;
  private reuploading: Promise<void> | null = null;
  private replayingHeld: Promise<void> | null = null;

  /** Set by the composition root: a held journal edit the server refused on replay, for the gentle notice. */
  onDroppedNote: ((note: DroppedNote) => void) | null = null;
  private restoring: Promise<void> | null = null;
  private readonly iterations: number;
  private readonly passphraseCheck: (passphrase: string, me: Me) => Promise<void>;

  constructor(
    private readonly api: JournalSource,
    private readonly session: JournalSession,
    private readonly keyring: Keyring,
    options: JournalOptions = {},
  ) {
    this.iterations = options.iterations ?? passphraseIterations;
    this.passphraseCheck = options.passphraseCheck ?? ((passphrase, me) => requireStrongPassphrase(passphrase, [me.email ?? '']));
    session.me.subscribe(() => this.refresh());
    this.refresh();
  }

  async notes(
    from?: LocalDateString,
    to?: LocalDateString,
  ): Promise<{ notes: DayNote[]; hidden: number }> {
    return this.readNotes(await this.api.listDayNotes(from, to));
  }

  async save(
    date: LocalDateString,
    entry: { text: string | null; mood: DayNote['mood'] },
  ): Promise<{ queued: boolean }> {
    const me = this.requireMe();
    const text = entryText(entry.text);
    const mood = await currentMood(entry.mood ?? null);
    let body: DayNoteBody | null = text === null && mood === null ? null : { text, mood };
    const key = this.sealingKey(me);
    if (key && body) body = { encrypted: await encryptNote(key, date, { text, mood }) };
    const { queued } = await this.api.saveDayNote(date, body);
    if (!queued) this.bump();
    return { queued };
  }

  async appendReflection(date: LocalDateString, block: string): Promise<void> {
    const me = this.requireMe();
    if (me.journal.turningOff) throw new Error('The private journal is turning off.');
    const key = me.journal.encrypted ? this.requireKey() : null;
    if (typeof navigator !== 'undefined' && !navigator.onLine) throw new Error('Offline.');
    const addition = block.trim();
    if (!addition) throw new RangeError('Nothing to add.');
    await this.replayingHeld?.catch(() => undefined);
    const [stored] = (await this.api.listDayNotes(date, date)).filter((n) => n.date === date);
    let current: { text: string | null; mood: MoodKey | null } = { text: null, mood: null };
    if (stored) {
      if (!isEncrypted(stored)) current = { text: stored.text, mood: stored.mood };
      else if (key) current = await decryptNote(key, date, stored.encrypted);
      else throw new JournalLockedError();
    }
    const before = current.text?.trim() ?? '';
    if (before.endsWith(addition)) return;
    const text = before ? `${before}\n\n${addition}` : addition;
    if (text.length > maxText) throw new RangeError(t('journal.error.tooLong'));
    const plain = { text, mood: current.mood ?? null };
    const body: DayNoteBody = key ? { encrypted: await encryptNote(key, date, plain) } : plain;
    if (this.key !== key || this.session.me.get()?.id !== me.id) throw new JournalLockedError();
    await this.api.sendNoteEdit({ kind: 'note', date, body });
    this.bump();
  }

  async habitNotes(
    from?: LocalDateString,
    to?: LocalDateString,
    habitId?: string,
  ): Promise<{ notes: HabitNote[]; hidden: number }> {
    return this.readHabitNotes(await this.api.listHabitNotes(from, to, habitId));
  }

  async saveHabitNote(habitId: string, date: LocalDateString, text: string | null): Promise<void> {
    const me = this.requireMe();
    const trimmed = text?.trim() ?? '';
    if (trimmed.length > maxHabitNote) throw new RangeError(t('habitNote.tooLong', { max: maxHabitNote }));
    let body: HabitNoteBody | null = null;
    if (trimmed) {
      const key = this.sealingKey(me);
      body = key ? { encrypted: await encryptHabitNote(key, date, { text: trimmed }) } : { text: trimmed };
    }
    await this.api.saveHabitNote(habitId, date, body);
    this.bump();
  }

  async moods(): Promise<OwnMood[]> {
    if (this.session.me.get()?.journal.encrypted && !this.key) return [];
    const key = this.key;
    const moods: OwnMood[] = [];
    for (const stored of await this.api.listMoods()) {
      try {
        moods.push(await this.readMood(stored, key));
      } catch {
        continue;
      }
    }
    return moods;
  }

  /**
   * Adds an own mood. With an `id` kept across tries, a retry that the server answers with the mood an earlier try
   * stored under it, holding another label or emoji, edits that mood to this try's.
   */
  async addMood(mood: { id?: string; label: string; emoji: string | null }): Promise<OwnMood> {
    const me = this.requireMe();
    const plain = { label: moodLabel(mood.label), emoji: mood.emoji };
    const key = this.sealingKey(me);
    const stored = await this.api.createMood({
      ...(mood.id ? { id: mood.id } : {}),
      ...(key ? { encrypted: await encryptMood(key, plain) } : plain),
    });
    this.bump();
    const added = await this.readMood(stored, key);
    return added.label === plain.label && added.emoji === plain.emoji
      ? added
      : this.updateMood(added.id, plain);
  }

  async updateMood(
    id: string,
    patch: { label?: string; emoji?: string | null; archived?: boolean },
  ): Promise<OwnMood> {
    const me = this.requireMe();
    const label = patch.label === undefined ? undefined : moodLabel(patch.label);
    const key = this.sealingKey(me);
    let body: MoodPatchBody = { label, emoji: patch.emoji, archived: patch.archived };
    if (key) {
      let encrypted: EncryptedBlob | undefined;
      if (label !== undefined || patch.emoji !== undefined) {
        const current = (await this.moods()).find((m) => m.id === id);
        if (!current) throw new ApiError(404, null);
        encrypted = await encryptMood(key, {
          label: label ?? current.label,
          emoji: patch.emoji === undefined ? current.emoji : patch.emoji,
        });
      }
      body = { encrypted, archived: patch.archived };
    }
    const stored = await this.api.updateMood(id, body);
    this.bump();
    return this.readMood(stored, key);
  }

  /**
   * `habit` with its sealed pill slot text read into `pillSlots` (names and notes by slot). Returns `habit` itself when it
   * holds no sealed text, this device doesn't hold the key, or the text doesn't open. Never throws.
   */
  async openHabit<T extends AnyHabit>(habit: T): Promise<T> {
    const blob = habit.pillSlotText;
    const key = this.key;
    if (!blob || !key || this.keyUser !== this.session.me.get()?.id) return habit;
    try {
      const texts = await decryptPillSlots(key, blob);
      if (this.key !== key) return habit;
      return { ...habit, pillSlots: withSlotText(habit.pillSlots, texts) };
    } catch {
      return habit;
    }
  }

  /**
   * A new habit's body for the server: while Private mode is on, slot text moves into a sealed `pillSlotText` and the slots'
   * names and notes go out empty. `JournalLockedError` when that needs the key and the journal is locked.
   */
  async sealNewHabit(body: NewHabit): Promise<NewHabit> {
    if (!body.pillSlots || !holdsSlotText(body.pillSlots)) return body;
    const me = this.session.me.get();
    const key = me && this.sealingKey(me);
    if (!key) return body;
    return { ...body, pillSlots: blankSlotText(body.pillSlots), pillSlotText: await encryptPillSlots(key, slotTexts(body.pillSlots)) };
  }

  /**
   * A habit edit's body for the server, as {@link sealNewHabit}. Slots without text leave the sealed text alone (the server
   * keeps it), so a times-only edit while locked is safe; removing the text is the caller's explicit `pillSlotText: null`.
   * Bodies that carry their own `pillSlotText`, and everything while turning off, pass through.
   */
  async sealHabitPatch(patch: HabitPatch): Promise<HabitPatch> {
    if (!patch.pillSlots || patch.pillSlotText !== undefined || !holdsSlotText(patch.pillSlots)) return patch;
    const journal = this.session.me.get()?.journal;
    if (!journal?.encrypted || journal.turningOff) return patch;
    const key = this.requireKey();
    return { ...patch, pillSlots: blankSlotText(patch.pillSlots), pillSlotText: await encryptPillSlots(key, slotTexts(patch.pillSlots)) };
  }

  /**
   * The "What helps me" list sealed as the API's `encrypted` string (the day-note envelope as JSON text). Throws
   * `JournalLockedError` unless the private journal is on, not turning off, and unlocked.
   */
  async sealHelps(list: HelpsList): Promise<string> {
    return sealedHelps(this.privateKey(), list.items);
  }

  /** The "What helps me" list from the API's `encrypted` string. Same conditions as {@link sealHelps}. */
  openHelps(encrypted: string): Promise<HelpsList> {
    return openSealedHelps(this.privateKey(), encrypted);
  }

  /**
   * The plaintext moods, day notes and habit notes of a data document sealed for this account's private journal, as a
   * document for `POST /api/me/import` carries them: same ids, dates and archived flags, every label, emoji, text and
   * mood only inside `encrypted`. Same conditions as {@link sealHelps}.
   */
  async sealRecords(records: JournalRecords): Promise<JournalRecords> {
    const key = this.privateKey();
    const seal = async <T extends { encrypted: EncryptedRecord | null }>(record: T, blob: () => Promise<EncryptedBlob>) =>
      record.encrypted ? record : { ...record, encrypted: await blob() };
    return {
      moods: await Promise.all(
        records.moods.map(async (m) => ({
          ...(await seal(m, () => encryptMood(key, { label: m.label ?? '', emoji: m.emoji }))),
          label: null,
          emoji: null,
        })),
      ),
      dayNotes: await Promise.all(
        records.dayNotes.map(async (n) => ({
          ...(await seal(n, () => encryptNote(key, n.date, { text: n.text, mood: n.mood as MoodKey | null }))),
          text: null,
          mood: null,
        })),
      ),
      habitNotes: await Promise.all(
        records.habitNotes.map(async (n) => ({
          ...(await seal(n, () => encryptHabitNote(key, n.date, { text: n.text ?? '' }))),
          text: null,
        })),
      ),
      habits: await Promise.all(
        records.habits.map(async (habit) =>
          habit.pillSlotText || habit.picture !== 'pills' || !holdsSlotText(habit.pillSlots)
            ? habit
            : {
                ...habit,
                pillSlots: blankSlotText(habit.pillSlots),
                pillSlotText: await encryptPillSlots(key, slotTexts(habit.pillSlots)),
              },
        ),
      ),
    };
  }

  restore(): Promise<void> {
    this.restoring ??= this.runRestore().finally(() => (this.restoring = null));
    return this.restoring;
  }

  async enable(
    passphrase: string | null,
    remember: boolean,
    password?: string,
  ): Promise<{ recoveryCode: string }> {
    const me = this.requireMe();
    if (passphrase !== null) {
      if (!passphrase.trim()) throw new RangeError(t('journal.error.passphrase'));
      await this.passphraseCheck(passphrase, me);
    }
    const raw = newJournalKeyBytes();
    try {
      const recovery = await newRecoveryCode();
      const body = {
        passphrase: passphrase === null ? null : await wrapWithPassphrase(raw, passphrase, this.iterations),
        recovery: await wrapWithRecovery(raw, recovery.bytes),
        password: me.hasPassword ? password : undefined,
      };
      recovery.bytes.fill(0);
      const stored = await this.api.putJournalKey(body);
      const key = await importJournalKey(raw);
      this.epoch++;
      this.key = key;
      this.keyUser = me.id;
      this.holdRaw(me.id, body.recovery.salt, raw);
      this.holdRewrap({ userId: me.id, raw: raw.slice(), version: stored.version, recovery: body.recovery });
      await this.keyring.keep(me.id, { key, keyId: body.recovery.salt }, raw, remember).then(
        () => this.remembered.set(remember),
        () => this.remembered.set(false),
      );
      await this.session.loadMe(true).catch(() => null);
      this.refresh();
      this.bump();
      await this.finishMigration().catch(() => undefined);
      return { recoveryCode: recovery.code };
    } finally {
      raw.fill(0);
    }
  }

  async unlock(secret: JournalSecret, remember: boolean): Promise<{ needsNewPassphrase: boolean }> {
    const me = this.requireMe();
    const epoch = this.epoch;
    const stored = await this.api.getJournalKey();
    let raw: Bytes;
    if ('passphrase' in secret) {
      raw = await unwrapWithPassphrase(stored.passphrase, secret.passphrase, this.iterations);
    } else {
      const code = await recoveryCodeBytes(secret.recoveryCode);
      try {
        raw = await unwrapWithRecovery(stored.recovery, code);
      } finally {
        code.fill(0);
      }
    }
    try {
      if (raw.length !== 32) throw new WrongSecretError();
      const key = await importJournalKey(raw);
      if (epoch !== this.epoch || this.session.me.get()?.id !== me.id)
        throw new JournalLockedError();
      await this.keyring.keep(me.id, { key, keyId: stored.recovery.salt }, raw, remember).then(
        () => this.remembered.set(remember),
        () => this.remembered.set(false),
      );
      this.key = key;
      this.keyUser = me.id;
      this.holdRaw(me.id, stored.recovery.salt, raw);
      this.holdRewrap({ userId: me.id, raw, version: stored.version, recovery: stored.recovery });
    } catch (error) {
      raw.fill(0);
      throw error;
    }
    this.refresh();
    this.bump();
    this.resume(me);
    return { needsNewPassphrase: !('passphrase' in secret) && stored.passphrase !== null };
  }

  /**
   * Re-wraps the key with a new passphrase, keeping the recovery part, with `ifVersion` from the unlock. Needs an
   * unlock with a passphrase or recovery code in the last 10 minutes (a remembered key can't be re-wrapped);
   * `JournalLockedError` otherwise. On 409 (the key changed elsewhere) reloads `me` and rejects with the `ApiError`.
   */
  async setPassphrase(passphrase: string, password?: string): Promise<void> {
    if (!passphrase.trim()) throw new RangeError(t('journal.error.passphrase'));
    await this.passphraseCheck(passphrase, this.requireMe());
    await this.rewrapKey((raw) => wrapWithPassphrase(raw, passphrase, this.iterations), password);
  }

  /** Whether the key has a passphrase wrap, from the server; false means only the recovery code unlocks. */
  async hasPassphrase(): Promise<boolean> {
    return (await this.api.getJournalKey()).passphrase !== null;
  }

  /** Drops the passphrase wrap: the recovery code stays the way to unlock. Same conditions as {@link setPassphrase}. */
  async removePassphrase(password?: string): Promise<void> {
    await this.rewrapKey(async () => null, password);
  }

  private async rewrapKey(wrapped: (raw: Bytes) => Promise<JournalKey['passphrase']>, password?: string): Promise<void> {
    const me = this.requireMe();
    const hold = this.rewrap;
    if (!this.key || !hold || hold.userId !== me.id) throw new JournalLockedError();
    const body = {
      passphrase: await wrapped(hold.raw),
      recovery: hold.recovery,
      password: me.hasPassword ? password : undefined,
      ifVersion: hold.version,
    };
    try {
      await this.api.putJournalKey(body);
    } catch (error) {
      if (asApiError(error).status === 409) await this.session.loadMe(true).catch(() => null);
      throw error;
    }
    this.dropRewrap();
  }

  finishMigration(): Promise<void> {
    this.migrating ??= this.migrate().finally(() => (this.migrating = null));
    return this.migrating;
  }

  /**
   * Starts the switch-off (`POST .../turn-off`) unless one is under way, re-uploads everything as plaintext, then
   * deletes the key. Also finishes an interrupted switch-off (`turningOff`); needs the key unlocked.
   */
  async disable(password?: string): Promise<void> {
    const me = this.requireMe();
    this.requireKey();
    const pw = me.hasPassword ? password : undefined;
    if (!me.journal.turningOff) {
      await this.api.turnOffJournal({ password: pw });
      await this.session.loadMe(true).catch(() => null);
    }
    const body = { password: pw, discardEncrypted: false };
    await this.finishTurnOff();
    try {
      await this.api.deleteJournalKey(body);
    } catch (error) {
      if (asApiError(error).status !== 409) throw error;
      await this.finishTurnOff();
      await this.api.deleteJournalKey(body);
    }
    await this.forget();
    await this.session.loadMe(true).catch(() => null);
    this.bump();
  }

  async discard(password?: string): Promise<void> {
    const me = this.requireMe();
    await this.api.deleteJournalKey({
      password: me.hasPassword ? password : undefined,
      discardEncrypted: true,
    });
    await this.forget();
    await this.session.loadMe(true).catch(() => null);
    this.bump();
  }

  async exportDecrypted(): Promise<ExportFile> {
    const me = this.requireMe();
    if (me.journal.encrypted) this.requireKey();
    const moods = await this.moods();
    const labels = new Map<string, string>(moods.map((m) => [`custom:${m.id}`, m.label]));
    const label = (mood: MoodKey | null) =>
      mood === null
        ? null
        : mood.startsWith('custom:')
          ? (labels.get(mood) ?? null)
          : mood.charAt(0).toUpperCase() + mood.slice(1);
    const entries: {
      date: LocalDateString;
      text: string | null;
      mood: MoodKey | null;
      moodLabel: string | null;
    }[] = [];
    await this.scan(async (stored) => {
      const { notes } = await this.readNotes(stored);
      entries.unshift(
        ...notes.map((n) => ({
          date: n.date,
          text: n.text,
          mood: n.mood,
          moodLabel: label(n.mood),
        })),
      );
      return false;
    });
    const habitNotes: { habitId: string; habitName: string; date: LocalDateString; text: string }[] = [];
    await this.scanHabitNotes(async (stored, habit) => {
      const { notes } = await this.readHabitNotes(stored);
      habitNotes.push(...notes.map((n) => ({ habitId: n.habitId, habitName: habit.name, date: n.date, text: n.text })));
      return false;
    });
    habitNotes.sort((a, b) => a.date.localeCompare(b.date) || compareIds(a.habitId, b.habitId));
    const stored = await this.api.getHelps();
    let helps: HelpItem[] = stored?.items ?? [];
    if (stored?.encrypted && this.key)
      helps = await openSealedHelps(this.key, stored.encrypted).then((list) => list.items, () => []);
    const pillSlots = (await this.api.listHabits())
      .filter((habit) => holdsSlotText(habit.pillSlots))
      .map((habit) => ({
        habitId: habit.id,
        habitName: habit.name,
        slots: habit.pillSlots.map(({ name, note, time }) => ({ name, note, time: time ?? null })),
      }));
    const file = { exportedAt: new Date().toISOString(), entries, moods, helps, habitNotes, pillSlots };
    return {
      blob: new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }),
      fileName: `ember-journal-${me.localToday}.json`,
    };
  }

  async forget(): Promise<void> {
    this.epoch++;
    this.key = null;
    this.keyUser = null;
    this.dropRewrap();
    this.refresh();
    await this.keyring.forget();
  }

  async receiveLink(): Promise<LinkReceiver> {
    const me = this.requireMe();
    if (!me.journal.encrypted || me.journal.turningOff) throw new JournalLockedError();
    const epoch = this.epoch;
    const pair = await newLinkKeyPair();
    const { id, expiresAt } = await this.api.createJournalLink();
    const idBytes = linkIdBytes(id);
    const qrText = linkQrText(id, await linkCommitment(pair.publicKey));
    const ownKey = toBase64(pair.publicKey);
    let answer: (LinkSecrets & { offer: string }) | null = null;
    let ended = false;
    let accepting: Promise<'unlocked' | 'waiting'> | null = null;

    const end = async (): Promise<void> => {
      if (ended) return;
      ended = true;
      await this.api.deleteJournalLink(id).catch(() => undefined);
    };
    /** The link as the server has it now; null once it is gone (404). */
    const read = async (): Promise<JournalLink | null> => {
      try {
        return await this.api.getJournalLink(id);
      } catch (error) {
        if (!isGone(error)) throw error;
        ended = true;
        return null;
      }
    };
    /**
     * Reveals this device's public key once a device answered (`POST .../reveal`). True when it is revealed, false once
     * the link is gone; `LinkCodeError` when the link holds another key.
     */
    const reveal = async (link: JournalLink): Promise<boolean> => {
      if (link.reveal) {
        if (link.reveal.publicKey === ownKey) return true;
        throw new LinkCodeError();
      }
      try {
        await this.api.revealJournalLink(id, { publicKey: ownKey });
        return true;
      } catch (error) {
        if (isGone(error)) {
          ended = true;
          return false;
        }
        if (asApiError(error).status !== 409) throw error;
      }
      const again = await read();
      if (!again) return false;
      if (again.reveal?.publicKey !== ownKey) throw new LinkCodeError();
      return true;
    };
    /**
     * The secrets for the device that answered, fixed by its first answer, once this device revealed its key; a changed
     * or invalid answer or reveal ends the link.
     */
    const answered = async (link: JournalLink): Promise<LinkSecrets | null> => {
      const offer = link.offer?.publicKey ?? null;
      if (answer) {
        if (offer === answer.offer && link.reveal?.publicKey === ownKey) return answer;
        await end();
        throw new LinkCodeError();
      }
      if (offer === null) return null;
      try {
        const senderKey = await linkPublicKey(offer);
        if (!(await reveal(link))) return null;
        const secrets = await deriveLinkSecrets(pair.privateKey, senderKey, {
          idBytes,
          newDeviceKey: pair.publicKey,
          senderKey,
        });
        answer = { ...secrets, offer };
        return answer;
      } catch (error) {
        if (error instanceof LinkCodeError) await end();
        throw error;
      }
    };
    const accept = async (remember: boolean): Promise<'unlocked' | 'waiting'> => {
      if (ended) throw new LinkGoneError();
      if (!answer) throw new Error('No check code to confirm yet.');
      const link = await read();
      if (!link) throw new LinkGoneError();
      const { key: linkKey } = (await answered(link))!;
      if (!link.key) return 'waiting';
      let keyId: string;
      try {
        keyId = (await this.api.getJournalKey()).recovery.salt;
      } catch (error) {
        if (!isGone(error)) throw error;
        await end();
        throw new JournalLockedError();
      }
      let raw: Bytes | null = null;
      try {
        raw = await openLinkKey(linkKey, link.key, keyId);
        const key = await importJournalKey(raw);
        if (ended) throw new LinkGoneError();
        if (epoch !== this.epoch || this.session.me.get()?.id !== me.id) throw new JournalLockedError();
        await this.keyring.keep(me.id, { key, keyId }, raw, remember).then(
          () => this.remembered.set(remember),
          () => this.remembered.set(false),
        );
        this.key = key;
        this.keyUser = me.id;
        this.holdRaw(me.id, keyId, raw);
      } finally {
        raw?.fill(0);
        await end();
      }
      this.refresh();
      this.bump();
      this.resume(me);
      return 'unlocked';
    };

    return {
      qrText,
      expiresAt,
      status: async (): Promise<LinkStatus> => {
        const link = ended ? null : await read();
        if (!link) return { state: 'gone' };
        const secrets = await answered(link);
        if (secrets) return { state: 'code', code: secrets.code };
        return ended ? { state: 'gone' } : { state: 'waiting' };
      },
      accept: (remember) => {
        accepting ??= accept(remember).finally(() => (accepting = null));
        return accepting;
      },
      cancel: end,
    };
  }

  async sendLink(qrText: string): Promise<LinkSender> {
    const me = this.requireMe();
    this.linkableKey(me);
    const qr = parseLinkQr(qrText);
    const pair = await newLinkKeyPair();
    const { expiresAt } = await this.api
      .offerJournalLink(qr.id, { publicKey: toBase64(pair.publicKey) })
      .catch((error: unknown) => Promise.reject(linkError(error)));
    let answer: (LinkSecrets & { reveal: string }) | null = null;
    let ended = false;
    let sent = false;

    const cancel = async (): Promise<void> => {
      if (ended) return;
      ended = true;
      await this.api.deleteJournalLink(qr.id).catch(() => undefined);
    };
    /** The secrets once the new device revealed the key its QR code committed to; a mismatch or change ends the link. */
    const revealed = async (link: JournalLink): Promise<LinkSecrets | null> => {
      const reveal = link.reveal?.publicKey ?? null;
      if (answer) {
        if (reveal === answer.reveal) return answer;
        await cancel();
        throw new LinkCodeError();
      }
      if (reveal === null) return null;
      try {
        const newDeviceKey = await linkRevealedKey(reveal, qr.commitment);
        const secrets = await deriveLinkSecrets(pair.privateKey, newDeviceKey, {
          idBytes: qr.idBytes,
          newDeviceKey,
          senderKey: pair.publicKey,
        });
        answer = { ...secrets, reveal };
        return answer;
      } catch (error) {
        await cancel();
        throw error;
      }
    };

    return {
      expiresAt,
      status: async (): Promise<LinkStatus> => {
        if (ended) return { state: 'gone' };
        let link: JournalLink;
        try {
          link = await this.api.getJournalLink(qr.id);
        } catch (error) {
          if (!isGone(error)) throw error;
          ended = true;
          return { state: 'gone' };
        }
        const secrets = await revealed(link);
        return secrets ? { state: 'code', code: secrets.code } : { state: 'waiting' };
      },
      confirm: async () => {
        if (ended) throw new LinkGoneError();
        if (!answer) throw new Error('No check code to confirm yet.');
        if (sent) return;
        const held = this.linkableKey(me);
        const sealed = await sealLinkKey(answer.key, held.bytes, held.keyId);
        try {
          await this.api.sendJournalLinkKey(qr.id, sealed);
        } catch (error) {
          if (isGone(error)) ended = true;
          throw linkError(error);
        }
        sent = true;
      },
      cancel,
    };
  }

  /** The raw key this device can send to a new device; `LinkUnavailableError` unless it is unlocked and holds them. */
  private linkableKey(me: Me): { keyId: string; bytes: Bytes } {
    const raw = this.raw;
    const current = this.state.get() === 'unlocked' && this.keyUser === me.id && this.session.me.get()?.id === me.id;
    if (!current || !raw || raw.userId !== me.id) throw new LinkUnavailableError();
    return raw;
  }

  private refresh(): void {
    const me = this.session.me.get();
    if (!me || me.id !== this.keyUser) {
      this.key = null;
      this.keyUser = null;
    }
    if (this.rewrap && this.rewrap.userId !== me?.id) this.dropRewrap();
    const linkable = !!me?.journal.encrypted && !me.journal.turningOff && this.raw?.userId === me.id;
    if (this.raw && (!this.key || !linkable)) this.dropRaw();
    if (!this.key) this.remembered.set(false);
    this.turningOff.set(!!me?.journal.encrypted && me.journal.turningOff);
    this.state.set(!me?.journal.encrypted ? 'off' : this.key ? 'unlocked' : 'locked');
    this.canLink.set(!!this.raw && this.state.get() === 'unlocked');
  }

  /** The key to encrypt writes with: null for a plain journal or while turning off; locked throws. */
  private sealingKey(me: Me): CryptoKey | null {
    return me.journal.encrypted && !me.journal.turningOff ? this.requireKey() : null;
  }

  /**
   * Converts a queued journal edit refused with 400 to the journal's current form (contract "Offline day edits"):
   * encrypted while private, plaintext while turning off or off. Locked with a form it can't produce, it holds the
   * edit on this device for the next unlock. An edit already in the current form (another 400) is dropped.
   */
  async resealNote(edit: NoteEdit): Promise<ResealResult> {
    const me = (await this.session.loadMe(true).catch(() => null)) ?? this.session.me.get();
    const body = edit.body;
    if (!me || !body) return { dropText: null };
    const key = this.key && this.keyUser === me.id ? this.key : null;
    const sealed = me.journal.encrypted && !me.journal.turningOff;
    let plain: { text: string | null; mood: MoodKey | null };
    if (isEncrypted(body)) {
      if (!key) return me.journal.turningOff ? this.holdNote(me.id, edit) : { dropText: null };
      try {
        plain = await decryptNote(key, edit.date, body.encrypted);
      } catch {
        return { dropText: null };
      }
      if (sealed) return { dropText: plain.text };
      return { edit: { ...edit, body: plain } };
    }
    plain = { text: body.text ?? null, mood: await currentMood(body.mood ?? null) };
    if (!sealed) return { dropText: plain.text };
    if (!key) return this.holdNote(me.id, edit);
    return { edit: { ...edit, body: { encrypted: await encryptNote(key, edit.date, plain) } } };
  }

  private async holdNote(userId: string, edit: NoteEdit): Promise<'hold'> {
    await this.keyring.hold(userId, edit);
    return 'hold';
  }

  private replayHeld(): Promise<void> {
    this.replayingHeld ??= this.runHeld().finally(() => (this.replayingHeld = null));
    return this.replayingHeld;
  }

  /** Saves held journal edits in the journal's current form; a refused one is dropped and reported. */
  private async runHeld(): Promise<void> {
    const me = this.session.me.get();
    const key = this.key;
    if (!me || !key || this.keyUser !== me.id) return;
    for (const { id, edit } of await this.keyring.held(me.id)) {
      if (this.key !== key) return;
      let text: string | null = null;
      try {
        const body = edit.body;
        if (body) {
          const plain = isEncrypted(body)
            ? await decryptNote(key, edit.date, body.encrypted)
            : { text: body.text ?? null, mood: body.mood ?? null };
          text = plain.text;
          await this.save(edit.date, plain);
        }
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 400;
        if (status !== 400 && status !== 404 && status !== 422) continue;
        this.onDroppedNote?.({ date: edit.date, text });
      }
      await this.keyring.release(id).catch(() => undefined);
    }
  }

  /** Continues interrupted work in the background once the key is at hand. */
  private resume(me: Me): void {
    if (this.state.get() !== 'unlocked') return;
    void this.replayHeld().catch(() => undefined);
    if (!me.journal.turningOff && me.journal.plaintextLeft > 0)
      void this.finishMigration().catch(() => undefined);
  }

  private finishTurnOff(): Promise<void> {
    this.reuploading ??= this.reupload().finally(() => (this.reuploading = null));
    return this.reuploading;
  }

  /** Decrypts the "What helps me" list, every mood and entry and writes them back as plaintext (switch-off under way). */
  private async reupload(): Promise<void> {
    const key = this.requireKey();
    const userId = this.keyUser;
    for (const habit of await this.api.listHabits()) {
      if (!habit.pillSlotText || this.key !== key) continue;
      const texts = await decryptPillSlots(key, habit.pillSlotText);
      await this.api.updateHabit(habit.id, {
        pillSlots: withSlotText(habit.pillSlots, texts),
        pillSlotText: null,
      });
    }
    for (const mood of await this.api.listMoods()) {
      if (isEncrypted(mood)) {
        await this.api.updateMood(mood.id, await decryptMood(key, mood.encrypted));
      }
    }
    await this.scan(async (notes) => {
      for (const note of notes) {
        if (!isEncrypted(note) || this.key !== key) continue;
        const body = await decryptNote(key, note.date, note.encrypted);
        await this.api.sendNoteEdit({ kind: 'note', date: note.date, body });
      }
      return this.reuploadDone(key, userId);
    });
    await this.scanHabitNotes(async (notes) => {
      for (const note of notes) {
        if (!isEncrypted(note) || this.key !== key) continue;
        const body = await decryptHabitNote(key, note.date, note.encrypted);
        await this.api.saveHabitNote(note.habitId, note.date, body);
      }
      return this.reuploadDone(key, userId);
    });
    // Last, so a list that can't be unsealed leaves every other entry readable already.
    if (this.key === key) await this.convertHelps(key, 'plain');
    this.bump();
  }

  /**
   * Stores the "What helps me" list in the form `to`: sealed when Private mode turns on, plaintext when it turns off (one
   * `PUT` with the version read). On 409 (another device saved meanwhile) it reads again and tries once more. Sealing
   * skips a list the server keeps refusing, so the rest still migrates; unsealing rejects, so the key isn't deleted.
   */
  private async convertHelps(key: CryptoKey, to: 'sealed' | 'plain'): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const stored = await this.api.getHelps();
      if (!stored || this.key !== key) return;
      try {
        if (to === 'sealed' && stored.items) {
          await this.api.putHelps({ encrypted: await sealedHelps(key, stored.items), version: stored.version });
        } else if (to === 'plain' && stored.encrypted) {
          const { items } = await openSealedHelps(key, stored.encrypted);
          await this.api.putHelps({ items, version: stored.version });
        }
        return;
      } catch (error) {
        const status = asApiError(error).status;
        if (status === 409 && attempt === 0) continue;
        if (to === 'sealed' && (status === 400 || status === 409)) return;
        throw error;
      }
    }
  }

  private async reuploadDone(key: CryptoKey, userId: string | null): Promise<boolean> {
    const me = await this.session.loadMe(true);
    return this.key !== key || me?.id !== userId || !me.journal.turningOff || me.journal.encryptedLeft <= 0;
  }

  private async runRestore(): Promise<void> {
    const me = this.session.me.get();
    if (!me?.journal.encrypted || (this.key && this.keyUser === me.id)) {
      this.refresh();
      if (me) this.resume(me);
      return;
    }
    const epoch = this.epoch;
    let entry = await this.keyring.get(me.id);
    const raw = entry?.raw;
    try {
      if (entry) {
        try {
          if ((await this.api.getJournalKey()).recovery.salt !== entry.keyId) entry = null;
        } catch (error) {
          if (asApiError(error).status === 404) entry = null;
        }
        if (!entry && epoch === this.epoch) await this.keyring.forget();
      }
      if (entry && epoch === this.epoch && this.session.me.get()?.id === me.id) {
        this.key = entry.key;
        this.keyUser = me.id;
        this.remembered.set(entry.remembered);
        if (raw) this.holdRaw(me.id, entry.keyId, raw);
        else this.dropRaw();
      }
    } finally {
      raw?.fill(0);
    }
    this.refresh();
    this.resume(me);
  }

  private async migrate(): Promise<void> {
    const me = await this.session.loadMe(true);
    const key = this.key;
    if (
      !me?.journal.encrypted ||
      me.journal.turningOff ||
      !key ||
      me.id !== this.keyUser ||
      me.journal.plaintextLeft <= 0
    )
      return;
    const userId = me.id;
    await this.convertHelps(key, 'sealed');
    for (const habit of await this.api.listHabits()) {
      if (this.key !== key) return;
      if (habit.picture === 'pills' && !habit.pillSlotText && holdsSlotText(habit.pillSlots)) {
        if ((await this.sealSlotText(key, habit)) && (await this.migrateDone(key, userId))) {
          this.bump();
          return;
        }
      }
    }
    for (const mood of await this.api.listMoods()) {
      if (!isEncrypted(mood)) {
        await this.api.updateMood(mood.id, { encrypted: await encryptMood(key, mood) });
      }
    }
    await this.scan(async (notes) => {
      for (const note of notes) {
        if (isEncrypted(note) || this.key !== key) continue;
        const encrypted = await encryptNote(key, note.date, note);
        await this.api.sendNoteEdit({ kind: 'note', date: note.date, body: { encrypted } });
      }
      return this.migrateDone(key, userId);
    });
    await this.scanHabitNotes(async (notes) => {
      for (const note of notes) {
        if (isEncrypted(note) || this.key !== key) continue;
        const encrypted = await encryptHabitNote(key, note.date, note);
        await this.api.saveHabitNote(note.habitId, note.date, { encrypted });
      }
      return this.migrateDone(key, userId);
    });
    this.bump();
  }

  /**
   * Seals one habit's plaintext pill slot text (`POST .../pill-slot-text`). On 409 (another device edited or sealed it
   * meanwhile) it reads the habit again and tries once more. A habit the server refuses (400, or a second 409) is skipped,
   * so the rest still migrate; other errors (network, 5xx) end the run. True when the text was sealed.
   */
  private async sealSlotText(key: CryptoKey, habit: AnyHabit): Promise<boolean> {
    let current = habit;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (current.pillSlotText || !holdsSlotText(current.pillSlots)) return false;
      try {
        const was = slotTexts(current.pillSlots);
        await this.api.sealPillSlotText(current.id, await encryptPillSlots(key, was), was);
        return true;
      } catch (error) {
        if (error instanceof RangeError) return false;
        const status = asApiError(error).status;
        if (status === 409 && attempt === 0) {
          const again = (await this.api.listHabits()).find((h) => h.id === habit.id);
          if (!again) return false;
          current = again;
        } else if (status === 400 || status === 404 || status === 409) return false;
        else throw error;
      }
    }
    return false;
  }

  private async migrateDone(key: CryptoKey, userId: string): Promise<boolean> {
    const me = await this.session.loadMe(true);
    return (
      this.key !== key ||
      me?.id !== userId ||
      !me.journal.encrypted ||
      me.journal.turningOff ||
      me.journal.plaintextLeft <= 0
    );
  }

  /** Walks `GET /api/day-notes` back from local today in 366-day windows until `visit` returns true or the floor. */
  private async scan(visit: (notes: StoredDayNote[]) => Promise<boolean>): Promise<void> {
    const today = this.requireMe().localToday;
    const habits = await this.api.listHabits().catch(() => []);
    let floor = addDays(today, -minScanDays);
    for (const habit of habits) if (habit.startDate < floor) floor = habit.startDate;
    for (let to = today; to >= floor;) {
      const from = addDays(to, -365);
      if (await visit(await this.api.listDayNotes(from, to))) return;
      to = addDays(from, -1);
    }
  }

  /**
   * Walks `GET /api/habit-notes` per habit, from two days after local today back to two days before the habit's start
   * (a time zone change can move both), in 366-day windows, until `visit` returns true. Rejects when the habits can't be listed.
   */
  private async scanHabitNotes(visit: (notes: StoredHabitNote[], habit: AnyHabit) => Promise<boolean>): Promise<void> {
    const today = this.requireMe().localToday;
    for (const habit of await this.api.listHabits()) {
      const floor = addDays(habit.startDate < today ? habit.startDate : today, -2);
      for (let to = addDays(today, 2); to >= floor;) {
        const from = addDays(to, -365);
        if (await visit(await this.api.listHabitNotes(from, to, habit.id), habit)) return;
        to = addDays(from, -1);
      }
    }
  }

  /**
   * The key to read entries with: none while the server says Private mode is off, so a key left over from before can't
   * show ciphertext as text that a plaintext write could then send back.
   */
  private readingKey(): CryptoKey | null {
    return this.session.me.get()?.journal.encrypted ? this.key : null;
  }

  private async readHabitNotes(stored: StoredHabitNote[]): Promise<{ notes: HabitNote[]; hidden: number }> {
    const key = this.readingKey();
    const notes: HabitNote[] = [];
    let hidden = 0;
    for (const note of stored) {
      if (!isEncrypted(note)) {
        notes.push({ habitId: note.habitId, date: note.date, text: note.text });
        continue;
      }
      try {
        if (!key) throw new JournalLockedError();
        notes.push({ habitId: note.habitId, date: note.date, ...(await decryptHabitNote(key, note.date, note.encrypted)) });
      } catch {
        hidden++;
      }
    }
    return { notes, hidden };
  }

  private async readNotes(stored: StoredDayNote[]): Promise<{ notes: DayNote[]; hidden: number }> {
    const key = this.readingKey();
    const notes: DayNote[] = [];
    let hidden = 0;
    for (const note of stored) {
      if (!isEncrypted(note)) {
        notes.push({ date: note.date, text: note.text, mood: note.mood });
        continue;
      }
      try {
        if (!key) throw new JournalLockedError();
        notes.push({ date: note.date, ...(await decryptNote(key, note.date, note.encrypted)) });
      } catch {
        hidden++;
      }
    }
    return { notes, hidden };
  }

  private async readMood(stored: StoredMood, key: CryptoKey | null): Promise<OwnMood> {
    if (!isEncrypted(stored)) {
      return { id: stored.id, label: stored.label, emoji: stored.emoji, archived: stored.archived };
    }
    if (!key) throw new JournalLockedError();
    return {
      id: stored.id,
      archived: stored.archived,
      ...(await decryptMood(key, stored.encrypted)),
    };
  }

  private requireMe(): Me {
    const me = this.session.me.get();
    if (!me) throw new Error('Not signed in.');
    return me;
  }

  private privateKey(): CryptoKey {
    const me = this.session.me.get();
    if (!me?.journal.encrypted || me.journal.turningOff) throw new JournalLockedError();
    return this.requireKey();
  }

  private requireKey(): CryptoKey {
    if (!this.key) throw new JournalLockedError();
    return this.key;
  }

  /** Keeps a copy of `raw` (the key just set) for a device link; the caller wipes its own. */
  private holdRaw(userId: string, keyId: string, raw: Bytes): void {
    this.dropRaw();
    this.raw = { userId, keyId, bytes: raw.slice() };
  }

  private dropRaw(): void {
    this.raw?.bytes.fill(0);
    this.raw = null;
  }

  private holdRewrap(hold: {
    userId: string;
    raw: Bytes;
    version: number;
    recovery: JournalKey['recovery'];
  }): void {
    this.dropRewrap();
    this.rewrap = { ...hold, timer: setTimeout(() => this.dropRewrap(), rewrapMs) };
  }

  private dropRewrap(): void {
    if (!this.rewrap) return;
    clearTimeout(this.rewrap.timer);
    this.rewrap.raw.fill(0);
    this.rewrap = null;
  }

  private bump(): void {
    this.changed.update((n) => n + 1);
  }
}
