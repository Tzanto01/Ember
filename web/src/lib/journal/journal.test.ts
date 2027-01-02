import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api-client';
import { AuthService } from '../auth';
import { DeviceStore, isDayEdit } from '../device-store';
import { legacyId } from '../ids';
import { Http } from '../http';
import type { EncryptedBlob, Habit, JournalKey, Me, StoredDayNote, StoredHabitNote, StoredMood } from '../models';
import type { SecureStore } from '../native/token-store';
import type { JournalRecords } from '../document/types';
import type { HelpItem, StoredHelps } from '../helps/types';
import { OfflineQueue } from '../offline-queue';
import {
  type FakeCall,
  type FetchMock,
  habit,
  me as baseMe,
  memorySecureStore,
  mockFetch,
  uid,
} from '@/test/test-support';
import {
  decryptHabitNote,
  decryptNote,
  decryptPillSlots,
  encryptNote,
  fromBase64,
  importJournalKey,
  toBase64,
  unwrapWithPassphrase,
} from './crypto';
import { type JournalOptions, JournalService } from './journal';
import { Keyring } from './keyring';
import { suggestPassphrase, WeakPassphraseError } from './passphrase';
import { newLinkKeyPair } from './link';
import {
  JournalLockedError,
  LinkCodeError,
  LinkGoneError,
  LinkKeyError,
  type LinkReceiver,
  LinkTakenError,
  LinkUnavailableError,
  WrongSecretError,
} from './types';

interface HabitBody {
  pillSlots?: { name: string; note: string; time?: string | null }[];
  pillSlotText?: EncryptedBlob | null;
  pillSlotsWas?: { name?: string; note?: string }[];
}

/** The server drops trailing slots with no name, no note and no time (`PictureRules.NormalizePillSlots`). */
function normalizeSlots<T extends { name: string; note: string; time?: string | null }>(slots: T[]): T[] {
  let end = slots.length;
  while (end > 0 && !slots[end - 1]!.name && !slots[end - 1]!.note && !slots[end - 1]!.time) end--;
  return slots.slice(0, end);
}

const holdsText = (slots: readonly { name: string; note: string }[]) => slots.some((s) => s.name || s.note);
const blankText = <T extends { name: string; note: string }>(slots: readonly T[]) => slots.map((s) => ({ ...s, name: '', note: '' }));

const iterations = 1000;
const passphrase = 'quiet harbour lantern';
const loginPassword = 'login-pw-synthetic';

/** An in-memory API for the journal endpoints, answering every request `mockFetch` sees. */
class FakeServer {
  me: Me = { ...baseMe };
  notes = new Map<string, StoredDayNote>();
  /** Habit notes by `<habitId>|<date>`. */
  habitNotes = new Map<string, StoredHabitNote>();
  habits: Habit[] = [habit];
  /** How many seal requests answer 409 before one may succeed. */
  sealConflicts = 0;
  sealCalls = 0;
  moods = new Map<string, StoredMood>();
  key: JournalKey | null = null;
  turningOff = false;
  helps: StoredHelps | null = null;
  /** How many helps writes answer 409 before one may succeed. */
  helpsConflicts = 0;
  dayEdits = 0;
  links = new Map<
    string,
    {
      expiresAt: string;
      offer: { publicKey: string } | null;
      reveal: { publicKey: string } | null;
      key: { iv: string; ct: string } | null;
    }
  >();
  /** How many device link reads fail the way a lost network does. */
  failLinkReads = 0;
  /** How many reveals answer 503. */
  failReveals = 0;
  /** How many sent keys are stored but their answer is lost on the way back. */
  loseKeyAnswers = 0;
  private nextLink = 0;
  private nextMood = 100;
  private timer: ReturnType<typeof setInterval>;

  constructor(mock: FetchMock) {
    this.timer = setInterval(() => {
      for (const call of mock.pending.splice(0)) this.handle(call);
    }, 1);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  addMood(mood: StoredMood): void {
    this.moods.set(mood.id, mood);
  }

  private left(encrypted: boolean): number {
    if (!this.key) return 0;
    const all = [...this.notes.values(), ...this.moods.values(), ...this.habitNotes.values()];
    const pills = this.habits.filter((h) => (encrypted ? !!h.pillSlotText : !h.pillSlotText && holdsText(h.pillSlots)));
    const helps = this.helps && !!this.helps.encrypted === encrypted ? 1 : 0;
    return all.filter((v) => 'encrypted' in v === encrypted).length + pills.length + helps;
  }

  /** `PUT /api/me/helps` with the v1.46 form rules. */
  private putHelps(call: FakeCall, body: { encrypted?: string; items?: HelpItem[]; version: number }): void {
    const keyOn = !!this.key && !this.turningOff;
    if (body.encrypted && !keyOn) return call.respond(409, { type: 'conflict' });
    if (body.items && keyOn) return call.respond(400, { type: 'validation' });
    if (this.helpsConflicts-- > 0 || body.version !== (this.helps?.version ?? 0))
      return call.respond(409, { type: 'conflict' });
    const version = body.version + 1;
    this.helps = { encrypted: body.encrypted ?? null, items: body.items ?? null, version };
    call.respond(200, { version });
  }

  /** `POST .../pill-slot-text` and `PATCH /api/habits/{id}` with the server's pill slot text rules (contract "Private mode v1.43"). */
  private writeHabit(call: FakeCall, id: string, sealing: boolean, body: HabitBody): void {
    const index = this.habits.findIndex((h) => h.id === id);
    if (index < 0) return call.respond(404);
    const current = this.habits[index]!;
    const keyOn = !!this.key && !this.turningOff;
    if (sealing) {
      const was = (body.pillSlotsWas ?? []).map((s) => [s.name ?? '', s.note ?? '']);
      const stored = current.pillSlots.map((s) => [s.name, s.note]);
      const same = Array.from({ length: Math.max(was.length, stored.length) }, (_, i) =>
        JSON.stringify(was[i] ?? ['', '']) === JSON.stringify(stored[i] ?? ['', '']),
      ).every(Boolean);
      this.sealCalls++;
      if (!keyOn || current.pillSlotText || !holdsText(current.pillSlots) || !same || this.sealConflicts-- > 0)
        return call.respond(409, { type: 'conflict' });
      this.habits[index] = { ...current, pillSlots: blankText(current.pillSlots), pillSlotText: body.pillSlotText! };
      return call.respond(200, { ...this.habits[index], pillSlots: normalizeSlots(this.habits[index]!.pillSlots) });
    }
    const sent = body.pillSlots;
    const next = { ...current };
    if (sent) {
      const changesText = sent.some((s, i) => (s.name || s.note) && (s.name !== current.pillSlots[i]?.name || s.note !== current.pillSlots[i]?.note));
      if (keyOn && changesText) return call.respond(400, { type: 'validation' });
      const keep = keyOn && body.pillSlotText === undefined;
      next.pillSlots = normalizeSlots(
        sent.map((s, i) => ({
          name: keep ? s.name || current.pillSlots[i]?.name || '' : s.name,
          note: keep ? s.note || current.pillSlots[i]?.note || '' : s.note,
          time: s.time ?? null,
        })),
      );
    }
    if (body.pillSlotText !== undefined) next.pillSlotText = body.pillSlotText;
    if (next.pillSlotText && holdsText(next.pillSlots)) return call.respond(400, { type: 'validation' });
    this.habits[index] = next;
    call.respond(200, next);
  }

  private handle(call: FakeCall): void {
    const url = new URL(call.url, 'http://ember.test');
    const path = url.pathname;
    const body = (call.body ?? {}) as {
      id?: unknown;
      encrypted?: unknown;
      label?: unknown;
      emoji?: unknown;
      password?: unknown;
      ifVersion?: unknown;
      passphrase?: JournalKey['passphrase'];
      recovery?: JournalKey['recovery'];
      discardEncrypted?: boolean;
      text?: unknown;
      mood?: unknown;
    };
    const route = `${call.method} ${path}`;
    const plainWrite =
      /^(PUT \/api\/day-notes\/|PUT \/api\/habits\/[0-9a-f-]{36}\/notes\/|POST \/api\/moods|PATCH \/api\/moods\/)/.test(route) &&
      ('text' in body || 'mood' in body || 'label' in body);
    if (plainWrite && this.key && !this.turningOff)
      return call.respond(400, { type: 'validation' });
    if (route === 'GET /api/me') {
      return call.respond(200, {
        ...this.me,
        journal: {
          encrypted: !!this.key,
          turningOff: this.turningOff,
          plaintextLeft: this.left(false),
          encryptedLeft: this.left(true),
        },
      });
    }
    if (route === 'GET /api/habits')
      return call.respond(200, this.habits.map((h) => ({ ...h, pillSlots: normalizeSlots(h.pillSlots) })));
    const habitWrite = /^\/api\/habits\/([0-9a-f-]{36})(\/pill-slot-text)?$/.exec(path);
    if (habitWrite && (call.method === 'PATCH' || (call.method === 'POST' && habitWrite[2])))
      return this.writeHabit(call, habitWrite[1]!, !!habitWrite[2], call.body as HabitBody);
    if (route === 'POST /api/habits') {
      const sent = call.body as HabitBody & { id: string };
      if (this.key && !this.turningOff && sent.pillSlots?.some((s) => s.name || s.note))
        return call.respond(400, { type: 'validation' });
      const created = { ...habit, id: sent.id, picture: 'pills' as const, pillSlots: normalizeSlots((sent.pillSlots ?? []).map((s) => ({ ...s, time: s.time ?? null }))), pillSlotText: sent.pillSlotText ?? null };
      this.habits.push(created);
      return call.respond(201, created);
    }
    if (route.startsWith(`PUT /api/habits/${uid(1)}/days/`)) {
      this.dayEdits++;
      return call.respond(200, habit);
    }
    if (body.text === 'Refused by the server.') return call.respond(400, { type: 'validation' });
    if (route === 'GET /api/day-notes') {
      const from = url.searchParams.get('from')!;
      const to = url.searchParams.get('to')!;
      const notes = [...this.notes.values()]
        .filter((n) => n.date >= from && n.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date));
      return call.respond(200, notes);
    }
    if (route === 'GET /api/habit-notes') {
      const from = url.searchParams.get('from')!;
      const to = url.searchParams.get('to')!;
      const habitId = url.searchParams.get('habitId');
      const notes = [...this.habitNotes.values()]
        .filter((n) => n.date >= from && n.date <= to && (habitId === null || n.habitId === habitId))
        .sort((a, b) => a.date.localeCompare(b.date));
      return call.respond(200, notes);
    }
    const habitNote = /^\/api\/habits\/([0-9a-f-]{36})\/notes\/(.+)$/.exec(path);
    if (habitNote && call.method === 'PUT') {
      const stored = { habitId: habitNote[1], date: habitNote[2], ...body } as StoredHabitNote;
      this.habitNotes.set(`${habitNote[1]}|${habitNote[2]}`, stored);
      return call.respond(200, stored);
    }
    if (habitNote && call.method === 'DELETE') {
      this.habitNotes.delete(`${habitNote[1]}|${habitNote[2]}`);
      return call.respond(204);
    }
    const note = /^\/api\/day-notes\/(.+)$/.exec(path);
    if (note && call.method === 'PUT') {
      const stored = { date: note[1], ...body } as StoredDayNote;
      this.notes.set(note[1], stored);
      return call.respond(200, stored);
    }
    if (note && call.method === 'DELETE') {
      this.notes.delete(note[1]);
      return call.respond(204);
    }
    if (route === 'GET /api/moods') return call.respond(200, [...this.moods.values()]);
    if (route === 'POST /api/moods') {
      const existing = typeof body.id === 'string' ? this.moods.get(body.id) : undefined;
      if (existing) return call.respond(201, existing);
      const stored = { id: uid(this.nextMood++), archived: false, ...body } as StoredMood;
      this.moods.set(stored.id, stored);
      return call.respond(201, stored);
    }
    const mood = /^\/api\/moods\/([0-9a-f-]{36})$/.exec(path);
    if (mood && call.method === 'PATCH') {
      const id = mood[1]!;
      const current = this.moods.get(id)!;
      const next: { encrypted?: unknown; label?: unknown; emoji?: unknown } = {
        ...current,
        ...body,
      };
      if (body.encrypted) {
        delete next.label;
        delete next.emoji;
      } else if ('label' in body) {
        delete next.encrypted;
      }
      this.moods.set(id, next as unknown as StoredMood);
      return call.respond(200, next);
    }
    if (route === 'GET /api/me/helps') {
      return this.helps ? call.respond(200, this.helps) : call.respond(404);
    }
    if (route === 'PUT /api/me/helps')
      return this.putHelps(call, call.body as { encrypted?: string; items?: HelpItem[]; version: number });
    if (route === 'GET /api/me/journal-key') {
      if (!this.key) return call.respond(404);
      return call.respond(200, this.turningOff ? { ...this.key, turningOff: true } : this.key);
    }
    if (route === 'POST /api/me/journal-key/turn-off') {
      if (this.me.hasPassword && body.password !== loginPassword)
        return call.respond(400, { type: 'validation' });
      this.turningOff = !!this.key;
      return this.key ? call.respond(200) : call.respond(404);
    }
    if (route === 'PUT /api/me/journal-key') {
      if (this.me.hasPassword && body.password !== loginPassword)
        return call.respond(400, { type: 'validation' });
      if (this.key && body.ifVersion !== this.key.version)
        return call.respond(409, { type: 'conflict' });
      this.key = {
        version: (this.key?.version ?? 0) + 1,
        turningOff: false,
        passphrase: body.passphrase!,
        recovery: body.recovery!,
      };
      return call.respond(200, this.key);
    }
    if (route === 'DELETE /api/me/journal-key') {
      const encrypted = (v: object) => 'encrypted' in v;
      const sealedHabits = this.habits.some((h) => h.pillSlotText);
      if (body.discardEncrypted) {
        this.habits = this.habits.map((h) => ({ ...h, pillSlotText: null }));
        for (const [date, n] of this.notes) if (encrypted(n)) this.notes.delete(date);
        for (const [key, n] of this.habitNotes) if (encrypted(n)) this.habitNotes.delete(key);
        for (const [id, m] of this.moods) if (encrypted(m)) this.moods.delete(id);
        if (this.helps?.encrypted) this.helps = null;
      } else if (
        sealedHabits ||
        !!this.helps?.encrypted ||
        [...this.notes.values(), ...this.moods.values(), ...this.habitNotes.values()].some(encrypted)
      ) {
        return call.respond(409, { type: 'conflict' });
      }
      this.key = null;
      this.turningOff = false;
      return call.respond(204);
    }
    if (path.startsWith('/api/me/journal-link')) return this.link(call, path);
    call.respond(404);
  }

