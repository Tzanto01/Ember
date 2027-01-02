import 'fake-indexeddb/auto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiClient } from './api-client';
import { type CachedHabits, DeviceStore } from './device-store';
import { Http } from './http';
import type { Me, Routine } from './models';
import { OfflineQueue } from './offline-queue';
import { auth, deviceStore, http } from './services';
import { habitsCache, startApp } from './startup';
import { habit, me, mockFetch, uid } from '@/test/test-support';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

function fakeStore(entry: CachedHabits | null) {
  return {
    habits: vi.fn(async () => entry),
    saveHabits: vi.fn(async () => undefined),
    saveRoutines: vi.fn(async () => undefined),
    deleteHabits: vi.fn(async () => undefined),
    edits: vi.fn(async () => []),
  };
}

const morning: Routine = {
  id: uid(5),
  name: 'Morning',
  reminderTime: null,
  reminderChannels: [],
  habitIds: [habit.id],
  reminderExclusions: [],
  serverReminders: false,
};

describe('habitsCache', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps the signed-in user's habit list and routines and serves them offline while their day is still today", async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    const store = fakeStore({ userId: me.id, habits: [habit], routines: [morning] });
    const cache = habitsCache(store, () => me);

    cache.save('/api/habits', [habit]);
    cache.save('/api/routines', [morning]);
    expect(store.saveHabits).toHaveBeenCalledTimes(1);
    expect(store.saveHabits).toHaveBeenCalledWith({ userId: me.id, habits: [habit], routines: undefined });
    await vi.waitFor(() => expect(store.saveRoutines).toHaveBeenCalledWith(me.id, [morning]));
    expect(await cache.load('/api/habits')).toEqual([habit]);
    expect(await cache.load('/api/routines')).toEqual([morning]);
  });

  it('serves the list of the day before until the hour the day ends, and not after', async () => {
    const nightOwl: Me = { ...me, dayEndHour: 10 };
    const cache = habitsCache(fakeStore({ userId: me.id, habits: [habit], routines: [morning] }), () => nightOwl);

    vi.useFakeTimers({ now: new Date('2026-11-02T08:59:00Z'), toFake: ['Date'] });
    expect(await cache.load('/api/habits')).toEqual([habit]);
    vi.setSystemTime(new Date('2026-11-02T09:00:00Z'));
    expect(await cache.load('/api/habits')).toBeUndefined();
  });

  it('serves nothing from another day or without a signed-in user', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-02T12:00:00Z'), toFake: ['Date'] });
    const store = fakeStore({ userId: me.id, habits: [habit], routines: [morning] });

    expect(await habitsCache(store, () => me).load('/api/habits')).toBeUndefined();
    expect(await habitsCache(store, () => me).load('/api/routines')).toBeUndefined();
    expect(await habitsCache(store, () => null).load('/api/habits')).toBeUndefined();
    expect(await habitsCache(store, () => null).load('/api/routines')).toBeUndefined();
  });

  it("never saves one user's routines with another user's habit list", async () => {
    const other: Me = { ...me, id: uid(9) };
    let user: Me = me;
    const store = fakeStore(null);
    const cache = habitsCache(store, () => user);

    cache.save('/api/routines', [morning]);
    user = other;
    cache.save('/api/habits', [habit]);

    expect(store.saveHabits).toHaveBeenCalledWith({ userId: other.id, habits: [habit], routines: undefined });
  });

  it('deletes a save that lands after the user changed', async () => {
    let user: Me | null = me;
    let finish: () => void = () => undefined;
    const store = fakeStore(null);
    store.saveHabits.mockImplementation(() => new Promise<undefined>((resolve) => (finish = () => resolve(undefined))));
    const cache = habitsCache(store, () => user);

    cache.save('/api/habits', [habit]);
    user = null;
    finish();

    await vi.waitFor(() => expect(store.deleteHabits).toHaveBeenCalledWith(me.id));
  });

  it('deletes routines that land after the user signed out', async () => {
    let user: Me | null = me;
    let finish: () => void = () => undefined;
    const store = fakeStore(null);
    store.saveRoutines.mockImplementation(() => new Promise<undefined>((resolve) => (finish = () => resolve(undefined))));
    const cache = habitsCache(store, () => user);

    cache.save('/api/routines', [morning]);
    user = null;
    finish();

    await vi.waitFor(() => expect(store.deleteHabits).toHaveBeenCalledWith(me.id));
  });

  it('keeps an offline check-in when the habit list is loaded again while offline', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    const fetch = mockFetch();
    const device = new DeviceStore();
    const queue = new OfflineQueue(device);
    queue.userId.set(me.id);
    const client = new Http({ native: false, apiBase: '' });
    client.offlineCache = habitsCache(device, () => me);
    const api = new ApiClient(client, queue);

    const online = api.listHabits();
    (await fetch.next('GET', '/api/habits')).respond(200, [habit]);
    await online;
    await vi.waitFor(async () => expect(await device.habits(me.id)).not.toBeNull());
    const checkIn = api.setDay(habit.id, habit.today.date, true);
    (await fetch.next('PUT', `/api/habits/${habit.id}/days/${habit.today.date}`)).fail();
    await checkIn;
    const refetch = api.listHabits();
    (await fetch.next('GET', '/api/habits')).fail();

    expect((await refetch)[0].today.state).toBe('done');
  });

  describe('routines', () => {
    function device() {
      vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
      const fetch = mockFetch();
      const store = new DeviceStore();
      const client = new Http({ native: false, apiBase: '' });
      client.offlineCache = habitsCache(store, () => me);
      return { fetch, store, client, api: new ApiClient(client, new OfflineQueue(store)) };
    }

    afterEach(async () => {
      await new DeviceStore().deleteHabits(me.id);
    });

    it('serves the routines of the last online load when the next cold start is offline', async () => {
      const { fetch, store, client, api } = device();

      const habits = api.listHabits();
      (await fetch.next('GET', '/api/habits')).respond(200, [habit]);
      await habits;
      await vi.waitFor(async () => expect(await store.habits(me.id)).not.toBeNull());
      const routines = api.listRoutines();
      (await fetch.next('GET', '/api/routines')).respond(200, [morning]);
      await routines;
      await vi.waitFor(async () => expect((await store.habits(me.id))?.routines).toEqual([morning]));

      const offline = api.listRoutines();
      (await fetch.next('GET', '/api/routines')).fail();

      expect(await offline).toEqual([morning]);
      expect(client.offlineData.get()).toBe(true);
    });

    it('keeps the stored routines when a new start saves only the habit list', async () => {
      const { fetch, store, client, api } = device();
      await store.saveHabits({ userId: me.id, habits: [habit], routines: [morning] });

      const habits = api.listHabits();
      (await fetch.next('GET', '/api/habits')).respond(200, [{ ...habit, name: 'Stretch' }]);
      await habits;
      await vi.waitFor(async () => expect((await store.habits(me.id))?.habits[0].name).toBe('Stretch'));
      const offline = api.listRoutines();
      (await fetch.next('GET', '/api/routines')).fail();

      expect(await offline).toEqual([morning]);
      expect(client.offlineData.get()).toBe(true);
    });

    it('keeps routines that arrive before the first habit list of a fresh sign-in', async () => {
      const { fetch, store, api } = device();

      const routines = api.listRoutines();
      const habits = api.listHabits();
      (await fetch.next('GET', '/api/routines')).respond(200, [morning]);
      await routines;
      (await fetch.next('GET', '/api/habits')).respond(200, [habit]);
      await habits;
      await vi.waitFor(async () => expect((await store.habits(me.id))?.habits).toEqual([habit]));
      const offline = api.listRoutines();
      (await fetch.next('GET', '/api/routines')).fail();

      expect(await offline).toEqual([morning]);
    });

    it('serves no routines offline once the user removed their last one', async () => {
      const { fetch, store, api } = device();
      await store.saveHabits({ userId: me.id, habits: [habit], routines: [morning] });

      const routines = api.listRoutines();
      (await fetch.next('GET', '/api/routines')).respond(200, []);
      await routines;
      await vi.waitFor(async () => expect((await store.habits(me.id))?.routines).toEqual([]));
      const offline = api.listRoutines();
      (await fetch.next('GET', '/api/routines')).fail();

      expect(await offline).toEqual([]);
    });

    it('still stores the routines an Android-style habit save carries', async () => {
      const store = new DeviceStore();

      await store.saveHabits({ userId: me.id, habits: [habit], routines: [morning] });

      expect((await store.habits(me.id))?.routines).toEqual([morning]);
    });
  });
});

