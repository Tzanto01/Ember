import { describe, expect, it } from 'vitest';
import {
  decryptHelps,
  decryptMood,
  encryptHelps,
  encryptMood,
  importJournalKey,
  newJournalKeyBytes,
} from '../journal/crypto';
import { JournalLockedError, type JournalState } from '../journal/types';
import type { EncryptedBlob, Me } from '../models';
import { ApiError } from '../problem';
import { Store } from '../store';
import { me as baseMe } from '@/test/test-support';
import { HelpsError, HelpsService } from './helps';
import type { HelpItem, HelpsBody, HelpsList, StoredHelps } from './types';

const item = (id: string, text: string): HelpItem => ({
  id,
  text,
  addedAt: '2026-11-01T10:00:00.000Z',
});

/** A list service against an in-memory server with the v1.46 form rules; `initial` is the journal state on this device. */
async function setup(initial: JournalState = 'unlocked') {
  const key = await importJournalKey(newJournalKeyBytes());
  const state = new Store<JournalState>(initial);
  const sealable = () => {
    if (state.get() !== 'unlocked') throw new JournalLockedError();
  };
  const journal = {
    state,
    turningOff: new Store(false),
    sealHelps: async (list: HelpsList) => {
      sealable();
      return JSON.stringify(await encryptHelps(key, list));
    },
    openHelps: async (encrypted: string) => {
      sealable();
      return decryptHelps(key, JSON.parse(encrypted) as EncryptedBlob);
    },
  };
  const server = {
    /** Private mode on (a key that isn't turning off) on the server. */
    keyOn: initial !== 'off',
    stored: null as StoredHelps | null,
    puts: [] as HelpsBody[],
    conflicts: 0,
    onGet: null as (() => void) | null,
  };
  const api = {
    getHelps: async () => {
      server.onGet?.();
      return server.stored;
    },
    putHelps: async (body: HelpsBody) => {
      server.puts.push(body);
      if ('encrypted' in body && !server.keyOn) throw new ApiError(409, null);
      if ('items' in body && server.keyOn) throw new ApiError(400, null);
      if (server.conflicts > 0 || body.version !== (server.stored?.version ?? 0)) {
        server.conflicts = Math.max(0, server.conflicts - 1);
        throw new ApiError(409, null);
      }
      const version = body.version + 1;
      server.stored =
        'encrypted' in body
          ? { encrypted: body.encrypted, items: null, version }
          : { encrypted: null, items: body.items, version };
      return { version };
    },
  };
  const session = {
    me: new Store<Me | null>({ ...baseMe }),
    onLoadMe: null as (() => void) | null,
    loadMe: async () => {
      session.onLoadMe?.();
      return session.me.get();
    },
  };
  const helps = new HelpsService(api, journal, session);
  const storeOnServer = async (items: HelpItem[], version: number) => {
    server.stored = {
      encrypted: JSON.stringify(await encryptHelps(key, { v: 1, items })),
      items: null,
      version,
    };
  };
  const storePlain = (items: HelpItem[], version: number) => {
    server.stored = { encrypted: null, items, version };
  };
  return { key, state, session, server, helps, storeOnServer, storePlain, journal };
}

describe('helps crypto', () => {
  it('round-trips the list, drops malformed items and refuses a mood blob', async () => {
    const key = await importJournalKey(newJournalKeyBytes());
    const blob = await encryptHelps(key, {
      v: 1,
      items: [
        item('a', ' tea '),
        item('b', ''),
        item('a', 'again'),
        { ...item('c', 'x'.repeat(81)) },
      ],
    });
    expect(await decryptHelps(key, blob)).toEqual({ v: 1, items: [item('a', 'tea')] });
    await expect(
      decryptHelps(key, await encryptMood(key, { label: 'calm', emoji: null })),
    ).rejects.toThrow();
    await expect(decryptMood(key, blob)).rejects.toThrow();
  });
});