  /** The device link relay (contract "Device link v1.49"), without sessions: every device sees `key`. */
  private link(call: FakeCall, path: string): void {
    if (call.method === 'POST' && path === '/api/me/journal-link') {
      if (!this.key) return call.respond(404);
      const id = toBase64(new Uint8Array(16).fill(++this.nextLink)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      this.links.set(id, { expiresAt: '2026-11-01T12:05:00Z', offer: null, reveal: null, key: null });
      return call.respond(201, { id, expiresAt: '2026-11-01T12:05:00Z' });
    }
    const [, id, action] = /^\/api\/me\/journal-link\/([^/]+)(?:\/(offer|reveal|key))?$/.exec(path) ?? [];
    const link = id ? this.links.get(decodeURIComponent(id)) : undefined;
    if (call.method === 'GET' && this.failLinkReads > 0) {
      this.failLinkReads--;
      return call.fail();
    }
    if (!link) return call.respond(404);
    if (call.method === 'GET' && !action) return call.respond(200, link);
    if (call.method === 'DELETE' && !action) {
      this.links.delete(decodeURIComponent(id!));
      return call.respond(204);
    }
    if (call.method === 'POST' && action === 'offer') {
      if (link.offer) return call.respond(409, { type: 'conflict' });
      link.offer = { publicKey: (call.body as { publicKey: string }).publicKey };
      return call.respond(200, link);
    }
    if (call.method === 'POST' && action === 'reveal') {
      if (this.failReveals-- > 0) return call.respond(503);
      if (!link.offer || link.reveal) return call.respond(409, { type: 'conflict' });
      link.reveal = { publicKey: (call.body as { publicKey: string }).publicKey };
      return call.respond(200, link);
    }
    if (call.method === 'POST' && action === 'key') {
      if (!link.reveal || link.key) return call.respond(409, { type: 'conflict' });
      link.key = call.body as { iv: string; ct: string };
      if (this.loseKeyAnswers-- > 0) return call.fail();
      return call.respond(200, link);
    }
    call.respond(404);
  }
}

describe('JournalService', () => {
  let mock: FetchMock;
  let server: FakeServer;

  beforeEach(() => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mock = mockFetch();
    server = new FakeServer(mock);
  });

  afterEach(() => {
    server.stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** One device signed in as the server's user; `secure` makes it a native build. */
  async function device(secure: SecureStore | null = null, options: JournalOptions = { passphraseCheck: async () => undefined }) {
    const http = new Http({ native: false, apiBase: '' });
    const queue = new OfflineQueue(new DeviceStore());
    const api = new ApiClient(http, queue);
    const auth = new AuthService(api, queue, null, null);
    const journal = new JournalService(api, auth, new Keyring(secure), { iterations, ...options });
    auth.journal = journal;
    queue.resealNote = (edit) => journal.resealNote(edit);
    journal.onDroppedNote = (note) => queue.droppedNotes.update((notes) => [...notes, note]);
    http.session = auth;
    await auth.loadMe(true);
    queue.userId.set(baseMe.id);
    await journal.restore();
    const replay = () =>
      queue.replay(baseMe.id, (edit) =>
        isDayEdit(edit) ? api.sendDayEdit(edit, baseMe.id) : api.sendNoteEdit(edit, baseMe.id),
      );
    api.habitCodec = journal;
    return { api, auth, journal, queue, replay };
  }

  async function rawKey(): Promise<string> {
    return toBase64(await unwrapWithPassphrase(server.key!.passphrase, passphrase, iterations));
  }

  it('enables with the login password, encrypts what was there, and never sends a secret or the raw key', async () => {
    server.notes.set('2026-10-30', {
      date: '2026-10-30',
      text: 'First walk in weeks.',
      mood: 'good',
    });
    server.notes.set('2025-03-02', { date: '2025-03-02', text: 'Snow day.', mood: null });
    server.addMood({ id: uid(7), label: 'Cosy', emoji: null, archived: false });
    const { journal } = await device();

    const { recoveryCode } = await journal.enable(passphrase, false, loginPassword);

    const put = mock.all.filter((c) => c.method === 'PUT' && c.url === '/api/me/journal-key');
    expect(put).toHaveLength(1);
    expect(put[0].body).toMatchObject({ password: loginPassword });
    expect(journal.state.get()).toBe('unlocked');
    expect(
      [...server.notes.values(), ...server.moods.values()].every((v) => 'encrypted' in v),
    ).toBe(true);
    expect(await journal.notes('2025-01-01', '2025-12-31')).toEqual({
      notes: [{ date: '2025-03-02', text: 'Snow day.', mood: null }],
      hidden: 0,
    });
    expect(await journal.moods()).toEqual([{ id: uid(7), label: 'Cosy', emoji: null, archived: false }]);

    const raw = await rawKey();
    const sent = JSON.stringify(mock.all.map((c) => [c.url, c.body]));
    for (const secret of [passphrase, recoveryCode, recoveryCode.replace(/-/g, ''), raw]) {
      expect(sent).not.toContain(secret);
    }
    expect(fromBase64(raw)).toHaveLength(32);
  });

  it('finishes an interrupted switch on unlock while plaintext is left, across 366-day windows', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    server.notes.set('2026-10-01', {
      date: '2026-10-01',
      text: 'Written before the switch.',
      mood: null,
    });
    server.notes.set('2024-06-15', { date: '2024-06-15', text: 'Older still.', mood: 'okay' });
    server.addMood({ id: uid(3), label: 'Foggy', emoji: null, archived: true });

    const { journal } = await device();
    expect(journal.state.get()).toBe('locked');
    await journal.unlock({ passphrase }, false);

    await vi.waitFor(() => {
      for (const note of server.notes.values()) expect(note).toHaveProperty('encrypted');
      expect(server.moods.get(uid(3))).toMatchObject({ archived: true, encrypted: expect.anything() });
    });
    await journal.finishMigration();
    expect(server.key!.version).toBe(1);
    expect((await journal.notes('2024-06-01', '2024-06-30')).notes).toEqual([
      { date: '2024-06-15', text: 'Older still.', mood: 'okay' },
    ]);
  });

  it("encrypts plaintext habit notes per habit across 366-day windows when the journal goes private, and the decrypted export lists them", async () => {
    server.habits = [{ ...habit, startDate: '2024-05-01' }];
    server.habitNotes.set(`${uid(1)}|2026-10-31`, { habitId: uid(1), date: '2026-10-31', text: 'Felt heavy, went anyway.' });
    server.habitNotes.set(`${uid(1)}|2025-02-03`, { habitId: uid(1), date: '2025-02-03', text: 'First snow walk.' });
    const { journal } = await device();

    await journal.enable(passphrase, false, loginPassword);

    expect([...server.habitNotes.values()].every((n) => 'encrypted' in n)).toBe(true);
    const key = await importJournalKey(fromBase64(await rawKey()));
    const stored = server.habitNotes.get(`${uid(1)}|2025-02-03`) as { encrypted: EncryptedBlob };
    expect(await decryptHabitNote(key, '2025-02-03', stored.encrypted)).toEqual({ text: 'First snow walk.' });
    const reads = mock.all.filter((c) => c.url.startsWith('/api/habit-notes?')).map((c) => c.url);
    expect(reads.every((url) => url.includes(`habitId=${uid(1)}`))).toBe(true);
    expect(reads.length).toBeGreaterThan(1);

    const file = JSON.parse(await (await journal.exportDecrypted()).blob.text()) as { habitNotes: unknown };
    expect(file.habitNotes).toEqual([
      { habitId: uid(1), habitName: 'Walk', date: '2025-02-03', text: 'First snow walk.' },
      { habitId: uid(1), habitName: 'Walk', date: '2026-10-31', text: 'Felt heavy, went anyway.' },
    ]);
  });

  it("encrypts a habit note dated just before the habit's start, as a time zone change can leave one", async () => {
    server.habits = [{ ...habit, startDate: '2026-10-20' }];
    server.habitNotes.set(`${uid(1)}|2026-10-19`, { habitId: uid(1), date: '2026-10-19', text: 'Started late at night.' });
    const { journal } = await device();

    await journal.enable(passphrase, false, loginPassword);

    expect(server.habitNotes.get(`${uid(1)}|2026-10-19`)).toHaveProperty('encrypted');
  });

  it('turns encrypted habit notes back into plaintext when the journal goes plain', async () => {
    const { journal } = await device();
    await journal.enable(passphrase, false, loginPassword);
    await journal.saveHabitNote(uid(1), '2026-10-30', 'Short one, still counts.');
    expect(server.habitNotes.get(`${uid(1)}|2026-10-30`)).toHaveProperty('encrypted');

    await journal.disable(loginPassword);

    expect(server.habitNotes.get(`${uid(1)}|2026-10-30`)).toEqual({
      habitId: uid(1),
      date: '2026-10-30',
      text: 'Short one, still counts.',
    });
    expect(server.key).toBeNull();
  });

  it('saves a habit note as ciphertext bound to its day, hides it while locked, and deletes an emptied one', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    await first.journal.saveHabitNote(uid(1), '2026-10-30', '  Felt easy.  ');
    const put = mock.all.filter((c) => c.method === 'PUT' && c.url === `/api/habits/${uid(1)}/notes/2026-10-30`);
    expect(Object.keys(put[0].body as object)).toEqual(['encrypted']);
    const key = await importJournalKey(fromBase64(await rawKey()));
    const sealed = (server.habitNotes.get(`${uid(1)}|2026-10-30`) as { encrypted: EncryptedBlob }).encrypted;
    await expect(decryptHabitNote(key, '2026-10-29', sealed)).rejects.toThrow();
    await expect(decryptNote(key, '2026-10-30', sealed)).rejects.toThrow();

    const { journal } = await device();
    expect(await journal.habitNotes('2026-10-01', '2026-11-01', uid(1))).toEqual({ notes: [], hidden: 1 });
    await expect(journal.saveHabitNote(uid(1), '2026-10-30', 'Locked')).rejects.toBeInstanceOf(JournalLockedError);
    await journal.unlock({ passphrase }, false);
    expect((await journal.habitNotes('2026-10-01', '2026-11-01', uid(1))).notes).toEqual([
      { habitId: uid(1), date: '2026-10-30', text: 'Felt easy.' },
    ]);

    await journal.saveHabitNote(uid(1), '2026-10-30', '   ');
    expect(mock.all.some((c) => c.method === 'DELETE' && c.url === `/api/habits/${uid(1)}/notes/2026-10-30`)).toBe(true);
    expect(server.habitNotes.size).toBe(0);
  });

  it('refuses a habit note over 280 characters without a request', async () => {
    const { journal } = await device();
    const before = mock.all.length;
    await expect(journal.saveHabitNote(uid(1), '2026-10-30', 'a'.repeat(281))).rejects.toBeInstanceOf(RangeError);
    expect(mock.all.length).toBe(before);
    await journal.saveHabitNote(uid(1), '2026-10-30', 'a'.repeat(280));
    expect(server.habitNotes.get(`${uid(1)}|2026-10-30`)).toMatchObject({ text: 'a'.repeat(280) });
  });

  it('refuses to save while locked, without a request', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    const { journal } = await device();
    const before = mock.all.length;

    await expect(journal.save('2026-11-01', { text: 'Hello', mood: null })).rejects.toBeInstanceOf(
      JournalLockedError,
    );
    expect(mock.all.length).toBe(before);
  });