describe('startApp on the web', () => {
  beforeAll(async () => {
    localStorage.clear();
    mockFetch();
    await startApp();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sessionStorage.removeItem('ember.preloadReload');
    auth.clearSession();
    localStorage.clear();
    http.clearOfflineData();
  });

  it('keeps me on the device only for a user who chose to stay signed in', () => {
    auth.setMe(me);
    expect(localStorage.getItem('ember.offlineMe')).toBeNull();

    auth.staySignedIn.set(me.id);
    expect(JSON.parse(localStorage.getItem('ember.offlineMe') ?? 'null')).toEqual(me);
  });

  it("follows the account's calm mode, remembers it for the next start and turns it off when the session ends", () => {
    auth.setMe({ ...me, calmMode: true });
    expect(document.documentElement.dataset['calm']).toBe('');
    expect(localStorage.getItem('ember.calm')).toBe('1');

    auth.setMe({ ...me, calmMode: false });
    expect(document.documentElement.dataset['calm']).toBeUndefined();

    auth.setMe({ ...me, calmMode: true });
    auth.clearSession();
    expect(document.documentElement.dataset['calm']).toBeUndefined();
    expect(localStorage.getItem('ember.calm')).toBeNull();
  });

  it("deletes the user's kept habit list and me when the session ends", async () => {
    auth.staySignedIn.set(me.id);
    auth.setMe(me);
    await deviceStore.saveHabits({ userId: me.id, habits: [habit] });

    auth.clearSession();

    await vi.waitFor(async () => expect(await deviceStore.habits(me.id)).toBeNull());
    expect(localStorage.getItem('ember.offlineMe')).toBeNull();
  });

  it('stores no routines from before a sign-out when the same user signs in again', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    const fetch = mockFetch();
    const signIn = () => {
      auth.staySignedIn.set(me.id);
      auth.setMe(me);
    };
    const load = async (url: '/api/habits' | '/api/routines', body: unknown) => {
      const loaded = http.request('GET', url);
      (await fetch.next('GET', url)).respond(200, body);
      await loaded;
    };
    signIn();
    await load('/api/habits', [habit]);
    await vi.waitFor(async () => expect(await deviceStore.habits(me.id)).not.toBeNull());
    await load('/api/routines', [morning]);
    await vi.waitFor(async () => expect((await deviceStore.habits(me.id))?.routines).toEqual([morning]));

    auth.clearSession();
    await vi.waitFor(async () => expect(await deviceStore.habits(me.id)).toBeNull());
    signIn();
    await load('/api/habits', [{ ...habit, name: 'Stretch' }]);
    await vi.waitFor(async () => expect((await deviceStore.habits(me.id))?.habits[0].name).toBe('Stretch'));

    expect((await deviceStore.habits(me.id))?.routines).toBeUndefined();
    const offline = http.request('GET', '/api/routines');
    (await fetch.next('GET', '/api/routines')).fail();
    await expect(offline).rejects.toMatchObject({ status: 0 });
    await deviceStore.deleteHabits(me.id);
  });

  it('drops the offline note once the browser is back online or the user changes', () => {
    http.offlineData.set(true);
    window.dispatchEvent(new Event('online'));
    expect(http.offlineData.get()).toBe(false);

    http.offlineData.set(true);
    auth.setMe(me);
    expect(http.offlineData.get()).toBe(false);
  });

  function failChunk(online: boolean) {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    return { reload, event };
  }

  it('reloads once into the current build when a lazy chunk fails to load online', () => {
    const { reload, event } = failChunk(true);

    expect(reload).toHaveBeenCalledOnce();
    expect(event.defaultPrevented).toBe(true);
    expect(failChunk(true).reload).not.toHaveBeenCalled();
  });

  it('leaves a failed lazy chunk to the error screen instead of reloading while the browser is offline', () => {
    const { reload, event } = failChunk(false);

    expect(reload).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(sessionStorage.getItem('ember.preloadReload')).toBeNull();
  });
});

