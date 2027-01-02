import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, toApiError } from './problem';
import type { AuthService } from './auth';
import { env } from './env';
import { forgetUnreachable, guest, lastUnreachable, rememberedMe, rememberMe, signedIn, unreachableMs } from './guards';
import { type Me } from './models';
import { Store } from './store';
import { me } from '@/test/test-support';

function fakeSession(load: () => Promise<Me | null>, consentNeeded = false) {
  let prompted = false;
  return {
    me: new Store<Me | null>(null),
    loadMe: vi.fn(load),
    hasLoadedMe: vi.fn(() => false),
    knownSignedOut: vi.fn(() => false),
    takeConsentPrompt: () => {
      if (prompted) return false;
      prompted = true;
      return consentNeeded;
    },
  } as unknown as AuthService;
}

describe('signedIn guard', () => {
  afterEach(() => forgetUnreachable());

  it('sends a signed-out user to /login with the return URL', async () => {
    const session = fakeSession(async () => null);

    expect(await signedIn('/history?month=2026-10', session)).toBe(
      '/login?returnUrl=%2Fhistory%3Fmonth%3D2026-10',
    );
  });

  it('sends the user to /login with reason=unreachable when me gets no answer, and reason=offline while the device is offline', async () => {
    const failing = () => Promise.reject(new ApiError(0, null));

    expect(await signedIn('/today', fakeSession(failing))).toBe('/login?returnUrl=%2Ftoday&reason=unreachable');
    forgetUnreachable();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await signedIn('/today', fakeSession(failing))).toBe('/login?returnUrl=%2Ftoday&reason=offline');
  });

  it('offers the consent step once per session, then lets the user through', async () => {
    const session = fakeSession(async () => me, true);

    expect(await signedIn('/today', session)).toBe('/consent?returnUrl=%2Ftoday');
    expect(await signedIn('/today', session)).toBeNull();
  });

  it('while consent is withdrawn, sends the data pages to /consent but keeps settings, Fireside and the rest reachable', async () => {
    const withdrawn = { ...me, consent: { ...me.consent, given: false, withdrawnAt: '2026-11-01T10:00:00Z', deletesAt: '2026-12-01T10:00:00Z' } };
    const session = fakeSession(async () => withdrawn);

    for (const url of ['/today', '/history?month=2026-10', '/habits/3/edit', '/routines', '/moments']) {
      expect(await signedIn(url, session)).toBe('/consent');
    }
    for (const url of ['/consent', '/settings/privacy', '/fireside', '/feedback', '/help', '/about', '/moment', '/whats-new']) {
      expect(await signedIn(url, session)).toBeNull();
    }
  });

  it('lets a signed-in user with consent through', async () => {
    expect(await signedIn('/today', fakeSession(async () => me))).toBeNull();
  });

  it('sends a signed-in user to /keep-data while device data waits, but not from the consent or keep-data steps', async () => {
    const upgrading = new Store<'account' | 'local' | 'upgrading'>('upgrading');
    const session = fakeSession(async () => me);

    expect(await signedIn('/today', session, upgrading)).toBe('/keep-data');
    expect(await signedIn('/consent?returnUrl=%2Ftoday', session, upgrading)).toBeNull();
    expect(await signedIn('/keep-data', session, upgrading)).toBeNull();
    expect(await signedIn('/today', session, new Store<'account' | 'local' | 'upgrading'>('account'))).toBeNull();
  });
});

describe('signedIn guard offline', () => {
  beforeEach(() => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    forgetUnreachable();
  });
  const offline = () => Promise.reject(new ApiError(0, null));

  it("lets a user through on today's remembered me when the API can't be reached, and skips the consent step for now", async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    rememberMe(me);
    const session = fakeSession(offline, true);

    expect(await signedIn('/today', session)).toBeNull();
    expect(session.me.get()).toEqual(me);
    expect(await signedIn('/today', session)).toBeNull();
  });

  it('keeps a withdrawn user out of the data pages on the offline path too', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    rememberMe({ ...me, consent: { ...me.consent, given: false, withdrawnAt: '2026-11-01T10:00:00Z', deletesAt: '2026-12-01T10:00:00Z' } });
    const session = fakeSession(offline, true);

    expect(await signedIn('/today', session)).toBe('/consent');
    expect(await signedIn('/settings', session)).toBeNull();
  });

  it('takes the offline path without asking the API again for a while after it was unreachable', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    const session = fakeSession(offline);

    expect(await signedIn('/today', session)).toBe('/login?returnUrl=%2Ftoday&reason=offline');
    session.me.set(me);
    expect(await signedIn('/history', session)).toBeNull();
    expect(session.loadMe).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + unreachableMs);
    await signedIn('/today', session);
    expect(session.loadMe).toHaveBeenCalledTimes(2);
    forgetUnreachable();
    await signedIn('/today', session);
    expect(session.loadMe).toHaveBeenCalledTimes(3);
  });

  it('asks the API again right away once a sign-in succeeded after it was unreachable', async () => {
    const session = fakeSession(offline);
    expect(await signedIn('/today', session)).toBe('/login?returnUrl=%2Ftoday&reason=offline');

    vi.mocked(session.loadMe).mockResolvedValue(me);
    vi.mocked(session.hasLoadedMe).mockReturnValue(true);
    expect(await signedIn('/today', session)).toBeNull();
    expect(session.loadMe).toHaveBeenCalledTimes(2);
  });

  it('remembers me until the hour their day ends', () => {
    rememberMe({ ...me, dayEndHour: 10 });

    expect(rememberedMe(new Date('2026-11-02T08:59:00Z'))?.id).toBe(me.id);
    expect(rememberedMe(new Date('2026-11-02T09:00:00Z'))).toBeNull();
  });

  it('keeps the login redirect for a remembered me from another day, after sign-out, and on a server error', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-02T12:00:00Z'), toFake: ['Date'] });
    rememberMe(me);
    expect(rememberedMe()).toBeNull();
    expect(await signedIn('/today', fakeSession(offline))).toBe('/login?returnUrl=%2Ftoday&reason=offline');

    vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
    forgetUnreachable();
    expect(await signedIn('/today', fakeSession(() => Promise.reject(new ApiError(500, null))))).toBe(
      '/login?returnUrl=%2Ftoday&reason=unreachable',
    );
    rememberMe(null);
    forgetUnreachable();
    expect(await signedIn('/today', fakeSession(offline))).toBe('/login?returnUrl=%2Ftoday&reason=offline');
  });

  it('forgets the remembered me once the server says signed out, so a later offline start asks to sign in', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    rememberMe(me);

    expect(await signedIn('/today', fakeSession(async () => null))).toBe('/login?returnUrl=%2Ftoday');
    expect(await signedIn('/today', fakeSession(offline))).toBe('/login?returnUrl=%2Ftoday&reason=offline');
  });
});