  it('saves only the ciphertext while private, bound to its day', async () => {
    const { journal } = await device();
    await journal.enable(passphrase, false, loginPassword);

    await journal.save('2026-11-01', {
      text: '  Slept badly,\nstill went for a walk.  ',
      mood: 'meh',
    });

    const put = mock.all.filter((c) => c.method === 'PUT' && c.url === '/api/day-notes/2026-11-01');
    expect(put).toHaveLength(1);
    expect(Object.keys(put[0].body as object)).toEqual(['encrypted']);
    expect(JSON.stringify(put[0].body)).not.toContain('walk');
    const stored = server.notes.get('2026-11-01') as unknown as { encrypted: EncryptedBlob };
    const key = await importJournalKey(fromBase64(await rawKey()));
    expect(await decryptNote(key, '2026-11-01', stored.encrypted)).toEqual({
      text: 'Slept badly,\nstill went for a walk.',
      mood: 'meh',
    });
  });

  it('reads an own mood kept as custom:<int> inside an entry sealed before UUID ids as its derived mood', async () => {
    const { journal } = await device();
    await journal.enable(passphrase, false, loginPassword);
    const key = await importJournalKey(fromBase64(await rawKey()));
    const encrypted = await encryptNote(key, '2026-10-30', { text: 'Sealed long ago.', mood: 'custom:7' });
    server.notes.set('2026-10-30', { date: '2026-10-30', encrypted } as StoredDayNote);

    expect((await journal.notes('2026-10-30', '2026-10-30')).notes).toEqual([
      { date: '2026-10-30', text: 'Sealed long ago.', mood: `custom:${await legacyId('mood', 7)}` },
    ]);
  });

  it('saves an entry still naming an own mood as custom:<int> with its derived mood', async () => {
    const { journal } = await device();

    await journal.save('2026-10-30', { text: 'Held since before.', mood: 'custom:7' });

    expect(server.notes.get('2026-10-30')).toMatchObject({ mood: `custom:${await legacyId('mood', 7)}` });
  });

