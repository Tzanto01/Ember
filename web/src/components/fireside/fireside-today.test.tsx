import { useQueryClient } from '@tanstack/react-query';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { patchFireside, type Fireside, type FiresideFriend } from '@/lib/fireside';
import { auth } from '@/lib/services';
import { me, mockFetch } from '@/test/test-support';
import { renderPage } from '@/test/test-utils';
import { FiresideToday } from './fireside-today';

const friend = (over: Partial<FiresideFriend> = {}): FiresideFriend => ({
  id: 7,
  name: 'Mara',
  asking: false,
  checkedInToday: null,
  muted: false,
  shareFlame: false,
  renamedFrom: null,
  joinedViaMyCode: false,
  canSendWarmth: true,
  ...over,
});

const fireside = (over: Partial<Fireside> = {}): Fireside => ({
  enabled: true,
  name: 'Nia',
  notify: false,
  askingUntil: null,
  code: null,
  friends: [friend()],
  warmth: [],
  consentVersion: '2026-11',
  consentGiven: true,
  ...over,
});

const warmth = (id: number, friendId: number, name: string, message: 'proud' | 'easy' | 'thinking' = 'proud') => ({
  id,
  friendId,
  name,
  message,
  sentAt: '2026-11-18T08:00:00Z',
});

/** The component next to a button that drops Mara's warmth from the cache, as a refetch of the list would. */
function Page() {
  const client = useQueryClient();
  return (
    <>
      <button
        type="button"
        onClick={() => patchFireside(client, (old) => ({ ...old, warmth: old.warmth.filter((w) => w.friendId !== 7) }))}
      >
        Drop Mara
      </button>
      <FiresideToday />
    </>
  );
}

async function open(data: Fireside) {
  auth.setMe(me);
  const fetch = mockFetch();
  renderPage('/', Page, '/');
  (await fetch.next('GET', '/api/fireside')).respond(200, data);
  return fetch;
}

const friends = [
  friend({ id: 7, name: 'Mara' }),
  friend({ id: 8, name: 'Lio', canSendWarmth: false }),
  friend({ id: 9, name: 'Ana' }),
];
const threeWarmth = () =>
  fireside({
    friends,
    warmth: [warmth(5, 7, 'Mara'), warmth(6, 8, 'Lio', 'easy'), warmth(4, 9, 'Ana', 'thinking')],
  });
const banner = async () => (await screen.findAllByTestId('fireside-warmth'))[0]!;

