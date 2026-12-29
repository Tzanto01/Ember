import { legacyId } from './ids';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from './api-client';
import { AuthService } from './auth';
import { DeviceStore } from './device-store';
import { DeviceSync } from './device-sync';
import { Http } from './http';
import { storedIds } from './local/legacy-ids';
import { dayClock } from './local-date';
import { LocalStore } from './local/store';
import type { LocalData } from './local/types';
import { reminderNames } from './native/reminder-names';
import { type CheerTarget, weeklyCheerOn } from './native/weekly-cheer';
import { Reminders } from './native/reminders';
import { TokenStore } from './native/token-store';
import { OfflineQueue } from './offline-queue';
import { setNavigator } from './navigation';
import { habit, me, memorySecureStore, mockFetch, uid } from '@/test/test-support';
import { applyTheme } from './theme';

const issuedKey = 'ember.reminderIssued';

const native = vi.hoisted(() => ({
  listeners: new Map<string, (event: unknown) => void>(),
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (event: string, listener: (event: unknown) => void) => {
      native.listeners.set(event, listener);
      return { remove: async () => undefined };
    },
  },
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    addListener: async (event: string, listener: (event: unknown) => void) => {
      native.listeners.set(event, listener);
      return { remove: async () => undefined };
    },
  },
}));

vi.mock('./native/widget', async (original) => ({
  ...(await original<typeof import('./native/widget')>()),
  capacitorWidget: async () => ({
    EmberWidget: {
      update: async () => undefined,
      clear: async () => undefined,
      addListener: async (event: string, listener: (event: unknown) => void) => {
        native.listeners.set(event, listener);
        return { remove: async () => undefined };
      },
    },
  }),
}));