  it('edits the mood an earlier try stored when a retried add with the same id was changed meanwhile, plain and private', async () => {
    const { journal } = await device();
    const plain = uid(41);
    await journal.addMood({ id: plain, label: 'Calm', emoji: null });

    const retried = await journal.addMood({ id: plain, label: 'Calmer', emoji: '🌿' });

    expect(retried).toMatchObject({ id: plain, label: 'Calmer', emoji: '🌿' });
    expect(server.moods.get(plain)).toMatchObject({ label: 'Calmer', emoji: '🌿' });

    await journal.enable(passphrase, false, loginPassword);
    const sealed = uid(40);
    await journal.addMood({ id: sealed, label: 'Foggy', emoji: null });

    expect(await journal.addMood({ id: sealed, label: 'Misty', emoji: null })).toMatchObject({ label: 'Misty' });
    expect((await journal.moods()).find((m) => m.id === sealed)).toMatchObject({ label: 'Misty' });
  });

  it('shows readable entries and counts one that fails to decrypt as hidden', async () => {
    const { journal } = await device();
    await journal.enable(passphrase, false, loginPassword);
    await journal.save('2026-10-30', { text: 'Readable', mood: null });
    await journal.save('2026-10-31', { text: 'Moved', mood: null });
    const moved = server.notes.get('2026-10-31') as { encrypted: unknown };
    server.notes.set('2026-10-29', {
      date: '2026-10-29',
      encrypted: moved.encrypted,
    } as StoredDayNote);
    server.notes.set('2026-10-28', { date: '2026-10-28', text: 'Plain leftover', mood: null });

    expect(await journal.notes('2026-10-28', '2026-10-30')).toEqual({
      notes: [
        { date: '2026-10-28', text: 'Plain leftover', mood: null },
        { date: '2026-10-30', text: 'Readable', mood: null },
      ],
      hidden: 1,
    });
  });

  it('reads no ciphertext with a key left in memory once the server says Private mode is off', async () => {
    const { auth, journal } = await device();
    await journal.enable(passphrase, false, loginPassword);
    await journal.save('2026-10-30', { text: 'Sealed', mood: null });
    server.key = null;
    await auth.loadMe(true);

    expect(journal.state.get()).toBe('off');
    expect(await journal.notes('2026-10-30', '2026-10-30')).toEqual({ notes: [], hidden: 1 });
  });