describe('HelpsService', () => {
  it('sends only ciphertext and the version it read', async () => {
    const { helps, server, journal } = await setup();
    await helps.ensureLoaded();
    expect(await helps.add({ text: 'A walk around the block' })).toBe(true);

    expect(server.puts).toHaveLength(1);
    const body = server.puts[0] as { encrypted: string; version: number };
    expect(Object.keys(body).sort()).toEqual(['encrypted', 'version']);
    expect(body.version).toBe(0);
    expect(body.encrypted).not.toContain('walk');
    expect((await journal.openHelps(body.encrypted)).items.map((i) => i.text)).toEqual([
      'A walk around the block',
    ]);
    expect(helps.items.get()?.map((i) => i.text)).toEqual(['A walk around the block']);
  });

  it('on 409 re-reads, applies the same change to the fresh list and saves once more', async () => {
    const { helps, server, storeOnServer } = await setup();
    await storeOnServer([item('a', 'tea'), item('b', 'music')], 3);
    await helps.ensureLoaded();
    await storeOnServer([item('b', 'music'), item('c', 'a bath')], 4);

    await helps.remove('b');
    expect(helps.items.get()?.map((i) => i.id)).toEqual(['c']);
    expect(server.puts.map((p) => p.version)).toEqual([3, 4]);

    await helps.remove('a');
    expect(server.puts).toHaveLength(2);
  });

  it('does not add text or a practice already in the list, and refuses a 21st item', async () => {
    const { helps, server, storeOnServer } = await setup();
    await storeOnServer(
      Array.from({ length: 19 }, (_, i) => item(`i${i}`, `thing ${i}`)).concat({
        ...item('p', 'Slow breathing'),
        practiceId: 'paced-breathing',
      }),
      1,
    );
    await helps.ensureLoaded();

    expect(await helps.add({ text: 'THING 3' })).toBe(false);
    expect(await helps.add({ text: 'Langsam atmen', practiceId: 'paced-breathing' })).toBe(false);
    await expect(helps.add({ text: 'one more' })).rejects.toBeInstanceOf(HelpsError);
    expect(server.puts).toHaveLength(0);
  });

  it('seals the list as a {v,iv,ct} envelope that shows no item text or id', async () => {
    const { helps, server } = await setup();
    await helps.ensureLoaded();
    await helps.add({ text: 'Cold water on my wrists', practiceId: 'paced-breathing' });

    const { encrypted } = server.puts[0] as { encrypted: string };
    const envelope = JSON.parse(encrypted) as Record<string, unknown>;
    expect(Object.keys(envelope).sort()).toEqual(['ct', 'iv', 'v']);
    const id = helps.items.get()![0]!.id;
    for (const secret of ['Cold water', 'wrists', 'paced-breathing', id, 'practiceId'])
      expect(encrypted).not.toContain(secret);
  });

  it('on 409 keeps the other device\'s item and adds the new one exactly once', async () => {
    const { helps, server, storeOnServer } = await setup();
    await storeOnServer([item('a', 'tea')], 1);
    await helps.ensureLoaded();
    await storeOnServer([item('a', 'tea'), item('x', 'from the phone')], 2);

    expect(await helps.add({ text: 'a bath' })).toBe(true);

    expect(helps.items.get()?.map((i) => i.text)).toEqual(['tea', 'from the phone', 'a bath']);
    expect(server.puts.map((p) => p.version)).toEqual([1, 2]);
  });

  it('stops a 409 retry when the user switches while it re-reads, and never writes to the new list', async () => {
    const { helps, server, session, storeOnServer } = await setup();
    await storeOnServer([item('a', 'tea')], 1);
    await helps.ensureLoaded();
    await storeOnServer([item('a', 'tea'), item('x', 'music')], 2);
    server.onGet = () => session.me.set({ ...baseMe, id: 'u2' });

    await expect(helps.remove('a')).rejects.toThrow();

    expect(server.puts).toHaveLength(1);
    expect(helps.items.get()).toBeNull();
    expect(server.stored?.version).toBe(2);
  });

  it('surfaces a second 409 gently', async () => {
    const { helps, server } = await setup();
    await helps.ensureLoaded();
    server.conflicts = 2;
    await expect(helps.add({ text: 'tea' })).rejects.toMatchObject({ reason: 'conflict' });
  });

  it('forgets the list when the journal locks or another user signs in', async () => {
    const { helps, state, session, storeOnServer } = await setup();
    await storeOnServer([item('a', 'tea')], 1);
    await helps.ensureLoaded();
    session.me.set({ ...baseMe });
    expect(helps.items.get()).toHaveLength(1);

    state.set('locked');
    expect(helps.items.get()).toBeNull();

    state.set('unlocked');
    await helps.ensureLoaded();
    session.me.set({ ...baseMe, id: 'u2' });
    expect(helps.items.get()).toBeNull();
  });

  describe('plaintext with Private mode off, and the switch between forms', () => {
    it('reads the plaintext list and saves the items with the version it read, never a ciphertext', async () => {
      const { helps, server, storePlain } = await setup('off');
      storePlain([item('a', 'tea')], 2);
      await helps.ensureLoaded();
      expect(helps.items.get()?.map((i) => i.text)).toEqual(['tea']);

      expect(await helps.add({ text: 'A walk' })).toBe(true);

      expect(server.puts).toHaveLength(1);
      const body = server.puts[0] as { items: HelpItem[]; version: number };
      expect(Object.keys(body).sort()).toEqual(['items', 'version']);
      expect(body.version).toBe(2);
      expect(body.items.map((i) => i.text)).toEqual(['tea', 'A walk']);
      expect(server.stored).toMatchObject({ encrypted: null, version: 3 });
    });

    it('on 409 re-reads the plaintext list, keeps the other device\'s item and saves once more', async () => {
      const { helps, server, storePlain } = await setup('off');
      storePlain([item('a', 'tea')], 1);
      await helps.ensureLoaded();
      storePlain([item('a', 'tea'), item('x', 'from the phone')], 2);

      expect(await helps.add({ text: 'a bath' })).toBe(true);

      expect(server.puts.map((p) => ['items' in p, p.version])).toEqual([
        [true, 1],
        [true, 2],
      ]);
      expect(server.stored?.items?.map((i) => i.text)).toEqual(['tea', 'from the phone', 'a bath']);
    });

    it('starts an empty list when there is none (404) and saves it from version 0', async () => {
      const { helps, server } = await setup('off');
      await helps.ensureLoaded();
      expect(helps.items.get()).toEqual([]);
      await helps.add({ text: 'tea' });
      expect(server.puts[0]).toMatchObject({ version: 0, items: [expect.objectContaining({ text: 'tea' })] });
    });

    it('drops the plaintext list when Private mode turns on, and saves sealed after it reads again', async () => {
      const { helps, server, state, storePlain } = await setup('off');
      storePlain([item('a', 'tea')], 1);
      await helps.ensureLoaded();

      server.keyOn = true;
      state.set('unlocked');
      expect(helps.items.get()).toBeNull();

      await helps.ensureLoaded();
      expect(helps.items.get()?.map((i) => i.text)).toEqual(['tea']);
      await helps.add({ text: 'music' });
      expect(Object.keys(server.puts.at(-1)!).sort()).toEqual(['encrypted', 'version']);
      expect(server.stored).toMatchObject({ items: null, version: 2 });
    });

    it('is cleared and not loaded while Private mode turns off', async () => {
      const { helps, journal, storeOnServer } = await setup('unlocked');
      await storeOnServer([item('a', 'tea')], 1);
      await helps.ensureLoaded();

      journal.turningOff.set(true);
      expect(helps.items.get()).toBeNull();
    });

    it('after a 400 for plaintext (Private mode turned on elsewhere) reloads and saves the change sealed once', async () => {
      const { helps, server, state, session, storePlain } = await setup('off');
      storePlain([item('a', 'tea')], 1);
      await helps.ensureLoaded();
      server.keyOn = true;
      session.onLoadMe = () => state.set('unlocked');

      expect(await helps.add({ text: 'music' })).toBe(true);

      expect(server.puts.map((p) => Object.keys(p).sort()[0])).toEqual(['items', 'encrypted']);
      expect(helps.items.get()?.map((i) => i.text)).toEqual(['tea', 'music']);
      expect(server.stored).toMatchObject({ items: null, version: 2 });
    });

    it('after that 400 asks for the unlock, without a sealed save, when this device is locked', async () => {
      const { helps, server, state, session, storePlain } = await setup('off');
      storePlain([item('a', 'tea')], 1);
      await helps.ensureLoaded();
      server.keyOn = true;
      session.onLoadMe = () => state.set('locked');

      await expect(helps.add({ text: 'music' })).rejects.toBeInstanceOf(JournalLockedError);

      expect(server.puts).toHaveLength(1);
      expect(server.stored).toMatchObject({ encrypted: null, version: 1 });
    });
  });
});
