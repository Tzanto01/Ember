import { currentLanguage } from '../i18n';
import { openOnWeb } from './browser';

/** A finished browser step of the native Discord sign-in: the one-time code and the PKCE verifier it needs. */
export interface DiscordCode {
  code: string;
  verifier: string;
}

const codePattern = /^[A-Za-z0-9_-]{43}$/;

/** The sign-in this app started: its verifier and the app URL prefix (`{application ID}://auth/discord?`) it ends at. */
let pending: { verifier: string; redirect: string } | null = null;

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Starts the native Discord sign-in (contract "Native Discord sign-in"): a fresh PKCE verifier stays in memory, and the
 * system browser opens `/api/auth/discord/login?client=native` with its S256 challenge and the app's scheme (its
 * application ID, so the staging app's sign-in comes back to the staging app).
 */
export async function startDiscordSignIn(): Promise<void> {
  const { App } = await import('@capacitor/app');
  const scheme = (await App.getInfo()).id;
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64Url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
  pending = { verifier, redirect: `${scheme}://auth/discord?` };
  await openOnWeb(
    `/api/auth/discord/login?client=native&challenge=${challenge}&scheme=${encodeURIComponent(scheme)}&language=${currentLanguage()}`,
  );
}

/**
 * Reads an app URL: `{scheme}://auth/discord?code=…` of the pending sign-in gives the code with its verifier, `…?error=…`
 * gives `'error'`, and both end the pending sign-in. Any other URL, extra parameters, a malformed code or no pending
 * sign-in give null and change nothing.
 */
export function takeDiscordRedirect(url: string): DiscordCode | 'error' | null {
  if (!pending || !url.startsWith(pending.redirect)) return null;
  const params = [...new URLSearchParams(url.slice(pending.redirect.length))];
  if (params.length !== 1) return null;
  const [[name, value]] = params;
  const { verifier } = pending;
  if (name === 'error') {
    pending = null;
    return 'error';
  }
  if (name !== 'code' || !codePattern.test(value)) return null;
  pending = null;
  return { code: value, verifier };
}

/**
 * Listens for the app URL that ends the browser step (`appUrlOpen`), closes the browser and passes the result on.
 * Resolves the function that stops listening.
 */
export async function listenForDiscord(
  onResult: (result: DiscordCode | 'error') => void,
): Promise<() => void> {
  const { App } = await import('@capacitor/app');
  const listener = await App.addListener('appUrlOpen', ({ url }) => {
    const result = takeDiscordRedirect(url);
    if (!result) return;
    void import('@capacitor/browser').then(({ Browser }) => Browser.close()).catch(() => undefined);
    onResult(result);
  });
  return () => void listener.remove();
}
