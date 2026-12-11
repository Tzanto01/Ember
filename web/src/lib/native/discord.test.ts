import { beforeEach, describe, expect, it, vi } from 'vitest';
import { inGerman } from '@/test/test-utils';
import { listenForDiscord, startDiscordSignIn, takeDiscordRedirect } from './discord';

const native = vi.hoisted(() => ({
  appId: 'app.ember.habits',
  opened: [] as string[],
  closed: 0,
  appUrlOpen: null as ((event: { url: string }) => void) | null,
}));

vi.mock('@capacitor/browser', () => ({
  Browser: {
    open: async ({ url }: { url: string }) => void native.opened.push(url),
    close: async () => { native.closed++; },
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    getInfo: async () => ({ id: native.appId }),
    addListener: async (_event: string, listener: (event: { url: string }) => void) => {
      native.appUrlOpen = listener;
      return { remove: async () => undefined };
    },
  },
}));

const code = 'A'.repeat(42) + '_';

async function sha256Url(text: string): Promise<string> {
  const hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  );
  return btoa(String.fromCharCode(...hash))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('native Discord sign-in', () => {
  beforeEach(() => {
    native.opened = [];
    native.closed = 0;
    for (const scheme of ['app.ember.habits', 'app.ember.habits.staging'])
      takeDiscordRedirect(`${scheme}://auth/discord?error=reset`);
    native.appId = 'app.ember.habits';
  });

  it('opens the browser with the S256 challenge of a verifier the code redirect hands back', async () => {
    await startDiscordSignIn();

    const opened = new URL(native.opened[0], 'https://origin.test');
    expect(opened.pathname).toBe('/api/auth/discord/login');
    expect(opened.searchParams.get('client')).toBe('native');
    expect(opened.searchParams.get('scheme')).toBe('app.ember.habits');
    expect(opened.searchParams.get('language')).toBe('en');
    const result = takeDiscordRedirect(`app.ember.habits://auth/discord?code=${code}`);
    if (!result || result === 'error') throw new Error('expected a code');
    expect(result.code).toBe(code);
    expect(result.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(opened.searchParams.get('challenge')).toBe(await sha256Url(result.verifier));
  });

  it('carries the German app language to the sign-in URL', async () => {
    await inGerman();
    await startDiscordSignIn();

    expect(new URL(native.opened[0], 'https://origin.test').searchParams.get('language')).toBe('de');
  });

  it('passes on the app URL with the code once, closes the browser and ignores foreign URLs', async () => {
    const results: unknown[] = [];
    await listenForDiscord((result) => results.push(result));
    await startDiscordSignIn();

    for (const url of [
      `evil.app://auth/discord?code=${code}`,
      `app.ember.habits://auth/other?code=${code}`,
      `app.ember.habits://auth/discord?code=${code}&returnUrl=/x`,
      'app.ember.habits://auth/discord?code=short',
      `app.ember.habits://auth/discordx?code=${code}`,
    ])
      native.appUrlOpen!({ url });
    expect(results).toEqual([]);

    native.appUrlOpen!({ url: `app.ember.habits://auth/discord?code=${code}` });
    native.appUrlOpen!({ url: `app.ember.habits://auth/discord?code=${code}` });

    expect(results).toEqual([{ code, verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) }]);
    await vi.waitFor(() => expect(native.closed).toBe(1));
  });

  it('sends the staging app scheme and takes the code only at it', async () => {
    native.appId = 'app.ember.habits.staging';
    await startDiscordSignIn();

    expect(new URL(native.opened[0], 'https://origin.test').searchParams.get('scheme')).toBe('app.ember.habits.staging');
    expect(takeDiscordRedirect(`app.ember.habits://auth/discord?code=${code}`)).toBeNull();
    expect(takeDiscordRedirect(`app.ember.habits.staging://auth/discord?code=${code}`)).toEqual({
      code,
      verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
  });

  it('reports the error redirect, which ends the pending sign-in', async () => {
    expect(takeDiscordRedirect(`app.ember.habits://auth/discord?code=${code}`)).toBeNull();
    await startDiscordSignIn();

    expect(takeDiscordRedirect('app.ember.habits://auth/discord?error=discord')).toBe('error');
    expect(takeDiscordRedirect(`app.ember.habits://auth/discord?code=${code}`)).toBeNull();
  });
});
