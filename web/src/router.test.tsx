import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { legacyId } from '@/lib/ids';
import { LocalStore } from '@/lib/local/store';
import type { LocalData } from '@/lib/local/types';
import { type FetchMock, me, mockFetch } from '@/test/test-support';

describe('router guards', () => {
  let mock: FetchMock;

  beforeEach(() => {
    vi.resetModules();
    mock = mockFetch();
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('@/lib/env');
  });

  async function visit(path: string, before?: string) {
    const { routes } = await import('./router');
    const router = createMemoryRouter(routes, {
      initialEntries: before ? [before, path] : [path],
      initialIndex: before ? 1 : 0,
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return router;
  }

  const url = (router: Awaited<ReturnType<typeof visit>>) =>
    router.state.location.pathname + router.state.location.search;

  it('sends a signed-out visit to /today to /login with the return URL', async () => {
    const router = await visit('/today');

    (await mock.next('GET', '/api/me')).respond(401);

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(url(router)).toBe('/login?returnUrl=%2Ftoday');
  });

  it('sends a signed-in visit to /login to /today', async () => {
    const router = await visit('/login');

    (await mock.next('GET', '/api/me')).respond(200, me);

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(url(router)).toBe('/today');
  });

  it('sends a signed-in visit to /login on to a local return URL, and to /today for one off the site', async () => {
    const router = await visit('/login?returnUrl=%2Fdelete-account');
    (await mock.next('GET', '/api/me')).respond(200, me);
    expect(await screen.findByRole('button', { name: 'Delete my account' })).toBeInTheDocument();
    expect(url(router)).toBe('/delete-account');

    await router.navigate('/login?returnUrl=%2F%2Fevil.example');
    expect(url(router)).toBe('/today');
    await router.navigate('/login?returnUrl=https%3A%2F%2Fevil.example');
    expect(url(router)).toBe('/today');
  });

  it('opens /delete-account signed out without asking to sign in, and links it from the privacy policy', async () => {
    const router = await visit('/delete-account');
    (await mock.next('GET', '/api/me')).respond(401);
    expect(await screen.findByRole('heading', { level: 1, name: 'Delete your Ember account' })).toBeInTheDocument();
    expect(url(router)).toBe('/delete-account');

    await router.navigate('/legal/privacy');
    expect(await screen.findByRole('link', { name: 'Delete your account' })).toHaveAttribute('href', '/delete-account');
    await router.navigate('/legal/terms');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Delete your account' })).toBeNull());
  });

  it('shows the update screen in place of the page once the API answers update_required', async () => {
    await visit('/today');

    (await mock.next('GET', '/api/me')).respond(426, { type: 'update_required' });

    const heading = await screen.findByRole('heading', { level: 1, name: 'A new version of Ember is ready' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).toBeNull();
  });

  it('sends /today on an offline device to the offline login with a single wait for the API', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const router = await visit('/today');

    (await mock.next('GET', '/api/me')).fail();

    expect(await screen.findByRole('heading', { name: 'You may be offline' })).toBeInTheDocument();
    expect(url(router)).toBe('/login?returnUrl=%2Ftoday&reason=offline');
    expect(mock.all.filter((call) => call.url === '/api/me')).toHaveLength(1);
  });

  it('Try again on the offline login asks the API again right away, says when it still fails, and goes on once it answers', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const router = await visit('/today');
    (await mock.next('GET', '/api/me')).fail();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    (await mock.next('GET', '/api/me')).fail();
    expect(await screen.findByText('You still seem to be offline. Check your connection and try again.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    (await mock.next('GET', '/api/me')).respond(200, me);

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(url(router)).toBe('/today');
  });

  describe('during an upgrade', () => {
    const upgrade = (retryAfter: number) => ({
      status: 503,
      body: { type: 'maintenance', title: 'Ember is resting', status: 503 },
      headers: { 'X-Ember-Fallback': '1', 'Retry-After': String(retryAfter) },
    });
    const meCalls = () => mock.all.filter((call) => call.url === '/api/me').length;

    async function flush(ms = 0) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    }

    async function serve(answer: (url: string) => { status: number; body?: unknown; headers?: Record<string, string> } | 'fail') {
      for (let round = 0; round < 8; round++) {
        const open = mock.pending.splice(0).filter((call) => call.url.startsWith('/api/'));
        for (const call of open) {
          const result = answer(call.url);
          if (result === 'fail') call.fail();
          else call.respond(result.status, result.body, result.headers);
        }
        await flush();
      }
    }

    const signedInAnswers = (url: string) => {
      if (url === '/api/me') return { status: 200, body: me };
      if (url === '/api/stats/weekly') return { status: 200, body: { totalDone: 0, totalPossible: 0, headline: '', footer: '', habits: [] } };
      return { status: 200, body: [] };
    };

    const title = 'Ember is updating';

    beforeEach(async () => {
      await Promise.all([import('./pages/login'), import('./pages/today'), import('./pages/legal')]);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    it('shows the upgrade screen without a guest check, retries by itself without growing the history, and goes on to the return URL once the API answers', async () => {
      const router = await visit('/today', '/legal/terms');
      await flush();
      await serve(() => upgrade(5));

      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      expect(url(router)).toBe('/login?returnUrl=%2Ftoday&reason=maintenance');
      expect(meCalls()).toBe(1);

      await flush(4_999);
      expect(meCalls()).toBe(1);
      await flush(1);
      expect(meCalls()).toBe(2);
      await serve(() => upgrade(5));
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();

      await flush(5_000);
      expect(meCalls()).toBe(3);
      await serve(signedInAnswers);

      expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
      expect(url(router)).toBe('/today');
      await act(async () => {
        await router.navigate(-1);
      });
      await serve(signedInAnswers);
      expect(url(router)).toBe('/today');
      await act(async () => {
        await router.navigate(-1);
      });
      await serve(signedInAnswers);
      expect(url(router)).toBe('/legal/terms');
    });

    it('shows the normal sign-in form when the retry finds the user signed out', async () => {
      const router = await visit('/today');
      await flush();
      await serve(() => upgrade(5));
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();

      await flush(5_000);
      await serve(() => ({ status: 401 }));

      expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
      expect(url(router)).toBe('/login?returnUrl=%2Ftoday');
    });

    it('shows the offline state when the retry fails while the device went offline', async () => {
      const router = await visit('/today');
      await flush();
      await serve(() => upgrade(5));
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();

      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      await flush(5_000);
      await serve(() => 'fail');

      expect(screen.getByRole('heading', { name: 'You may be offline' })).toBeInTheDocument();
      expect(url(router)).toBe('/login?returnUrl=%2Ftoday&reason=offline');
    });

    it('names the minutes of an update, switches to the server-down screen when the fallback says so, and keeps retrying by itself until the API answers', async () => {
      const fallback = (body: object, retryAfter: number) => ({
        status: 503,
        body: { type: 'maintenance', status: 503, ...body },
        headers: { 'X-Ember-Fallback': '1', 'Retry-After': String(retryAfter) },
      });
      const router = await visit('/today');
      await flush();
      await serve(() => fallback({ title: 'Ember is updating', reason: 'updating', minutes: 3 }, 60));

      expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
      expect(screen.getByText("Please be patient, it's usually back within 3 minutes.")).toBeInTheDocument();

      await flush(30_000);
      await serve(() => fallback({ reason: 'unreachable' }, 120));
      const down = "The Ember server can't be reached right now";
      expect(screen.getByRole('heading', { level: 1, name: down })).toBeInTheDocument();
      expect(url(router)).toBe('/login?returnUrl=%2Ftoday&reason=unreachable');
      expect(screen.queryByText(/offline/)).toBeNull();

      await flush(30_000);
      await serve(() => 'fail');
      expect(screen.getByRole('heading', { level: 1, name: down })).toBeInTheDocument();
      expect(meCalls()).toBe(3);

      await flush(20_000);
      expect(meCalls()).toBe(4);
      await serve(signedInAnswers);
      expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
      expect(url(router)).toBe('/today');
    });
  });

  it('shows the start screen to a signed-out visitor at /: three ways in, then the app and the moment', async () => {
    const router = await visit('/');

    (await mock.next('GET', '/api/me')).respond(401);

    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome to Ember' })).toBeInTheDocument();
    const expected = [
      ['Start without an account', '/local'],
      ['Create account', '/signup'],
      ['Sign in', '/login'],
      ['Get the app', '/download'],
      ['I need a moment', '/moment'],
      ['Find a crisis line', '/help'],
    ];
    const links = expected.map(([name]) => screen.getByRole('link', { name }));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(expected.map(([, href]) => href));
    links.slice(1).forEach((link, index) => {
      expect(links[index].compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    expect(screen.queryByRole('img')).toBeNull();
    expect(url(router)).toBe('/');
  });

  it('sends a signed-in visitor at / to /today', async () => {
    const router = await visit('/');

    (await mock.next('GET', '/api/me')).respond(200, me);

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(url(router)).toBe('/today');
  });

  it('sends / straight to /today in the Android app', async () => {
    vi.doMock('@/lib/env', async (load) => ({
      env: { ...(await load<typeof import('@/lib/env')>()).env, native: true },
    }));
    const router = await visit('/');

    (await mock.next('GET', '/api/me')).respond(401);

    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(url(router)).toBe('/login?returnUrl=%2Ftoday');
  });

  it('shows the download page without asking who is signed in', async () => {
    const router = await visit('/download');

    expect(await screen.findByRole('heading', { level: 1, name: 'Get Ember' })).toBeInTheDocument();
    expect(url(router)).toBe('/download');
    expect(mock.all.some((call) => call.url === '/api/me')).toBe(false);
  });

  it('sends an old /year link to the year view of History and switches back to the month', async () => {
    const user = userEvent.setup();
    const router = await visit('/year');
    (await mock.next('GET', '/api/me')).respond(200, me);

    expect(await screen.findByRole('heading', { level: 1, name: 'Your year' })).toBeInTheDocument();
    expect(url(router)).toBe('/history/year');
    const views = screen.getByRole('navigation', { name: 'History view' });
    expect(within(views).getByRole('link', { name: 'Year' })).toHaveAttribute('aria-current', 'page');

    await user.click(within(views).getByRole('link', { name: 'Month' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();
    expect(url(router)).toBe('/history');
    const month = within(screen.getByRole('navigation', { name: 'History view' })).getByRole('link', { name: 'Month' });
    expect(month).toHaveAttribute('aria-current', 'page');
  });

  it('opens a push link with an int habit id from before UUID ids at the habit it derives to', async () => {
    const router = await visit('/history/12');
    (await mock.next('GET', '/api/me')).respond(200, me);

    const derived = await legacyId('habit', 12);
    await waitFor(() => expect(url(router)).toBe(`/history/${derived}`));
  });

  it('opens a link with an int habit id in no-account mode at the habit the device migration renumbered', async () => {
    (globalThis as unknown as { indexedDB: unknown }).indexedDB = new IDBFactory();
    const renumbered = '01900000-0000-7000-8000-000000000012';
    await new LocalStore().replace({
      profile: { userId: me.id, legacyIds: { habit: { '12': renumbered }, routine: {}, mood: {} } },
    } as unknown as LocalData);
    localStorage.setItem('ember.mode', 'local');
    try {
      const router = await visit('/history/12');
      (await mock.next('GET', '/api/me')).respond(200, me);

      await waitFor(() => expect(url(router)).toBe(`/history/${renumbered}`));
    } finally {
      localStorage.removeItem('ember.mode');
    }
  });

  it('shows a routine form its way up to Routines, then Today, with the Today tab lit throughout', async () => {
    const user = userEvent.setup();
    const router = await visit('/routines/new');
    (await mock.next('GET', '/api/me')).respond(200, me);
    (await mock.next('GET', '/api/routines')).respond(200, []);
    (await mock.next('GET', '/api/habits')).respond(200, []);
    const tab = (name: string) =>
      within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name });

    expect(await screen.findByRole('heading', { level: 1, name: 'New routine' })).toBeInTheDocument();
    expect(tab('Today')).toHaveAttribute('aria-current', 'page');
    expect(tab('Settings')).not.toHaveAttribute('aria-current');

    await user.click(screen.getByRole('link', { name: 'Back to routines' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Routines' })).toBeInTheDocument();
    expect(url(router)).toBe('/routines');
    expect(tab('Today')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Back to Today' })).toHaveAttribute('href', '/today');
  });

  it('shows the not-found page for an unknown address in the public shell to a guest', async () => {
    await visit('/no/such/page');
    (await mock.next('GET', '/api/me')).respond(401);

    expect(
      await screen.findByRole('heading', { name: 'This page wandered off' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
  });

  it('shows /help without waiting for an API that does not answer, then adds the app nav once it does', async () => {
    await visit('/help');
    const request = await mock.next('GET', '/api/me');

    expect(await screen.findByRole('heading', { level: 1 }, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();

    request.respond(200, me);
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it.each(['/help', '/feedback', '/no/such/page'])(
    'keeps the app nav on %s for a signed-in user',
    async (path) => {
      const router = await visit(path);
      (await mock.next('GET', '/api/me')).respond(200, me);

      const nav = await screen.findByRole('navigation', { name: 'Main' });
      expect(within(nav).getByRole('link', { name: 'Today' })).toHaveAttribute('href', '/today');
      expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
      expect(url(router)).toBe(path);
    },
  );
});
