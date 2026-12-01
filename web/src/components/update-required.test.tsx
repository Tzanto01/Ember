import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { betaUpdate } from '@/lib/native/updater';
import { mockFetch } from '@/test/test-support';
import { playStoreUrl, UpdateRequired } from './update-required';

const native = vi.hoisted(() => ({
  beta: false,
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
  App: { getInfo: async () => ({ build: '3', version: '0.9.0-beta.2' }) },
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
    env.native = true;
    betaUpdate.set({ update: null, dismissed: 0, phase: 'offer', percent: null });
    native.updater.canInstall.mockResolvedValue({ value: true });
    native.updater.downloadAndInstall.mockResolvedValue(undefined);
    native.updater.addListener.mockResolvedValue({ remove: async () => undefined });
  });

  afterEach(() => {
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
    expect(screen.getByRole('link', { name: 'Get the new version' })).toHaveAttribute(
      'href',
      'https://beta.example.test/download',
    );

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