  it('rejects a wrong passphrase and stays locked', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    const { journal } = await device();

    await expect(
      journal.unlock({ passphrase: 'quiet harbor lantern' }, true),
    ).rejects.toBeInstanceOf(WrongSecretError);
    expect(journal.state.get()).toBe('locked');
  });

  it('remembers the key in IndexedDB only when asked, and forget() removes it', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);

    const once = await device();
    await once.journal.unlock({ passphrase }, false);
    expect(await new Keyring(null).get(baseMe.id)).toBeNull();
    expect((await device()).journal.state.get()).toBe('locked');

    const remembered = await device();
    await remembered.journal.unlock({ passphrase }, true);
    const stored = await new Keyring(null).get(baseMe.id);
    expect(stored?.key.extractable).toBe(false);
    expect((await device()).journal.state.get()).toBe('unlocked');

    await remembered.journal.forget();
    expect(remembered.journal.state.get()).toBe('locked');
    expect(await new Keyring(null).get(baseMe.id)).toBeNull();
    await remembered.journal.finishMigration();
  });

  it('in the native build keeps the raw key in secure storage only when asked, and forget() removes it', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    const { secure, store } = memorySecureStore();

    const once = await device(store);
    await once.journal.unlock({ passphrase }, false);
    expect(secure.size).toBe(0);

    await once.journal.unlock({ passphrase }, true);
    expect(JSON.parse(secure.get('ember.journalKey')!)).toMatchObject({
      userId: baseMe.id,
      key: await rawKey(),
    });
    expect((await device(store)).journal.state.get()).toBe('unlocked');

    await once.journal.forget();
    expect(secure.size).toBe(0);
  });

  it.each([
    ['web', () => null],
    ['native', () => memorySecureStore().store],
  ])('never uses a key remembered for another user (%s)', async (_, makeStore) => {
    const store = makeStore();
    const first = await device(store);
    await first.journal.enable(passphrase, true, loginPassword);
    expect((await device(store)).journal.state.get()).toBe('unlocked');

    server.me = { ...baseMe, id: 'u2' };
    const other = await device(store);

    expect(other.journal.state.get()).toBe('locked');
    await expect(
      other.journal.save('2026-11-01', { text: 'Hi', mood: null }),
    ).rejects.toBeInstanceOf(JournalLockedError);
  });

  it('forgets a remembered key once the journal key on the server was replaced', async () => {
    const first = await device();
    await first.journal.enable(passphrase, true, loginPassword);
    const replaced = server.key!;
    server.key = {
      version: replaced.version + 1,
      turningOff: false,
      passphrase: replaced.passphrase,
      recovery: { ...replaced.recovery, salt: toBase64(new Uint8Array(16).fill(7)) },
    };

    const { journal } = await device();

    expect(journal.state.get()).toBe('locked');
    expect(await new Keyring(null).get(baseMe.id)).toBeNull();
  });

  it('after a recovery code sets a new passphrase with ifVersion and keeps the recovery part', async () => {
    const first = await device();
    const { recoveryCode } = await first.journal.enable(passphrase, false, loginPassword);
    const recovery = server.key!.recovery;
    const { journal } = await device();

    const result = await journal.unlock({ recoveryCode: recoveryCode.toLowerCase() }, false);
    expect(result).toEqual({ needsNewPassphrase: true });
    await journal.setPassphrase('new lantern words', loginPassword);

    const put = mock.all
      .filter((c) => c.method === 'PUT' && c.url === '/api/me/journal-key')
      .at(-1)!;
    expect(put.body).toMatchObject({ ifVersion: 1, recovery, password: loginPassword });
    const fresh = await device();
    await fresh.journal.unlock({ passphrase: 'new lantern words' }, false);
    expect(fresh.journal.state.get()).toBe('unlocked');
    await journal.finishMigration();
  });

  it('turns the journal back to plain: re-uploads every entry and mood as plaintext, then deletes the key', async () => {
    server.addMood({ id: uid(2), label: 'Bright', emoji: null, archived: false });
    const { journal } = await device();
    await journal.enable(passphrase, true, loginPassword);
    await journal.save('2026-10-31', { text: 'Pumpkin soup.', mood: `custom:${uid(2)}` });
    await journal.save('2025-01-04', { text: 'Long ago.', mood: null });

    await journal.disable(loginPassword);

    const turnOff = mock.all.findIndex((c) => c.url === '/api/me/journal-key/turn-off');
    expect(mock.all[turnOff]).toMatchObject({ method: 'POST', body: { password: loginPassword } });
    const deleteIndex = mock.all.findIndex(
      (c) => c.method === 'DELETE' && c.url === '/api/me/journal-key',
    );
    const plainPuts = mock.all
      .map((c, i) => ({ c, i }))
      .filter(
        ({ c }) =>
          c.method === 'PUT' &&
          c.url.startsWith('/api/day-notes/') &&
          !('encrypted' in (c.body as object)),
      );
    expect(plainPuts.map(({ c }) => c.url).sort()).toEqual([
      '/api/day-notes/2025-01-04',
      '/api/day-notes/2026-10-31',
    ]);
    expect(plainPuts.every(({ i }) => turnOff < i && i < deleteIndex)).toBe(true);
    expect(mock.all[deleteIndex].body).toEqual({
      password: loginPassword,
      discardEncrypted: false,
    });
    expect(server.key).toBeNull();
    expect(server.notes.get('2026-10-31')).toEqual({
      date: '2026-10-31',
      text: 'Pumpkin soup.',
      mood: `custom:${uid(2)}`,
    });
    expect(server.moods.get(uid(2))).toEqual({ id: uid(2), label: 'Bright', emoji: null, archived: false });
    expect(journal.state.get()).toBe('off');
    expect(await new Keyring(null).get(baseMe.id)).toBeNull();
  });

  it('writes plaintext while turning off, even locked, and another device finishes the switch-off only when asked', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    await first.journal.save('2026-10-31', { text: 'Encrypted once.', mood: null });
    await first.journal.addMood({ label: 'Calm', emoji: null });
    server.turningOff = true;

    const { journal } = await device();
    expect(journal.state.get()).toBe('locked');
    expect(journal.turningOff.get()).toBe(true);
    await journal.save('2026-11-01', { text: 'Written mid-switch.', mood: null });
    expect(server.notes.get('2026-11-01')).toEqual({
      date: '2026-11-01',
      text: 'Written mid-switch.',
      mood: null,
    });

    await journal.unlock({ passphrase }, false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.notes.get('2026-10-31')).toHaveProperty('encrypted');
    const mood = await journal.addMood({ label: 'Bright', emoji: null });
    expect(server.moods.get(mood.id)).toMatchObject({ label: 'Bright' });

    await journal.disable(loginPassword);
    expect([...server.notes.values(), ...server.moods.values()].some((v) => 'encrypted' in v)).toBe(
      false,
    );
    expect(server.notes.get('2026-10-31')).toMatchObject({ text: 'Encrypted once.' });
    expect(mock.all.filter((c) => c.url === '/api/me/journal-key/turn-off')).toHaveLength(0);
    expect(server.key).toBeNull();
    expect(journal.state.get()).toBe('off');
    expect(journal.turningOff.get()).toBe(false);
  });

  it('puts the "What helps me" list into the decrypted export, and an empty list when there is none', async () => {
    const { journal } = await device();
    await journal.enable(passphrase, false, loginPassword);
    server.notes.set('2026-10-30', { date: '2026-10-30', text: 'ignored', mood: null });
    expect(JSON.parse(await (await journal.exportDecrypted()).blob.text()).helps).toEqual([]);

    const items = [
      { id: 'a', text: 'Cold water', addedAt: '2026-11-01T10:00:00.000Z' },
      { id: 'b', text: 'Slow breathing', practiceId: 'paced-breathing', addedAt: '2026-11-01T10:01:00.000Z' },
    ];
    server.helps = { encrypted: await journal.sealHelps({ v: 1, items }), items: null, version: 1 };

    const file = JSON.parse(await (await journal.exportDecrypted()).blob.text());
    expect(file.helps).toEqual(items);
    expect(file.entries).toHaveLength(1);
    expect(server.helps.encrypted).not.toContain('Cold water');
  });

  it('names the export by the date on the calendar, also while the day before has not ended yet', async () => {
    const { auth, journal } = await device();
    auth.setMe({ ...auth.me.get()!, timezone: 'Europe/Berlin', dayEndHour: 10, localToday: '2026-10-31' });
    vi.useFakeTimers({ now: new Date('2026-11-01T01:00:00Z'), toFake: ['Date'] });

    const { fileName } = await journal.exportDecrypted().finally(() => vi.useRealTimers());

    expect(fileName).toBe('ember-journal-2026-11-01.json');
  });

  it('exports the plaintext list with the plain journal, and an empty one when there is none', async () => {
    const { journal } = await device();
    expect(JSON.parse(await (await journal.exportDecrypted()).blob.text()).helps).toEqual([]);

    const items = [{ id: 'a', text: 'Cold water', addedAt: '2026-11-01T10:00:00.000Z' }];
    server.helps = { encrypted: null, items, version: 1 };
    expect(JSON.parse(await (await journal.exportDecrypted()).blob.text()).helps).toEqual(items);
  });

  describe('the "What helps me" list across Private mode', () => {
    const items = [
      { id: 'a', text: 'Cold water', addedAt: '2026-11-01T10:00:00.000Z' },
      { id: 'b', text: 'Slow breathing', practiceId: 'paced-breathing', addedAt: '2026-11-01T10:01:00.000Z' },
    ];
    const helpsPuts = () => mock.all.filter((c) => c.method === 'PUT' && c.url === '/api/me/helps');

    it('seals a plaintext list when Private mode turns on, with the version it read', async () => {
      server.helps = { encrypted: null, items, version: 4 };
      const { journal } = await device();

      await journal.enable(passphrase, false, loginPassword);

      expect(helpsPuts().map((c) => c.body)).toEqual([{ encrypted: expect.any(String), version: 4 }]);
      expect(server.helps).toMatchObject({ items: null, version: 5 });
      expect(server.helps!.encrypted).not.toContain('Cold water');
      expect((await journal.openHelps(server.helps!.encrypted!)).items).toEqual(items);
    });

    it('seals it again after a 409 once, and lets the rest migrate when it keeps conflicting', async () => {
      server.helps = { encrypted: null, items, version: 1 };
      server.helpsConflicts = 1;
      const first = await device();
      await first.journal.enable(passphrase, false, loginPassword);
      expect(helpsPuts()).toHaveLength(2);
      expect(server.helps).toMatchObject({ items: null, version: 2 });

      await first.journal.disable(loginPassword);
      server.notes.set('2026-10-30', { date: '2026-10-30', text: 'Kept plain.', mood: null });
      server.helpsConflicts = 2;
      mock.all.length = 0;
      await first.journal.enable(passphrase, false, loginPassword);
      expect(helpsPuts()).toHaveLength(2);
      expect(server.helps?.items).toEqual(items);
      expect(server.notes.get('2026-10-30')).toHaveProperty('encrypted');
    });

    it('turning off sends the sealed list back as plaintext items before deleting the key', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      server.helps = { encrypted: await journal.sealHelps({ v: 1, items }), items: null, version: 2 };
      mock.all.length = 0;

      await journal.disable(loginPassword);

      const put = mock.all.findIndex((c) => c.method === 'PUT' && c.url === '/api/me/helps');
      const del = mock.all.findIndex((c) => c.method === 'DELETE' && c.url === '/api/me/journal-key');
      expect(mock.all[put]!.body).toEqual({ items, version: 2 });
      expect(put).toBeLessThan(del);
      expect(server.helps).toEqual({ encrypted: null, items, version: 3 });
      expect(server.key).toBeNull();
    });

    it('sends no plaintext list just because a device sees the journal turning off', async () => {
      const first = await device();
      await first.journal.enable(passphrase, false, loginPassword);
      server.helps = { encrypted: await first.journal.sealHelps({ v: 1, items }), items: null, version: 2 };
      server.turningOff = true;

      const { journal } = await device();
      await journal.unlock({ passphrase }, false);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(helpsPuts()).toHaveLength(0);
      expect(server.helps?.encrypted).toBeTruthy();
    });
  });

  it('reports from memory whether the keyring stored the key on this device', async () => {
    const keyring = new Keyring(null);
    const key = await importJournalKey(new Uint8Array(32));

    await keyring.keep(baseMe.id, { key, keyId: 'k1' }, new Uint8Array(32), false);
    expect(await keyring.get(baseMe.id)).toMatchObject({ remembered: false });
    await keyring.keep(baseMe.id, { key, keyId: 'k1' }, new Uint8Array(32), true);
    expect(await keyring.get(baseMe.id)).toMatchObject({ remembered: true });
  });

  it('tells the settings screen whether this device keeps the key', async () => {
    const first = await device();
    await first.journal.enable(passphrase, false, loginPassword);
    expect(first.journal.remembered.get()).toBe(false);

    const { journal } = await device();
    await journal.unlock({ passphrase }, false);
    expect(journal.remembered.get()).toBe(false);
    await journal.unlock({ passphrase }, true);
    expect(journal.remembered.get()).toBe(true);
    expect((await device()).journal.remembered.get()).toBe(true);

    await journal.forget();
    expect(journal.remembered.get()).toBe(false);
    await journal.finishMigration();
  });

  describe('queued journal edits after the journal changed form', () => {
    it('encrypts a plaintext edit queued before the journal went private, then sends it', async () => {
      const offline = await device();
      await offline.queue.add({
        kind: 'note',
        date: '2026-10-30',
        body: { text: 'Queued while offline.', mood: null },
      });
      await offline.journal.enable(passphrase, false, loginPassword);

      expect(await offline.replay()).toMatchObject({ sent: 1, dropped: 0, remaining: 0 });
      expect(server.notes.get('2026-10-30')).toHaveProperty('encrypted');
      expect((await offline.journal.notes('2026-10-30', '2026-10-30')).notes).toEqual([
        { date: '2026-10-30', text: 'Queued while offline.', mood: null },
      ]);
    });

    it('holds it while locked without blocking later day edits, and saves it after the next unlock', async () => {
      const first = await device();
      await first.journal.enable(passphrase, false, loginPassword);
      const locked = await device();
      await locked.queue.add({
        kind: 'note',
        date: '2026-10-29',
        body: { text: 'Written before it went private.', mood: 'okay' },
      });
      await locked.queue.add({ habitId: uid(1), date: '2026-10-29', completed: true });

      expect(await locked.replay()).toMatchObject({ remaining: 0 });
      expect(server.dayEdits).toBe(1);
      expect(server.notes.has('2026-10-29')).toBe(false);
      expect(locked.queue.pending.get()).toBe(0);
      expect(locked.queue.droppedNotes.get()).toEqual([]);

      await locked.journal.unlock({ passphrase }, false);
      await vi.waitFor(() => expect(server.notes.get('2026-10-29')).toHaveProperty('encrypted'));
      expect((await locked.journal.notes('2026-10-29', '2026-10-29')).notes).toEqual([
        { date: '2026-10-29', text: 'Written before it went private.', mood: 'okay' },
      ]);
      await locked.journal.finishMigration();
    });

    it('forgets held edits with the key on sign-out', async () => {
      const keyring = new Keyring(null);
      await keyring.hold(baseMe.id, { kind: 'note', date: '2026-10-27', body: { text: 'Held' } });
      expect(await new Keyring(null).held(baseMe.id)).toHaveLength(1);
      expect(await new Keyring(null).held('u2')).toEqual([]);

      await keyring.forget();

      expect(await new Keyring(null).held(baseMe.id)).toEqual([]);
    });

    it('drops an edit refused for another reason and lists its text for the notice', async () => {
      const { queue, replay } = await device();
      await queue.add({
        kind: 'note',
        date: '2026-10-28',
        body: { text: 'Refused by the server.', mood: null },
      });
      await queue.add({ habitId: uid(1), date: '2026-10-28', completed: true });

      expect(await replay()).toMatchObject({ sent: 1, dropped: 1, remaining: 0 });
      expect(queue.droppedNotes.get()).toEqual([
        { date: '2026-10-28', text: 'Refused by the server.' },
      ]);
    });
  });

  describe('pill slot text', () => {
    const pillHabit: Habit = {
      ...habit,
      picture: 'pills',
      timesPerDay: 2,
      reminderTimes: ['08:00', '20:00'],
      pillSlots: [
        { name: 'Morning', note: 'With food', time: '08:00' },
        { name: 'Evening', note: '', time: '20:00' },
      ],
    };

    async function slotKey(): Promise<CryptoKey> {
      return importJournalKey(fromBase64(await rawKey()));
    }

    it('seals plaintext slot text when Private mode turns on, keeps the times readable, and reads it back after an unlock', async () => {
      server.habits = [pillHabit];
      const { journal, auth } = await device();

      await journal.enable(passphrase, false, loginPassword);

      const stored = server.habits[0]!;
      expect(stored.pillSlots).toEqual([
        { name: '', note: '', time: '08:00' },
        { name: '', note: '', time: '20:00' },
      ]);
      expect(await decryptPillSlots(await slotKey(), stored.pillSlotText!)).toEqual([
        { name: 'Morning', note: 'With food' },
        { name: 'Evening', note: '' },
      ]);
      const seal = mock.all.find((c) => c.url === `/api/habits/${uid(1)}/pill-slot-text`)!;
      expect(seal.body).toMatchObject({ pillSlotsWas: [{ name: 'Morning', note: 'With food' }, { name: 'Evening', note: '' }] });
      expect(auth.me.get()?.journal.plaintextLeft).toBe(0);

      const other = await device();
      expect((await other.api.listHabits())[0]!.pillSlots.map((s) => s.name)).toEqual(['', '']);
      await other.journal.unlock({ passphrase }, false);
      expect((await other.api.listHabits())[0]!.pillSlots).toEqual(pillHabit.pillSlots);
    });

    it('seals a changed slot list on a habit edit and on a create, so no request carries the text', async () => {
      server.habits = [{ ...pillHabit, pillSlots: [{ name: '', note: '', time: '08:00' }, { name: '', note: '', time: '20:00' }] }];
      const { journal, api } = await device();
      await journal.enable(passphrase, false, loginPassword);
      mock.all.length = 0;

      const edited = await api.updateHabit(uid(1), {
        pillSlots: [{ name: 'Magnesium', note: 'Before bed', time: '08:00' }, { name: '', note: '', time: '20:00' }],
      });
      const created = await api.createHabit({
        name: 'Iron',
        frequency: 'daily',
        picture: 'pills',
        pillSlots: [{ name: 'Iron tablet', note: '', time: null }],
      });

      const sent = JSON.stringify(mock.all.map((c) => c.body));
      expect(sent).not.toContain('Magnesium');
      expect(sent).not.toContain('Before bed');
      expect(sent).not.toContain('Iron tablet');
      expect(edited.pillSlots[0]).toMatchObject({ name: 'Magnesium', note: 'Before bed' });
      expect(created.pillSlots[0]).toMatchObject({ name: 'Iron tablet' });
      const key = await slotKey();
      expect(await decryptPillSlots(key, server.habits[0]!.pillSlotText!)).toEqual([
        { name: 'Magnesium', note: 'Before bed' },
        { name: '', note: '' },
      ]);
      expect(server.habits[1]!.pillSlots.every((s) => !s.name && !s.note)).toBe(true);
    });

    it('keeps the sealed text for an edit that sends blank slots, and removes it only on an explicit null', async () => {
      server.habits = [pillHabit];
      const first = await device();
      await first.journal.enable(passphrase, false, loginPassword);
      const blanks = [{ name: '', note: '', time: '07:00' }, { name: '', note: '', time: '20:00' }];

      const locked = await device();
      await locked.api.listHabits();
      await locked.api.updateHabit(uid(1), { pillSlots: blanks });
      expect(server.habits[0]!.pillSlotText).not.toBeNull();
      expect(server.habits[0]!.pillSlots[0]!.time).toBe('07:00');

      await locked.journal.unlock({ passphrase }, false);
      await locked.api.updateHabit(uid(1), { pillSlots: blanks });
      expect(server.habits[0]!.pillSlotText).not.toBeNull();

      await locked.api.updateHabit(uid(1), { pillSlots: blanks, pillSlotText: null });
      expect(server.habits[0]!.pillSlotText).toBeNull();
    });

    it('refuses to save slot text while locked, without a request', async () => {
      server.habits = [pillHabit];
      const first = await device();
      await first.journal.enable(passphrase, false, loginPassword);
      const { api } = await device();
      const before = mock.all.length;

      await expect(api.updateHabit(uid(1), { pillSlots: pillHabit.pillSlots })).rejects.toBeInstanceOf(JournalLockedError);
      await expect(
        api.createHabit({ name: 'Iron', frequency: 'daily', picture: 'pills', pillSlots: [{ name: 'Iron', note: '' }] }),
      ).rejects.toBeInstanceOf(JournalLockedError);
      expect(mock.all.length).toBe(before);
    });

    it('seals again after a 409 and skips a habit the server keeps refusing, so the next one still migrates', async () => {
      const second: Habit = { ...pillHabit, id: uid(2), name: 'Iron', pillSlots: [{ name: 'Iron', note: '', time: '09:00' }] };
      server.habits = [pillHabit, second];
      server.sealConflicts = 1;
      const { journal } = await device();

      await journal.enable(passphrase, false, loginPassword);

      expect(server.habits.map((h) => !!h.pillSlotText)).toEqual([true, true]);
      expect(server.sealCalls).toBe(3);
    });

    it('does not retry a habit whose seal conflicts twice and finishes the others', async () => {
      const second: Habit = { ...pillHabit, id: uid(2), name: 'Iron', pillSlots: [{ name: 'Iron', note: '', time: '09:00' }] };
      server.habits = [pillHabit, second];
      server.sealConflicts = 2;
      const { journal } = await device();

      await journal.enable(passphrase, false, loginPassword);

      expect(server.habits.map((h) => !!h.pillSlotText)).toEqual([false, true]);
    });

    it('writes the text back as plaintext and drops the sealed text when Private mode goes off', async () => {
      server.habits = [pillHabit];
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      expect(server.habits[0]!.pillSlotText).toBeTruthy();

      await journal.disable(loginPassword);

      expect(server.habits[0]).toMatchObject({ pillSlotText: null, pillSlots: pillHabit.pillSlots });
      expect(server.key).toBeNull();
    });

    it('reads back and restores text on trailing slots that have no time, which the server drops once they are blank', async () => {
      const timeless: Habit = {
        ...pillHabit,
        reminderTimes: [],
        pillSlots: [{ name: 'Iron', note: '', time: null }, { name: 'Zinc', note: 'Evening', time: null }],
      };
      server.habits = [timeless];
      const first = await device();
      await first.journal.enable(passphrase, true, loginPassword);
      expect(server.habits[0]!.pillSlotText).toBeTruthy();

      const { api, journal } = await device();
      await journal.restore();
      expect((await api.listHabits())[0]!.pillSlots).toEqual(timeless.pillSlots);

      await journal.disable(loginPassword);
      expect(server.habits[0]).toMatchObject({ pillSlotText: null, pillSlots: timeless.pillSlots });
    });

    it('keeps text on slots past the check-ins a day, as plain slots do, through a read and turning off', async () => {
      const past: Habit = {
        ...pillHabit,
        timesPerDay: 2,
        reminderTimes: [],
        pillSlots: [
          { name: 'Iron', note: '', time: null },
          { name: 'Zinc', note: '', time: null },
          { name: 'Spare', note: 'Kept', time: null },
        ],
      };
      server.habits = [past];
      const first = await device();
      await first.journal.enable(passphrase, true, loginPassword);

      const { api, journal } = await device();
      await journal.restore();
      expect((await api.listHabits())[0]!.pillSlots).toEqual(past.pillSlots);

      await journal.disable(loginPassword);
      expect(server.habits[0]).toMatchObject({ pillSlotText: null, pillSlots: past.pillSlots });
    });

    it('lists the slot text in the decrypted export', async () => {
      server.habits = [pillHabit, { ...habit, id: uid(2), name: 'Plain' }];
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);

      const file = JSON.parse(await (await journal.exportDecrypted()).blob.text()) as { pillSlots: unknown };

      expect(file.pillSlots).toEqual([
        {
          habitId: uid(1),
          habitName: 'Walk',
          slots: [
            { name: 'Morning', note: 'With food', time: '08:00' },
            { name: 'Evening', note: '', time: '20:00' },
          ],
        },
      ]);
    });

    it('seals the pills habits of a document for an import, and leaves other habits alone', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      const record = (id: string, picture: string | null, pillSlots: { name: string; note: string; time?: string | null }[]) =>
        ({ id, picture, pillSlots, pillSlotText: null }) as unknown as JournalRecords['habits'][number];

      const sealed = await journal.sealRecords({
        moods: [],
        dayNotes: [],
        habitNotes: [],
        habits: [record(uid(1), 'pills', [{ name: 'Morning', note: 'Food', time: '08:00' }]), record(uid(2), null, [])],
      });

      expect(sealed.habits[0]!.pillSlots).toEqual([{ name: '', note: '', time: '08:00' }]);
      expect(await decryptPillSlots(await slotKey(), sealed.habits[0]!.pillSlotText as EncryptedBlob)).toEqual([
        { name: 'Morning', note: 'Food' },
      ]);
      expect(sealed.habits[1]!.pillSlotText).toBeNull();
    });
  });

  describe('the passphrase bar', () => {
    it('refuses a weak new passphrase in enable and setPassphrase before any key is sent, and accepts a strong one', async () => {
      const { journal } = await device(null, {});

      await expect(journal.enable('Summer2026!Summer', false, loginPassword)).rejects.toBeInstanceOf(WeakPassphraseError);
      await expect(journal.enable('short', false, loginPassword)).rejects.toBeInstanceOf(WeakPassphraseError);
      expect(mock.all.some((c) => c.method === 'PUT' && c.url === '/api/me/journal-key')).toBe(false);

      const { recoveryCode } = await journal.enable(await suggestPassphrase(), false, loginPassword);
      expect(recoveryCode).toBeTruthy();
      await expect(journal.setPassphrase('aaaaaaaaaaaaaaaa', loginPassword)).rejects.toBeInstanceOf(WeakPassphraseError);
    });

    it('still lets an old, weaker passphrase unlock', async () => {
      const first = await device();
      await first.journal.enable('old pass', false, loginPassword);

      const { journal } = await device(null, {});
      await journal.unlock({ passphrase: 'old pass' }, false);

      expect(journal.state.get()).toBe('unlocked');
    });
  });

  describe('linking a device', () => {
    /** An unlocked device that wrote one entry, and a second device of the same user, still locked. */
    async function pair() {
      const sender = await device();
      await sender.journal.enable(passphrase, false, loginPassword);
      await sender.journal.save('2026-11-01', { text: 'Written on the phone.', mood: null });
      const receiver = await device();
      return { sender: sender.journal, receiver: receiver.journal };
    }

    const onlyLink = () => [...server.links.values()][0]!;

    it('unlocks the new device only after it confirms the code, with the key that opens what the other device wrote', async () => {
      const { sender, receiver } = await pair();

      const incoming = await receiver.receiveLink();
      expect(await incoming.status()).toEqual({ state: 'waiting' });
      const outgoing = await sender.sendLink(incoming.qrText);
      expect(outgoing.expiresAt).toBe('2026-11-01T12:05:00Z');
      expect(await outgoing.status()).toEqual({ state: 'waiting' });
      await expect(outgoing.confirm()).rejects.toThrow('No check code');
      expect(onlyLink().reveal).toBeNull();
      const shown = await incoming.status();
      expect(shown).toMatchObject({ state: 'code' });
      expect(await outgoing.status()).toEqual(shown);
      expect(onlyLink().key).toBeNull();
      expect(await incoming.accept(true)).toBe('waiting');

      await outgoing.confirm();
      expect(receiver.state.get()).toBe('locked');
      expect(await new Keyring(null).get(baseMe.id)).toBeNull();

      expect(await incoming.accept(true)).toBe('unlocked');
      expect(receiver.state.get()).toBe('unlocked');
      expect(receiver.canLink.get()).toBe(true);
      expect(await receiver.notes('2026-11-01', '2026-11-01')).toEqual({
        notes: [{ date: '2026-11-01', text: 'Written on the phone.', mood: null }],
        hidden: 0,
      });
      expect(await new Keyring(null).get(baseMe.id)).not.toBeNull();
      expect(server.links.size).toBe(0);
      expect(await outgoing.status()).toEqual({ state: 'gone' });
    });

    /** A link where both devices see the check code, ready for `confirm`. */
    async function connected(sender: JournalService, receiver: JournalService) {
      const incoming = await receiver.receiveLink();
      const outgoing = await sender.sendLink(incoming.qrText);
      await incoming.status();
      await outgoing.status();
      return { incoming, outgoing };
    }

    it('refuses a revealed key that does not match the QR code and sends nothing', async () => {
      const { sender, receiver } = await pair();
      const incoming = await receiver.receiveLink();
      const outgoing = await sender.sendLink(incoming.qrText);
      onlyLink().reveal = { publicKey: toBase64((await newLinkKeyPair()).publicKey) };

      await expect(outgoing.status()).rejects.toBeInstanceOf(LinkCodeError);
      await expect(outgoing.confirm()).rejects.toBeInstanceOf(LinkGoneError);
      expect(server.links.size).toBe(0);
      expect(await incoming.status()).toEqual({ state: 'gone' });
      expect(receiver.state.get()).toBe('locked');
    });

    it('ends the link on the new device when the server holds a key it did not reveal', async () => {
      const { sender, receiver } = await pair();
      const incoming = await receiver.receiveLink();
      await sender.sendLink(incoming.qrText);
      onlyLink().reveal = { publicKey: toBase64((await newLinkKeyPair()).publicKey) };

      await expect(incoming.status()).rejects.toBeInstanceOf(LinkCodeError);
      expect(server.links.size).toBe(0);
    });

    it('ends the link when the answer changes after a reveal that failed, and shows no code', async () => {
      const { sender, receiver } = await pair();
      const incoming = await receiver.receiveLink();
      await sender.sendLink(incoming.qrText);
      server.failReveals = 1;

      await expect(incoming.status()).rejects.toMatchObject({ status: 503 });
      expect(server.links.size).toBe(1);
      onlyLink().offer = { publicKey: toBase64((await newLinkKeyPair()).publicKey) };

      await expect(incoming.status()).rejects.toBeInstanceOf(LinkCodeError);
      expect(server.links.size).toBe(0);
      expect(await incoming.status()).toEqual({ state: 'gone' });
    });

    it.each([
      ['the link is cancelled', (incoming: LinkReceiver) => incoming.cancel(), LinkGoneError],
      ['the device forgets the key', (_: LinkReceiver, receiver: JournalService) => receiver.forget(), JournalLockedError],
    ])('keeps nothing when %s while the key is being stored', async (_, interrupt, expected) => {
      const { sender, receiver } = await pair();
      const { incoming, outgoing } = await connected(sender, receiver);
      await outgoing.confirm();
      const keep = Keyring.prototype.keep;
      let reached!: () => void;
      const storing = new Promise<void>((resolve) => (reached = resolve));
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vi.spyOn(Keyring.prototype, 'keep').mockImplementation(async function (this: Keyring, ...args) {
        reached();
        await gate;
        return keep.apply(this, args);
      });

      const accepting = incoming.accept(true);
      await storing;
      await interrupt(incoming, receiver);
      release();

      await expect(accepting).rejects.toBeInstanceOf(expected);
      expect(receiver.state.get()).toBe('locked');
      expect(receiver.canLink.get()).toBe(false);
      expect(receiver.remembered.get()).toBe(false);
      expect(await new Keyring(null).get(baseMe.id)).toBeNull();
    });

    it('treats a resent key as sent when the first send landed but its answer was lost', async () => {
      const { sender, receiver } = await pair();
      const { incoming, outgoing } = await connected(sender, receiver);
      server.loseKeyAnswers = 1;

      await expect(outgoing.confirm()).rejects.toMatchObject({ status: 0 });
      await outgoing.confirm();

      expect(await incoming.accept(false)).toBe('unlocked');
    });

    it('shows the code when two reads raced to reveal the same key', async () => {
      const { sender, receiver } = await pair();
      const incoming = await receiver.receiveLink();
      const outgoing = await sender.sendLink(incoming.qrText);

      const [one, two] = await Promise.all([incoming.status(), incoming.status()]);

      expect(one).toMatchObject({ state: 'code' });
      expect(two).toEqual(one);
      expect(await outgoing.status()).toEqual(one);
    });

    it('stops offering the raw key once Private mode turns off elsewhere', async () => {
      const { auth, journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      const held = (journal as unknown as { raw: { bytes: Uint8Array } }).raw.bytes;
      expect(journal.canLink.get()).toBe(true);

      server.turningOff = true;
      await auth.loadMe(true);

      expect(journal.canLink.get()).toBe(false);
      expect(held.every((byte) => byte === 0)).toBe(true);
    });

    it('stays locked when the link expires or the other device cancels', async () => {
      const { sender, receiver } = await pair();
      const { incoming, outgoing } = await connected(sender, receiver);
      await outgoing.confirm();
      server.links.clear();

      await expect(incoming.accept(false)).rejects.toBeInstanceOf(LinkGoneError);
      expect(await incoming.status()).toEqual({ state: 'gone' });
      expect(receiver.state.get()).toBe('locked');

      const again = await receiver.receiveLink();
      const answer = await sender.sendLink(again.qrText);
      await answer.cancel();
      expect(await again.status()).toEqual({ state: 'gone' });
      await expect(again.accept(false)).rejects.toBeInstanceOf(LinkGoneError);
      await expect(answer.confirm()).rejects.toBeInstanceOf(LinkGoneError);
      expect(receiver.state.get()).toBe('locked');
    });

    it('reports a lost connection as an error to retry, not as a gone link, and unlocks on the next try', async () => {
      const { sender, receiver } = await pair();
      const { incoming, outgoing } = await connected(sender, receiver);
      await outgoing.confirm();

      server.failLinkReads = 2;
      await expect(incoming.status()).rejects.toMatchObject({ status: 0 });
      await expect(incoming.accept(false)).rejects.toMatchObject({ status: 0 });
      expect(receiver.state.get()).toBe('locked');
      expect(server.links.size).toBe(1);

      expect(await incoming.accept(false)).toBe('unlocked');
    });

    it('keeps nothing and ends the link when the sent key was changed on the way', async () => {
      const { sender, receiver } = await pair();
      const { incoming, outgoing } = await connected(sender, receiver);
      await outgoing.confirm();
      const ct = fromBase64(onlyLink().key!.ct);
      ct[0]! ^= 1;
      onlyLink().key!.ct = toBase64(ct);

      await expect(incoming.accept(true)).rejects.toBeInstanceOf(LinkKeyError);
      expect(receiver.state.get()).toBe('locked');
      expect(server.links.size).toBe(0);
      expect(await new Keyring(null).get(baseMe.id)).toBeNull();
    });

    it('refuses a key the sending device holds for a journal key the server replaced since', async () => {
      const { sender, receiver } = await pair();
      server.key = { ...server.key!, recovery: { ...server.key!.recovery, salt: toBase64(new Uint8Array(16).fill(9)) } };
      const { incoming, outgoing } = await connected(sender, receiver);
      await outgoing.confirm();

      await expect(incoming.accept(false)).rejects.toBeInstanceOf(LinkKeyError);
      expect(receiver.state.get()).toBe('locked');
    });

    it('lets only the first device answer a link', async () => {
      const { sender, receiver } = await pair();
      const incoming = await receiver.receiveLink();
      const first = await sender.sendLink(incoming.qrText);

      await expect(sender.sendLink(incoming.qrText)).rejects.toBeInstanceOf(LinkTakenError);
      expect(await incoming.status()).toEqual(await first.status());
    });

    it('can link from a key unlocked in this session or remembered natively, not from one the browser remembered', async () => {
      const first = await device();
      await first.journal.enable(passphrase, true, loginPassword);
      expect(first.journal.canLink.get()).toBe(true);

      const restored = (await device()).journal;
      expect(restored.state.get()).toBe('unlocked');
      expect(restored.canLink.get()).toBe(false);
      await expect(restored.sendLink('ember-link:1:x:y')).rejects.toBeInstanceOf(LinkUnavailableError);
      await restored.unlock({ passphrase }, true);
      expect(restored.canLink.get()).toBe(true);

      const { store } = memorySecureStore();
      await (await device(store)).journal.unlock({ passphrase }, true);
      const native = (await device(store)).journal;
      expect(native.state.get()).toBe('unlocked');
      expect(native.canLink.get()).toBe(true);
    });

    it('wipes the raw key bytes when the device forgets the key', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      const held = (journal as unknown as { raw: { bytes: Uint8Array } }).raw.bytes;
      expect(held.some((byte) => byte !== 0)).toBe(true);

      await journal.forget();

      expect(held.every((byte) => byte === 0)).toBe(true);
      expect(journal.canLink.get()).toBe(false);
      await expect(journal.sendLink('ember-link:1:x:y')).rejects.toBeInstanceOf(LinkUnavailableError);
    });
  });

  describe('a key without a passphrase', () => {
    it('is opened by the recovery code only, and a passphrase can be added and dropped after an unlock', async () => {
      const first = await device();
      const { recoveryCode } = await first.journal.enable(null, false, loginPassword);
      expect(server.key!.passphrase).toBeNull();

      const { journal } = await device();
      await expect(journal.unlock({ passphrase }, false)).rejects.toBeInstanceOf(WrongSecretError);
      expect(await journal.unlock({ recoveryCode }, false)).toEqual({ needsNewPassphrase: false });
      expect(journal.state.get()).toBe('unlocked');

      await journal.setPassphrase(passphrase, loginPassword);
      expect(server.key!.passphrase).not.toBeNull();
      expect(server.key!.version).toBe(2);

      const again = await device();
      await again.journal.unlock({ passphrase }, false);
      await again.journal.unlock({ recoveryCode }, false);
      await again.journal.removePassphrase(loginPassword);
      expect(server.key!.passphrase).toBeNull();
      expect(server.key!.version).toBe(3);
    });

    it('can add a passphrase right after turning on, and sends no secret', async () => {
      const { journal } = await device();
      const { recoveryCode } = await journal.enable(null, false, loginPassword);

      await journal.setPassphrase(passphrase, loginPassword);

      expect(server.key!.passphrase).not.toBeNull();
      const sent = JSON.stringify(mock.all.map((c) => [c.url, c.body]));
      expect(sent).not.toContain(passphrase);
      expect(sent).not.toContain(recoveryCode.replace(/-/g, ''));
    });

    it('asks for a new passphrase after a recovery code only when the key had one', async () => {
      const first = await device();
      const { recoveryCode } = await first.journal.enable(passphrase, false, loginPassword);

      const { journal } = await device();

      expect(await journal.unlock({ recoveryCode }, false)).toEqual({ needsNewPassphrase: true });
    });
  });

  describe('appendReflection', () => {
    const day = '2026-11-02';
    const block = 'Moment note: breathing in the hallway.';
    const dayPuts = () =>
      mock.all.filter((c) => c.method === 'PUT' && c.url.startsWith('/api/day-notes/'));
    const sealed = async (date: string) => {
      const stored = server.notes.get(date) as unknown as { encrypted: EncryptedBlob };
      return decryptNote(
        await importJournalKey(fromBase64(await rawKey())),
        date,
        stored.encrypted,
      );
    };

    it('appends to the plaintext note while Private mode is off, keeping the mood, in one PUT', async () => {
      server.notes.set(day, { date: day, text: 'Rough start.', mood: 'meh' });
      const { journal } = await device();
      mock.all.length = 0;

      await journal.appendReflection(day, block);

      const puts = dayPuts();
      expect(puts).toHaveLength(1);
      expect(puts[0].body).toEqual({ text: `Rough start.\n\n${block}`, mood: 'meh' });
      expect(server.notes.get(day)).toEqual({ date: day, text: `Rough start.\n\n${block}`, mood: 'meh' });

      await journal.appendReflection(day, block);
      expect(dayPuts()).toHaveLength(1);
    });

    it('with Private mode off still throws without a PUT while offline, and never queues', async () => {
      const { journal, queue } = await device();
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      try {
        await expect(journal.appendReflection(day, block)).rejects.toThrow();
      } finally {
        online.mockRestore();
      }
      expect(dayPuts()).toHaveLength(0);
      expect(queue.pending.get()).toBe(0);
      expect(await new DeviceStore().edits(baseMe.id)).toEqual([]);
    });

    it('throws without a PUT while locked', async () => {
      const first = await device();
      await first.journal.enable(passphrase, false, loginPassword);
      const { journal } = await device();

      await expect(journal.appendReflection(day, block)).rejects.toBeInstanceOf(JournalLockedError);

      expect(dayPuts()).toHaveLength(0);
    });

    it('throws without a PUT while the journal is turning off', async () => {
      const { journal, auth } = await device();
      await journal.enable(passphrase, false, loginPassword);
      server.turningOff = true;
      await auth.loadMe(true);
      expect(journal.turningOff.get()).toBe(true);

      await expect(journal.appendReflection(day, block)).rejects.toThrow();

      expect(dayPuts()).toHaveLength(0);
      expect(server.notes.size).toBe(0);
    });

    it('throws without a PUT while offline', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      try {
        await expect(journal.appendReflection(day, block)).rejects.toThrow();
      } finally {
        online.mockRestore();
      }

      expect(dayPuts()).toHaveLength(0);
    });

    it('throws without a PUT when the entry would pass 2000 characters', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      await journal.save(day, { text: 'a'.repeat(1990), mood: null });
      const before = dayPuts().length;

      await expect(journal.appendReflection(day, 'b'.repeat(9))).rejects.toBeInstanceOf(RangeError);

      expect(dayPuts()).toHaveLength(before);
      expect((await sealed(day)).text).toBe('a'.repeat(1990));
    });

    it('adds nothing when the entry already ends with the block (a retry after a save that landed)', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      await journal.appendReflection(day, block);
      const before = dayPuts().length;

      await journal.appendReflection(day, block);

      expect(dayPuts()).toHaveLength(before);
      expect((await sealed(day)).text).toBe(block);
    });

    it('sends one ciphertext-only PUT whose plaintext is the old entry, a blank line and the block, keeping the mood', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      await journal.save(day, { text: 'Rough start.', mood: 'meh' });
      mock.all.length = 0;

      await journal.appendReflection(day, block);

      const puts = dayPuts();
      expect(puts).toHaveLength(1);
      expect(puts[0].url).toBe(`/api/day-notes/${day}`);
      expect(Object.keys(puts[0].body as object)).toEqual(['encrypted']);
      const sent = JSON.stringify(mock.all.map((c) => [c.method, c.url, c.body]));
      expect(sent).not.toContain('hallway');
      expect(sent).not.toContain('Rough start');
      expect(await sealed(day)).toEqual({ text: `Rough start.\n\n${block}`, mood: 'meh' });
      expect((await journal.notes(day, day)).notes).toEqual([
        { date: day, text: `Rough start.\n\n${block}`, mood: 'meh' },
      ]);
    });

    it('uses just the block when the day has no entry yet', async () => {
      const { journal } = await device();
      await journal.enable(passphrase, false, loginPassword);
      mock.all.length = 0;

      await journal.appendReflection(day, block);

      const puts = dayPuts();
      expect(puts).toHaveLength(1);
      expect(Object.keys(puts[0].body as object)).toEqual(['encrypted']);
      expect(JSON.stringify(mock.all.map((c) => [c.url, c.body]))).not.toContain('hallway');
      expect(await sealed(day)).toEqual({ text: block, mood: null });
    });

    it('never queues: a lost network rejects and leaves nothing waiting', async () => {
      const { journal, queue } = await device();
      await journal.enable(passphrase, false, loginPassword);
      server.stop();
      const settled = journal.appendReflection(day, block).then(
        () => null,
        (error: unknown) => error,
      );
      const get = await mock.next('GET', `/api/day-notes?from=${day}&to=${day}`);
      get.respond(200, []);
      const put = await mock.next('PUT', `/api/day-notes/${day}`);
      put.fail();

      expect(await settled).toBeInstanceOf(Error);
      expect(queue.pending.get()).toBe(0);
      expect(await new DeviceStore().edits(baseMe.id)).toEqual([]);
    });
  });
});
