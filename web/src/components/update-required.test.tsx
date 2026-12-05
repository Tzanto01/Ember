import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { betaUpdate } from '@/lib/native/updater';
import { mockFetch } from '@/test/test-support';
import { playStoreUrl, UpdateRequired } from './update-required';

const native = vi.hoisted(() => ({
  beta: false,
  resume: null as (() => void) | null,
  updater: {
    canInstall: vi.fn(),
    openInstallSettings: vi.fn(),
    downloadAndInstall: vi.fn(),
    addListener: vi.fn(),
  },
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isPluginAvailable: (name: string) => native.beta && name === 'EmberUpdater' },
  registerPlugin: () => native.updater,
}));

vi.mock('@capacitor/app', () => ({
  App: {
    getInfo: async () => ({ build: '3', version: '0.9.0-beta.2' }),
    addListener: async (_event: string, listener: () => void) => {
      native.resume = listener;
      return { remove: async () => undefined };
    },
  },
}));

vi.mock('@/lib/env', () => ({
  env: {
    native: true,
    apiBase: 'https://beta.example.test',
    webOrigin: 'https://beta.example.test',
  },
}));

const startup = vi.hoisted(() => ({ reloadIntoCurrentBuild: vi.fn(async () => undefined) }));
vi.mock('@/lib/startup', () => startup);

const manifestUrl = 'https://beta.example.test/download/latest.json';

describe('UpdateRequired', () => {
  beforeEach(() => {
    native.beta = false;
    native.resume = null;
    env.native = true;
    betaUpdate.set({ update: null, dismissed: 0, phase: 'offer', percent: null });
    native.updater.canInstall.mockResolvedValue({ value: true });
    native.updater.downloadAndInstall.mockResolvedValue(undefined);
    native.updater.addListener.mockResolvedValue({ remove: async () => undefined });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('focuses its heading and links the Play listing in the Play build', () => {
    render(<UpdateRequired />);

    expect(screen.getByRole('heading', { level: 1, name: 'Please update Ember' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Open Google Play' })).toHaveAttribute(
      'href',
      playStoreUrl,
    );
  });

  it('offers the newer build through the beta install once the manifest names one', async () => {
    native.beta = true;
    const f = mockFetch();
    render(<UpdateRequired />);
    expect(screen.getByRole('status')).toHaveTextContent('Looking for the new version…');

    await act(async () =>
      (await f.next('GET', manifestUrl)).respond(200, {
        versionCode: 4,
        versionName: '0.9.0-beta.3',
        url: 'https://beta.example.test/download/ember-beta.apk',
        sha256: 'ab'.repeat(32),
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Update now' }));

    expect(native.updater.downloadAndInstall).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://beta.example.test/download/ember-beta.apk' }),
    );
    expect(screen.queryByRole('link', { name: 'Open Google Play' })).toBeNull();
  });

  describe('in the beta app while no update is known', () => {
    const newer = {
      versionCode: 4,
      versionName: '0.9.0-beta.3',
      url: 'https://beta.example.test/download/ember-beta.apk',
      sha256: 'ab'.repeat(32),
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

    async function openWithFailedCheck() {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      native.beta = true;
      const f = mockFetch();
      render(<UpdateRequired />);
      await act(async () => (await f.next('GET', manifestUrl)).respond(500));
      return f;
    }

    async function returnToApp({ required = true } = {}) {
      await vi
        .waitFor(() => expect(native.resume).not.toBeNull(), {
          interval: 1,
          timeout: required ? 1000 : 200,
        })
        .catch((error: unknown) => {
          if (required) throw error;
        });
      await act(async () => native.resume?.());
    }

    const advance = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

    it('offers "Update now" when a return to the app finds the newer build after a failed check', async () => {
      const f = await openWithFailedCheck();

      await advance(11_000);
      await returnToApp();
      await act(async () => (await f.next('GET', manifestUrl)).respond(200, newer));

      expect(screen.getByRole('button', { name: 'Update now' })).toBeInTheDocument();
    });

    it('checks again a minute after a failed check without any return to the app', async () => {
      const f = await openWithFailedCheck();

      await advance(60_000);

      await act(async () => (await f.next('GET', manifestUrl)).respond(200, newer));
      expect(screen.getByRole('button', { name: 'Update now' })).toBeInTheDocument();
    });

    it('sends no further manifest request once an update is offered', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      native.beta = true;
      const f = mockFetch();
      render(<UpdateRequired />);
      await act(async () => (await f.next('GET', manifestUrl)).respond(200, newer));

      await advance(120_000);
      await returnToApp({ required: false });
      await settle();

      expect(f.all).toHaveLength(1);
    });

    it('sends no request for a return less than 10 seconds after the last check', async () => {
      const f = await openWithFailedCheck();

      await advance(5_000);
      await returnToApp({ required: false });
      await settle();

      expect(f.all).toHaveLength(1);
    });

    it('sends no request on the minute tick while a check is still pending', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      native.beta = true;
      const f = mockFetch();
      render(<UpdateRequired />);
      await vi.waitFor(() => expect(f.all).toHaveLength(1), { interval: 1 });

      await advance(60_000);
      await settle();

      expect(f.all).toHaveLength(1);
    });

    it('says it keeps trying and checks again when the manifest names the installed build', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
      native.beta = true;
      const f = mockFetch();
      render(<UpdateRequired />);
      await act(async () =>
        (await f.next('GET', manifestUrl)).respond(200, { ...newer, versionCode: 3 }),
      );

      expect(screen.getByRole('status')).toHaveTextContent(
        "The update isn't reachable yet. Ember keeps trying by itself.",
      );
      await advance(60_000);
      await f.next('GET', manifestUrl);
    });

    it('never sends the user to a manual download across failed checks', async () => {
      const f = await openWithFailedCheck();
      expect(screen.getByRole('status')).toHaveTextContent(
        "The update isn't reachable yet. Ember keeps trying by itself.",
      );

      await advance(60_000);
      await act(async () => (await f.next('GET', manifestUrl)).respond(500));

      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('Ember keeps trying by itself.');
    });

    it('continues an install that waited for the install permission when the user returns with it granted', async () => {
      const f = await openWithFailedCheck();
      await advance(60_000);
      await act(async () => (await f.next('GET', manifestUrl)).respond(200, newer));
      native.updater.canInstall.mockResolvedValue({ value: false });
      await userEvent.click(screen.getByRole('button', { name: 'Update now' }));
      await vi.waitFor(() => expect(native.updater.openInstallSettings).toHaveBeenCalled(), {
        interval: 1,
      });
      native.updater.canInstall.mockResolvedValue({ value: true });

      await returnToApp();

      await vi.waitFor(
        () =>
          expect(native.updater.downloadAndInstall).toHaveBeenCalledWith(
            expect.objectContaining({ url: newer.url }),
          ),
        { interval: 1 },
      );
    });
  });

  it('on the web says a new version is ready and reloads into it once, without sending anyone to a store', async () => {
    env.native = false;
    render(<UpdateRequired />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'A new version of Ember is ready' }),
    ).toHaveFocus();
    expect(screen.queryByRole('link')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Reload Ember' }));
    await userEvent.click(screen.getByRole('button', { name: 'Reloading…' }));

    expect(startup.reloadIntoCurrentBuild).toHaveBeenCalledOnce();
  });
});