describe('DeviceSync', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('rebuilds the reminders in the new time zone as soon as me holds it', () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mockFetch();
    const http = new Http({ native: true, apiBase: '' });
    const device = new DeviceStore();
    const queue = new OfflineQueue(device);
    const api = new ApiClient(http, queue);
    const reminders = new Reminders(api, device);
    const rebuild = vi.spyOn(reminders, 'rebuild').mockResolvedValue();
    const tokens = new TokenStore(http, memorySecureStore().store);
    const auth = new AuthService(api, queue, null, { tokens, reminders });
    new DeviceSync(auth, api, queue, reminders);
    auth.setMe(me);
    rebuild.mockClear();

    auth.setMe({ ...me, graceDaysPerWeek: 2 });
    expect(rebuild).not.toHaveBeenCalled();

    auth.setMe({ ...me, timezone: 'Asia/Tokyo' });
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith('u1', { timeZone: 'Asia/Tokyo', dayEndHour: 0 }, 0, null);

    rebuild.mockClear();
    auth.setMe({ ...me, timezone: 'Asia/Tokyo', secondReminderMinutes: 60 });
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith('u1', { timeZone: 'Asia/Tokyo', dayEndHour: 0 }, 60, null);

    rebuild.mockClear();
    auth.setMe({ ...me, timezone: 'Asia/Tokyo', secondReminderMinutes: 60, dayEndHour: 10 });
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith('u1', { timeZone: 'Asia/Tokyo', dayEndHour: 10 }, 60, null);

    rebuild.mockClear();
    applyTheme('marigold');
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it('hands the weekly cheer to the phone when the setting changes and when the app leaves the foreground, and turns it off on sign-out', async () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mockFetch();
    const http = new Http({ native: true, apiBase: '' });
    const device = new DeviceStore();
    const queue = new OfflineQueue(device);
    const api = new ApiClient(http, queue);
    const reminders = new Reminders(api, device);
    vi.spyOn(reminders, 'rebuild').mockResolvedValue();
    const tokens = new TokenStore(http, memorySecureStore().store);
    const auth = new AuthService(api, queue, null, { tokens, reminders });
    const sync = new DeviceSync(auth, api, queue, reminders);
    const push = vi.fn(async (_target: CheerTarget | null) => undefined);
    sync.cheer = { push };
    sync.start();
    await vi.waitFor(() => expect(native.listeners.has('pause')).toBe(true));
    auth.setMe({ ...me, timezone: 'Europe/Berlin' });
    push.mockClear();

    weeklyCheerOn.set(true);
    native.listeners.get('pause')?.(undefined);
    auth.me.set(null);

    expect(push.mock.calls.slice(0, 2)).toEqual([
      [{ timeZone: 'Europe/Berlin', dayEndHour: 0, local: false }],
      [{ timeZone: 'Europe/Berlin', dayEndHour: 0, local: false }],
    ]);
    expect(push.mock.calls.slice(2).every(([target]) => target === null)).toBe(true);
    expect(push.mock.calls.length).toBeGreaterThan(2);
    weeklyCheerOn.set(false);
  });

  it('leaves the phone cheer as it is when the app leaves the foreground before me could load', async () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mockFetch();
    const http = new Http({ native: true, apiBase: '' });
    const device = new DeviceStore();
    const queue = new OfflineQueue(device);
    const api = new ApiClient(http, queue);
    const reminders = new Reminders(api, device);
    vi.spyOn(reminders, 'rebuild').mockResolvedValue();
    const tokens = new TokenStore(http, memorySecureStore().store);
    const auth = new AuthService(api, queue, null, { tokens, reminders });
    weeklyCheerOn.set(true);
    const sync = new DeviceSync(auth, api, queue, reminders);
    const push = vi.fn(async (_target: CheerTarget | null) => undefined);
    sync.cheer = { push };
    sync.start();
    await vi.waitFor(() => expect(native.listeners.has('pause')).toBe(true));

    native.listeners.get('pause')?.(undefined);
    sync.rebuildReminders();

    expect(push).not.toHaveBeenCalled();
    weeklyCheerOn.set(false);
    expect(push).toHaveBeenCalledWith(null);
  });

  it('pauses the phone reminders while the consent is withdrawn and rebuilds them after agreeing again', () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mockFetch();
    const http = new Http({ native: true, apiBase: '' });
    const device = new DeviceStore();
    const queue = new OfflineQueue(device);
    const api = new ApiClient(http, queue);
    const reminders = new Reminders(api, device);
    const rebuild = vi.spyOn(reminders, 'rebuild').mockResolvedValue();
    const pause = vi.spyOn(reminders, 'pause').mockResolvedValue();
    const tokens = new TokenStore(http, memorySecureStore().store);
    const auth = new AuthService(api, queue, null, { tokens, reminders });
    new DeviceSync(auth, api, queue, reminders);
    auth.setMe(me);
    rebuild.mockClear();

    const withdrawn = {
      ...me.consent,
      given: false,
      withdrawnAt: '2026-11-19T10:00:00Z',
      deletesAt: '2026-12-19T10:00:00Z',
    };
    auth.setMe({ ...me, consent: withdrawn });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(rebuild).not.toHaveBeenCalled();

    auth.setMe(me);
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it('rebuilds with the new Today order once me holds it, so the widget follows a rearranged list', () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    mockFetch();
    const http = new Http({ native: true, apiBase: '' });
    const device = new DeviceStore();
    const queue = new OfflineQueue(device);
    const api = new ApiClient(http, queue);
    const reminders = new Reminders(api, device);
    const rebuild = vi.spyOn(reminders, 'rebuild').mockResolvedValue();
    const tokens = new TokenStore(http, memorySecureStore().store);
    const auth = new AuthService(api, queue, null, { tokens, reminders });
    new DeviceSync(auth, api, queue, reminders);
    auth.setMe(me);
    rebuild.mockClear();

    auth.setMe({ ...me, todayOrder: [`h:${uid(2)}`, `r:${uid(1)}`] });
    auth.setMe({ ...me, todayOrder: [`h:${uid(2)}`, `r:${uid(1)}`] });

    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith('u1', dayClock(me), 0, [`h:${uid(2)}`, `r:${uid(1)}`]);
  });

  describe('syncing the queue', () => {
    const edit = { habitId: uid(1), date: '2026-11-01', completed: true };
    const putUrl = `/api/habits/${uid(1)}/days/2026-11-01`;

    async function setup(nativeBuild: boolean) {
      (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
      native.listeners.clear();
      const fetch = mockFetch();
      const http = new Http({ native: nativeBuild, apiBase: '' });
      const device = new DeviceStore();
      const queue = new OfflineQueue(device);
      const api = new ApiClient(http, queue);
      const reminders = nativeBuild ? new Reminders(api, device) : null;
      const rebuild = reminders ? vi.spyOn(reminders, 'rebuild').mockResolvedValue() : null;
      const auth = new AuthService(
        api,
        queue,
        null,
        reminders ? { tokens: new TokenStore(http, memorySecureStore().store), reminders } : null,
      );
      const sync = new DeviceSync(auth, api, queue, reminders);
      sync.start();
      return { fetch, queue, auth, sync, rebuild, device, api };
    }

    async function queueFailedEdit(ctx: Awaited<ReturnType<typeof setup>>) {
      ctx.auth.setMe(me);
      await ctx.queue.add(edit);
      (await ctx.fetch.next('PUT', putUrl)).fail();
      await vi.waitFor(() => expect(ctx.queue.pending.get()).toBe(1));
    }

    afterEach(() => {
      vi.restoreAllMocks();
      localStorage.clear();
      reminderNames.set(false);
    });

    it('replays a waiting edit when the browser comes back online', async () => {
      const ctx = await setup(false);
      await queueFailedEdit(ctx);

      window.dispatchEvent(new Event('online'));

      (await ctx.fetch.next('PUT', putUrl)).respond(200, habit);
      await vi.waitFor(() => expect(ctx.queue.pending.get()).toBe(0));
    });

    it('sends int ids queued after the device migration (an old tab) under their current ids', async () => {
      const ctx = await setup(false);
      await ctx.device.addEdit(me.id, { habitId: '12', date: '2026-11-01', completed: true });
      await ctx.device.addEdit(me.id, {
        kind: 'note',
        date: '2026-11-01',
        body: { text: 'ok', mood: 'custom:5' },
      });

      ctx.auth.setMe(me);

      (
        await ctx.fetch.next('PUT', `/api/habits/${await legacyId('habit', 12)}/days/2026-11-01`)
      ).respond(200, habit);
      const note = await ctx.fetch.next('PUT', '/api/day-notes/2026-11-01');
      expect(note.body).toEqual({ text: 'ok', mood: `custom:${await legacyId('mood', 5)}` });
      note.respond(200, { date: '2026-11-01', text: 'ok', mood: null });
      await vi.waitFor(() => expect(ctx.queue.pending.get()).toBe(0));
    });

    it("sends a no-account user's int ids queued after the device migration under the ids it renumbered them to", async () => {
      const ctx = await setup(false);
      const local = new LocalStore();
      await local.replace({
        profile: { userId: me.id, legacyIds: { habit: { '12': uid(1) }, routine: {}, mood: {} } },
      } as unknown as LocalData);
      ctx.api.handOverIds = storedIds(local);
      await ctx.device.addEdit(me.id, { habitId: '12', date: '2026-11-01', completed: true });

      ctx.auth.setMe(me);

      (await ctx.fetch.next('PUT', putUrl)).respond(200, habit);
      await vi.waitFor(() => expect(ctx.queue.pending.get()).toBe(0));
    });

    it('reloads me and replays a waiting edit when the app resumes', async () => {
      const ctx = await setup(true);
      await vi.waitFor(() => expect(native.listeners.has('resume')).toBe(true));
      await queueFailedEdit(ctx);

      native.listeners.get('resume')?.(undefined);

      (await ctx.fetch.next('GET', '/api/me')).respond(200, me);
      (await ctx.fetch.next('PUT', putUrl)).respond(200, habit);
      await vi.waitFor(() => expect(ctx.queue.pending.get()).toBe(0));
    });

    it('counts an edit the server refuses as dropped, bumps synced and clears the queue', async () => {
      const ctx = await setup(false);
      ctx.auth.setMe(me);
      await ctx.queue.add(edit);

      (await ctx.fetch.next('PUT', putUrl)).respond(404, { title: 'Not found', status: 404 });

      await vi.waitFor(() => expect(ctx.sync.dropped.get()).toBe(1));
      expect(ctx.sync.synced.get()).toBe(1);
      expect(ctx.queue.pending.get()).toBe(0);
    });

    it('does nothing when nobody is signed in', async () => {
      const ctx = await setup(true);
      ctx.rebuild?.mockClear();

      await ctx.sync.sync();

      expect(ctx.fetch.all).toEqual([]);
      expect(ctx.rebuild).not.toHaveBeenCalled();
    });

    it('still rebuilds the reminders and resolves when the replay itself fails', async () => {
      const ctx = await setup(true);
      ctx.auth.setMe(me);
      ctx.rebuild?.mockClear();
      vi.spyOn(ctx.queue, 'replay').mockRejectedValue(new Error('storage unavailable'));

      await expect(ctx.sync.sync()).resolves.toBeUndefined();

      expect(ctx.rebuild).toHaveBeenCalledTimes(1);
      expect(ctx.sync.synced.get()).toBe(0);
    });

    it('rebuilds the reminders when the habit-name setting changes', async () => {
      const ctx = await setup(true);
      ctx.auth.setMe(me);
      ctx.rebuild?.mockClear();

      reminderNames.set(true);

      expect(ctx.rebuild).toHaveBeenCalledTimes(1);
    });
  });

  describe('automatic time zone', () => {
    function setup(timeZone = 'America/Halifax') {
      (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
      const fetch = mockFetch();
      const http = new Http({ native: false, apiBase: '' });
      const queue = new OfflineQueue(new DeviceStore());
      const api = new ApiClient(http, queue);
      const auth = new AuthService(api, queue, null, null);
      new DeviceSync(auth, api, queue, null);
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        timeZone,
      } as Intl.ResolvedDateTimeFormatOptions);
      return { fetch, auth };
    }

    afterEach(() => {
      vi.restoreAllMocks();
      localStorage.clear();
    });

    const patches = (fetch: ReturnType<typeof mockFetch>) =>
      fetch.all.filter((call) => call.method === 'PATCH');

    it("sends the device's zone once when the account's zone was never set, and keeps the answer", async () => {
      const { fetch, auth } = setup();
      const fresh = { ...me, timezone: 'UTC', timezoneSet: false };
      auth.setMe(fresh);

      const patch = await fetch.next('PATCH', '/api/me');
      expect(patch.body).toEqual({ timezone: 'America/Halifax' });
      patch.respond(200, { ...fresh, timezone: 'America/Halifax', timezoneSet: true });
      await vi.waitFor(() => expect(auth.me.get()?.timezone).toBe('America/Halifax'));

      auth.setMe({ ...fresh, graceDaysPerWeek: 2 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(fetch.all.filter((call) => call.method === 'PATCH')).toHaveLength(1);
    });

    it('never changes a zone the user picked', async () => {
      const { fetch, auth } = setup();
      auth.setMe({ ...me, timezoneSet: true });

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(fetch.all.filter((call) => call.method === 'PATCH')).toHaveLength(0);
    });

    it('claims only once per user on this device, so a UTC the user saved later is kept', async () => {
      const first = setup();
      first.auth.setMe({ ...me, timezone: 'UTC', timezoneSet: false });
      (await first.fetch.next('PATCH', '/api/me')).respond(200, {
        ...me,
        timezone: 'America/Halifax',
      });
      await vi.waitFor(() => expect(first.auth.me.get()?.timezone).toBe('America/Halifax'));
      vi.unstubAllGlobals();
      vi.restoreAllMocks();

      const next = setup();
      next.auth.setMe({ ...me, timezone: 'UTC', timezoneSet: false });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(patches(next.fetch)).toHaveLength(0);
    });

    it('tries again at the next app start when the server refused the first claim', async () => {
      const first = setup();
      first.auth.setMe({ ...me, timezone: 'UTC', timezoneSet: false });
      (await first.fetch.next('PATCH', '/api/me')).respond(500, { title: 'Server error' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(first.auth.me.get()?.timezone).toBe('UTC');
      vi.unstubAllGlobals();
      vi.restoreAllMocks();

      const next = setup();
      next.auth.setMe({ ...me, timezone: 'UTC', timezoneSet: false });
      expect((await next.fetch.next('PATCH', '/api/me')).body).toEqual({
        timezone: 'America/Halifax',
      });
    });

    it('does not put the claimed account over a different user who signed in meanwhile', async () => {
      const { fetch, auth } = setup();
      auth.setMe({ ...me, timezone: 'UTC', timezoneSet: false });
      const patch = await fetch.next('PATCH', '/api/me');

      auth.setMe({ ...me, id: 'u2', timezoneSet: true });
      patch.respond(200, { ...me, timezone: 'America/Halifax' });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(auth.me.get()?.id).toBe('u2');
      expect(auth.me.get()?.timezone).toBe(me.timezone);
    });

    it.each(['UTC', 'Etc/UTC'])('does not claim when the device reports %s', async (zone) => {
      const { fetch, auth } = setup(zone);
      auth.setMe({ ...me, timezone: 'UTC', timezoneSet: false });

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(patches(fetch)).toHaveLength(0);
    });
  });

  describe('check-in from a reminder or the widget', () => {
    const today = { userId: 'u1', habitId: uid(1), date: '2026-11-01' };
    const reminderId = 2;
    const twice = {
      ...habit,
      timesPerDay: 2,
      today: { ...habit.today, count: 1, state: 'partial' as const },
    };

    async function setup(issued: object[] | null = [today]) {
      (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
      native.listeners.clear();
      const fetch = mockFetch();
      const http = new Http({ native: true, apiBase: '' });
      const device = new DeviceStore();
      const queue = new OfflineQueue(device);
      const api = new ApiClient(http, queue);
      const reminders = new Reminders(api, device);
      const rebuild = vi.spyOn(reminders, 'rebuild').mockResolvedValue();
      const auth = new AuthService(api, queue, null, {
        tokens: new TokenStore(http, memorySecureStore().store),
        reminders,
      });
      const sync = new DeviceSync(auth, api, queue, reminders);
      auth.setMe(me);
      const paths: string[] = [];
      setNavigator((path) => paths.push(path));
      sync.start();
      await vi.waitFor(() => expect(native.listeners.has('widgetTap')).toBe(true));
      if (issued) {
        localStorage.setItem(issuedKey, JSON.stringify(issued.map((extra) => ({ id: reminderId, ...extra }))));
      }
      return { fetch, sync, paths, device, auth, rebuild, reminders, queue };
    }

    afterEach(() => {
      setNavigator(null);
      localStorage.removeItem(issuedKey);
    });

    const done = (extra: unknown) =>
      native.listeners.get('localNotificationActionPerformed')?.({
        actionId: 'done',
        notification: { id: reminderId, extra },
      });

    it('adds one to the habit through PUT { count }, opens Today and confirms', async () => {
      const { fetch, sync, paths } = await setup();

      done(today);
      (await fetch.next('GET', '/api/habits')).respond(200, [twice]);
      (await fetch.next('GET', '/api/routines')).respond(200, []);
      const put = await fetch.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
      expect(put.body).toEqual({ count: 2 });
      put.respond(200, { ...twice, today: { ...twice.today, count: 2, state: 'done' } });

      await vi.waitFor(() => expect(paths).toEqual(['/today']));
      expect(sync.nativeCheckIn.get()).toEqual({ name: 'Walk' });
    });

    it('offline, finds the habit in the cache and queues the absolute count', async () => {
      const { fetch, sync, paths, device } = await setup();
      await device.saveHabits({ userId: 'u1', habits: [twice] });

      done(today);
      (await fetch.next('GET', '/api/habits')).fail();
      (await fetch.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).fail();

      await vi.waitFor(() => expect(paths).toEqual(['/today']));
      expect(await device.edits('u1')).toMatchObject([
        { habitId: uid(1), date: '2026-11-01', count: 2 },
      ]);
      expect(sync.nativeCheckIn.get()).toEqual({ name: 'Walk' });
    });

    it('checks in a replayed "Done" only once, also when it comes back after Ember restarted', async () => {
      const first = await setup();

      done(today);
      (await first.fetch.next('GET', '/api/habits')).respond(200, [{ ...twice, today: { ...twice.today, count: 0 } }]);
      (await first.fetch.next('GET', '/api/routines')).respond(200, []);
      (await first.fetch.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, twice);
      await vi.waitFor(() => expect(first.sync.nativeCheckIn.get()).toEqual({ name: 'Walk' }));

      const restarted = await setup(null);
      done(today);

      await vi.waitFor(() => expect(restarted.paths).toEqual(['/today']));
      const puts = [...first.fetch.all, ...restarted.fetch.all].filter((call) => call.method === 'PUT');
      expect(puts).toHaveLength(1);
      expect(restarted.sync.nativeCheckIn.get()).toBeNull();
    });

    it('only opens Today for a "Done" this app never issued (forged by another app)', async () => {
      const { fetch, sync, paths } = await setup([]);

      done(today);

      await vi.waitFor(() => expect(paths).toEqual(['/today']));
      expect(fetch.all.filter((call) => call.method === 'PUT')).toEqual([]);
      expect(sync.nativeCheckIn.get()).toBeNull();
    });

    it('forgets the confirmation and the dropped count when the user changes', async () => {
      const { sync, auth, rebuild } = await setup();
      sync.nativeCheckIn.set({ name: 'Walk' });
      sync.dropped.set(2);

      auth.setMe({ ...me, id: 'u2' });
      await vi.waitFor(() => expect(rebuild).toHaveBeenCalledWith('u2', dayClock(me), 0, null));

      expect(sync.nativeCheckIn.get()).toBeNull();
      expect(sync.dropped.get()).toBe(0);
    });

    it('checks in a widget row the same way', async () => {
      const { fetch, paths } = await setup();

      native.listeners.get('widgetTap')?.(today);
      (await fetch.next('GET', '/api/habits')).respond(200, [twice]);
      (await fetch.next('GET', '/api/routines')).respond(200, []);
      (await fetch.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, twice);

      await vi.waitFor(() => expect(paths).toEqual(['/today']));
    });

    it('checks in a widget row stored with an int habit id before UUID ids at the habit it derives to', async () => {
      const { fetch, paths } = await setup();
      const derived = { ...twice, id: await legacyId('habit', 12) };

      native.listeners.get('widgetTap')?.({ ...today, habitId: '12' });
      (await fetch.next('GET', '/api/habits')).respond(200, [derived]);
      (await fetch.next('GET', '/api/routines')).respond(200, []);
      (await fetch.next('PUT', `/api/habits/${derived.id}/days/2026-11-01`)).respond(200, derived);

      await vi.waitFor(() => expect(paths).toEqual(['/today']));
    });

    it("checks in and opens a no-account user's widget rows stored with int ids at the habit the device migration renumbered", async () => {
      const { fetch, paths, reminders } = await setup();
      const local = new LocalStore();
      await local.replace({
        profile: { userId: me.id, legacyIds: { habit: { '12': uid(1) }, routine: {}, mood: {} } },
      } as unknown as LocalData);
      reminders.handOverIds = storedIds(local);

      native.listeners.get('widgetTap')?.({ ...today, habitId: '12' });
      (await fetch.next('GET', '/api/habits')).respond(200, [twice]);
      (await fetch.next('GET', '/api/routines')).respond(200, []);
      (await fetch.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, twice);
      await vi.waitFor(() => expect(paths).toEqual(['/today']));

      native.listeners.get('widgetTap')?.({ ...today, habitId: '12', open: true });
      await vi.waitFor(() => expect(paths).toEqual(['/today', `/today?habit=${uid(1)}`]));
    });

    it('only opens Today at the habit for a widget tap marked open, writing nothing', async () => {
      const { fetch, sync, paths } = await setup();

      native.listeners.get('widgetTap')?.({ ...today, open: true });

      await vi.waitFor(() => expect(paths).toEqual([`/today?habit=${uid(1)}`]));
      expect(fetch.all.filter((call) => call.method !== 'GET')).toEqual([]);
      expect(sync.nativeCheckIn.get()).toBeNull();
    });

    it("replays the widget's pending check-ins after the queue on every sync", async () => {
      const { sync, reminders, queue } = await setup();
      const order: string[] = [];
      const replayWidget = vi.spyOn(reminders, 'replayWidget').mockImplementation(async () => {
        order.push('widget');
      });
      vi.spyOn(queue, 'replay').mockImplementation(async () => {
        order.push('queue');
        return { sent: 0, dropped: 0, remaining: 0 };
      });

      await sync.sync();

      expect(replayWidget).toHaveBeenCalledWith('u1', queue);
      expect(order).toEqual(['queue', 'widget']);
    });

    const send = (source: 'reminder' | 'widget', extra: unknown) =>
      source === 'reminder' ? done(extra) : native.listeners.get('widgetTap')?.(extra);

    it.each([
      ['another user', { ...today, userId: 'u2' }],
      ['a malformed date', { ...today, date: '2026-13-01' }],
      ['a malformed habit id', { ...today, habitId: '1.5' }],
      ['a routine reminder', { userId: 'u1', routineId: uid(1), date: '2026-11-01' }],
    ])('only opens Today for %s, writing nothing', async (_, extra) => {
      for (const source of ['reminder', 'widget'] as const) {
        const { fetch, sync, paths } = await setup([extra]);
        send(source, extra);

        await vi.waitFor(() => expect(paths).toEqual(['/today']));
        expect(fetch.all.filter((call) => call.method === 'PUT')).toEqual([]);
        expect(sync.nativeCheckIn.get()).toBeNull();
        vi.unstubAllGlobals();
      }
    });

    it('only opens Today for a habit the app does not know', async () => {
      const { fetch, sync, paths } = await setup([{ ...today, habitId: uid(99) }]);

      done({ ...today, habitId: uid(99) });
      (await fetch.next('GET', '/api/habits')).respond(200, [twice]);
      (await fetch.next('GET', '/api/routines')).respond(200, []);

      await vi.waitFor(() => expect(paths).toEqual(['/today']));
      expect(fetch.all.filter((call) => call.method === 'PUT')).toEqual([]);
      expect(sync.nativeCheckIn.get()).toBeNull();
    });

    it("opens Today at the habit on a plain tap on its reminder, and plain Today for a routine's or another user's", async () => {
      const { fetch, paths } = await setup();
      const tap = (extra: unknown) =>
        native.listeners.get('localNotificationActionPerformed')?.({
          actionId: 'tap',
          notification: { id: 1, extra },
        });

      tap(today);
      await vi.waitFor(() => expect(paths).toEqual([`/today?habit=${uid(1)}`]));
      tap({ userId: 'u1', routineId: uid(7), date: '2026-11-01' });
      await vi.waitFor(() => expect(paths).toHaveLength(2));
      tap({ ...today, userId: 'u2' });
      await vi.waitFor(() => expect(paths).toHaveLength(3));

      expect(paths).toEqual([`/today?habit=${uid(1)}`, '/today', '/today']);
      expect(fetch.all.filter((call) => call.method !== 'GET')).toEqual([]);
    });

    it("opens the habit's History on a tap on a let-go check-in, writing nothing", async () => {
      const { fetch, paths } = await setup();

      native.listeners.get('localNotificationActionPerformed')?.({
        actionId: 'tap',
        notification: { id: 1, extra: { ...today, habitId: uid(9), letGo: true } },
      });

      await vi.waitFor(() => expect(paths).toEqual([`/history/${uid(9)}`]));
      expect(fetch.all.filter((call) => call.method !== 'GET')).toEqual([]);
    });
  });
});