describe('signedIn guard during maintenance', () => {
  afterEach(() => {
    vi.useRealTimers();
    env.native = false;
    localStorage.clear();
    forgetUnreachable();
  });
  const upgrading = (retryAfter: number | null = null) => () =>
    Promise.reject(toApiError(503, { type: 'maintenance' }, new Headers(retryAfter === null ? {} : { 'Retry-After': String(retryAfter) })));

  it('sends a web visit without a remembered me to /login with reason=maintenance', async () => {
    expect(await signedIn('/today', fakeSession(upgrading(7)))).toBe('/login?returnUrl=%2Ftoday&reason=maintenance');
  });

  it('sends a native cold start to /login with reason=maintenance', async () => {
    env.native = true;

    expect(await signedIn('/history', fakeSession(upgrading()))).toBe('/login?returnUrl=%2Fhistory&reason=maintenance');
  });

  it('keeps the maintenance reason, and its Retry-After, within the recently unreachable shortcut', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    const session = fakeSession(upgrading(7));

    expect(await signedIn('/today', session)).toBe('/login?returnUrl=%2Ftoday&reason=maintenance');
    expect(await signedIn('/today', session)).toBe('/login?returnUrl=%2Ftoday&reason=maintenance');
    expect(session.loadMe).toHaveBeenCalledTimes(1);
    expect(lastUnreachable()?.maintenance).toBe(true);
    expect(lastUnreachable()?.retryAfterSeconds).toBe(7);
  });

  it('sends a user signed out after the maintenance answer to sign in, not back to the upgrade wait', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z'), toFake: ['Date'] });
    const session = fakeSession(upgrading(7));
    expect(await signedIn('/today', session)).toBe('/login?returnUrl=%2Ftoday&reason=maintenance');

    vi.mocked(session.loadMe).mockResolvedValue(null);
    vi.mocked(session.knownSignedOut).mockReturnValue(true);
    expect(await signedIn('/today', session)).toBe('/login?returnUrl=%2Ftoday');
  });

  it('gives a plain network failure reason=unreachable and forgets the maintenance answer', async () => {
    const session = fakeSession(upgrading(7));
    await signedIn('/today', session);
    forgetUnreachable();
    expect(lastUnreachable()).toBeNull();

    expect(await signedIn('/today', fakeSession(async () => Promise.reject(new ApiError(0, null))))).toBe(
      '/login?returnUrl=%2Ftoday&reason=unreachable',
    );
    expect(lastUnreachable()?.maintenance).toBe(false);
  });

  it('sends a fallback that finds no update under way to reason=unreachable, and any fallback to reason=offline while offline', async () => {
    const serverDown = () =>
      Promise.reject(toApiError(503, { type: 'maintenance', reason: 'unreachable' }, new Headers({ 'X-Ember-Fallback': '1' })));

    expect(await signedIn('/today', fakeSession(serverDown))).toBe('/login?returnUrl=%2Ftoday&reason=unreachable');
    expect(lastUnreachable()?.maintenance).toBe(true);
    forgetUnreachable();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await signedIn('/today', fakeSession(upgrading(7)))).toBe('/login?returnUrl=%2Ftoday&reason=offline');
  });
});

describe('guest guard', () => {
  it('sends a signed-in user to /today', async () => {
    expect(await guest(fakeSession(async () => me))).toBe('/today');
  });

  it('lets a signed-out user through', async () => {
    expect(await guest(fakeSession(async () => null))).toBeNull();
  });

  it('lets the user through when me cannot be loaded', async () => {
    expect(await guest(fakeSession(async () => Promise.reject(new ApiError(0, null))))).toBeNull();
  });
});