describe('activateUpdate', () => {
  afterEach(() => vi.useRealTimers());

  it('reloads once when the new worker takes control', async () => {
    const target = new EventTarget();
    vi.stubGlobal('navigator', { serviceWorker: target });
    const reload = vi.fn();
    const { activateUpdate } = await import('./startup');

    await activateUpdate(async () => void target.dispatchEvent(new Event('controllerchange')), reload);
    target.dispatchEvent(new Event('controllerchange'));

    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('still reloads when this page never gets a controllerchange', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { serviceWorker: new EventTarget() });
    const reload = vi.fn();
    const { activateUpdate } = await import('./startup');

    await activateUpdate(async () => undefined, reload);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);

    expect(reload).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});

describe('reloadIntoCurrentBuild', () => {
  afterEach(async () => {
    (await import('./startup')).updateReady.set(null);
    vi.unstubAllGlobals();
  });

  function serviceWorker(waitingAfterUpdate: { postMessage: (message: unknown) => void } | null) {
    const target = new EventTarget();
    const registration = {
      waiting: null as typeof waitingAfterUpdate,
      update: vi.fn(async () => {
        registration.waiting = waitingAfterUpdate;
      }),
    };
    return Object.assign(target, { getRegistration: async () => registration, registration });
  }

  it('activates the version already waiting and asks the browser for nothing more', async () => {
    const sw = serviceWorker(null);
    vi.stubGlobal('navigator', { serviceWorker: sw });
    const { reloadIntoCurrentBuild, updateReady } = await import('./startup');
    const activate = vi.fn();
    const reload = vi.fn();
    updateReady.set(activate);

    await reloadIntoCurrentBuild(reload);

    expect(activate).toHaveBeenCalledOnce();
    expect(sw.registration.update).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('looks for a new worker, tells the one it finds waiting to take over, and reloads once it has', async () => {
    const waiting = new EventTarget();
    const sw = serviceWorker({
      postMessage: (message) => {
        if ((message as { type?: string }).type === 'SKIP_WAITING') waiting.dispatchEvent(new Event('activated'));
      },
    });
    waiting.addEventListener('activated', () => sw.dispatchEvent(new Event('controllerchange')));
    vi.stubGlobal('navigator', { serviceWorker: sw });
    const { reloadIntoCurrentBuild } = await import('./startup');
    const reload = vi.fn();

    await reloadIntoCurrentBuild(reload);

    expect(sw.registration.update).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('reloads the page when no new worker waits', async () => {
    const sw = serviceWorker(null);
    vi.stubGlobal('navigator', { serviceWorker: sw });
    const { reloadIntoCurrentBuild } = await import('./startup');
    const reload = vi.fn();

    await reloadIntoCurrentBuild(reload);

    expect(sw.registration.update).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });
});