describe('FiresideToday', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('shows one banner for the newest warmth, says how many more wait and offers Okay to all', async () => {
    await open(threeWarmth());

    const shown = await banner();
    expect(screen.getAllByTestId('fireside-warmth')).toHaveLength(1);
    expect(within(shown).getByRole('heading', { name: 'Mara sent you warmth' })).toBeInTheDocument();
    expect(within(shown).getByText('Proud of you')).toBeInTheDocument();
    expect(screen.getByText('2 more waiting')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Okay to all' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Lio sent you warmth' })).toBeNull();
  });

  it('shows the word Okay on the dismiss button, whose name still says whom it dismisses', async () => {
    await open(fireside({ warmth: [warmth(5, 7, 'Mara')] }));

    await banner();
    expect(screen.getByRole('button', { name: 'Okay, from Mara' })).toHaveTextContent('Okay');
  });

  it('shows no "more waiting" line or Okay to all for a single warmth', async () => {
    await open(fireside({ warmth: [warmth(5, 7, 'Mara')] }));

    await banner();
    expect(screen.queryByText(/more waiting/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Okay to all' })).toBeNull();
  });

  it('dismisses only the shown warmth with Okay, then shows the next sender in place', async () => {
    const user = userEvent.setup();
    const fetch = await open(threeWarmth());
    await banner();

    await user.click(screen.getByRole('button', { name: 'Okay, from Mara' }));
    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);

    expect(await screen.findByRole('heading', { name: 'Lio sent you warmth' })).toBeInTheDocument();
    expect(screen.getAllByTestId('fireside-warmth')).toHaveLength(1);
    expect(screen.getByText('One more waiting')).toBeInTheDocument();
    expect(fetch.pending).toEqual([]);
  });

  it('moves focus to the next banner\'s own Okay, which is described by its message', async () => {
    const user = userEvent.setup();
    const fetch = await open(threeWarmth());
    await banner();
    const maraOkay = screen.getByRole('button', { name: 'Okay, from Mara' });

    await user.click(maraOkay);
    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);

    const lioOkay = await screen.findByRole('button', { name: 'Okay, from Lio' });
    expect(lioOkay).not.toBe(maraOkay);
    await waitFor(() => expect(lioOkay).toHaveFocus());
    expect(lioOkay).toHaveAccessibleDescription('Go easy on yourself today');
  });

  it('dismisses every waiting warmth with Okay to all, one request each, and removes the banner', async () => {
    const user = userEvent.setup();
    const fetch = await open(threeWarmth());
    await banner();

    await user.click(screen.getByRole('button', { name: 'Okay to all' }));
    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);
    (await fetch.next('POST', '/api/fireside/warmth/6/dismiss')).respond(204);
    (await fetch.next('POST', '/api/fireside/warmth/4/dismiss')).respond(204);

    await waitFor(() => expect(screen.queryByTestId('fireside-warmth')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Okay to all' })).toBeNull();
  });

  it('brings the warmth back when the dismiss fails and the list is fetched again', async () => {
    const user = userEvent.setup();
    const data = fireside({ warmth: [warmth(5, 7, 'Mara')] });
    const fetch = await open(data);
    await banner();

    await user.click(screen.getByRole('button', { name: 'Okay, from Mara' }));
    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(500);
    (await fetch.next('GET', '/api/fireside')).respond(200, data);

    expect(await screen.findByRole('heading', { name: 'Mara sent you warmth' })).toBeInTheDocument();
  });

  it('offers "Send some back" for the shown friend only, and opens the send sheet for her', async () => {
    const user = userEvent.setup();
    const fetch = await open(threeWarmth());
    const shown = await banner();
    expect(within(shown).getByRole('heading', { name: 'Mara sent you warmth' })).toBeInTheDocument();

    await user.click(within(shown).getByRole('button', { name: 'Send some back' }));
    await user.click(await screen.findByRole('button', { name: 'Send' }));
    const call = await fetch.next('POST', '/api/fireside/friends/7/warmth');
    expect(call.body).toEqual({ message: 'thinking' });
  });

  it('keeps a warmth dismissed while the list was reloading after "Send some back" gone', async () => {
    const user = userEvent.setup();
    const fetch = await open(fireside({ warmth: [warmth(5, 7, 'Mara')] }));
    await user.click(within(await banner()).getByRole('button', { name: 'Send some back' }));
    await user.click(await screen.findByRole('button', { name: 'Send' }));
    (await fetch.next('POST', '/api/fireside/friends/7/warmth')).respond(204);
    const reload = await fetch.next('GET', '/api/fireside');
    await user.click(await screen.findByRole('button', { name: 'Done' }));

    await user.click(screen.getByRole('button', { name: 'Okay, from Mara' }));
    reload.respond(200, fireside({ warmth: [warmth(5, 7, 'Mara')] }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.queryByTestId('fireside-warmth')).toBeNull();

    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);
    (await fetch.next('GET', '/api/fireside')).respond(200, fireside());
    await waitFor(() => expect(fetch.pending).toEqual([]));
    expect(screen.queryByTestId('fireside-warmth')).toBeNull();
  });

  it('reloads only after every dismissal started during a reload has settled', async () => {
    const user = userEvent.setup();
    const both = () => fireside({ friends, warmth: [warmth(5, 7, 'Mara'), warmth(6, 8, 'Lio')] });
    const fetch = await open(both());
    await user.click(within(await banner()).getByRole('button', { name: 'Send some back' }));
    await user.click(await screen.findByRole('button', { name: 'Send' }));
    (await fetch.next('POST', '/api/fireside/friends/7/warmth')).respond(204);
    const reload = await fetch.next('GET', '/api/fireside');
    await user.click(await screen.findByRole('button', { name: 'Done' }));

    await user.click(screen.getByRole('button', { name: 'Okay, from Mara' }));
    reload.respond(200, both());
    await user.click(await screen.findByRole('button', { name: 'Okay, from Lio' }));
    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    for (const early of fetch.pending.filter((c) => c.method === 'GET'))
      early.respond(200, fireside({ friends, warmth: [warmth(6, 8, 'Lio')] }));
    (await fetch.next('POST', '/api/fireside/warmth/6/dismiss')).respond(204);
    (await fetch.next('GET', '/api/fireside')).respond(200, fireside({ friends }));

    await waitFor(() => expect(fetch.pending).toEqual([]));
    expect(screen.queryByTestId('fireside-warmth')).toBeNull();
  });

  it('offers no "Send some back" on the next banner when that friend cannot be sent warmth', async () => {
    const user = userEvent.setup();
    const fetch = await open(threeWarmth());
    await banner();
    expect(screen.getByRole('button', { name: 'Send some back' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Okay, from Mara' }));
    (await fetch.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);

    expect(await screen.findByRole('heading', { name: 'Lio sent you warmth' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send some back' })).toBeNull();
  });

  it('does not move focus when the list changes without a click on Okay', async () => {
    const user = userEvent.setup();
    await open(threeWarmth());
    await banner();

    const outside = screen.getByRole('button', { name: 'Drop Mara' });
    await user.click(outside);

    expect(await screen.findByRole('heading', { name: 'Lio sent you warmth' })).toBeInTheDocument();
    expect(outside).toHaveFocus();
  });

  it('has no ask control on Today with a friend, once the warmth banner has rendered', async () => {
    await open(fireside({ friends: [friend()], warmth: [warmth(5, 7, 'Mara')] }));

    await banner();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText('Could use some warmth today')).toBeNull();
    expect(screen.queryByTestId('fireside-ask-switch')).toBeNull();
  });

  it('shows nothing while Fireside is off', async () => {
    await open(fireside({ enabled: false, name: null, friends: [], warmth: [warmth(5, 7, 'Mara')] }));

    await act(() => new Promise((done) => setTimeout(done, 0)));
    expect(screen.queryByTestId('fireside-warmth')).toBeNull();
  });
});
