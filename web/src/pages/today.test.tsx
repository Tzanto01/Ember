import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyHabit, Habit, Me, ReminderDestination, Routine, WeeklyStats } from '@/lib/models';
import type { Fireside } from '@/lib/fireside';
import { noteChoiceId } from '@/components/today/note-sheet';
import { UpdateToast } from '@/components/update-toast';
import { findGuideTarget } from '@/lib/guide/highlight';
import { dismissedNotices, dismissNotice } from '@/lib/notices';
import { habitQueryKey, type TodayData, todayKey } from '@/lib/query-keys';
import { auth, backup, deviceSync, localMode } from '@/lib/services';
import { toast } from '@/lib/toast';
import { weeklyHeadline } from '@/lib/weekly';
import { type FetchMock, habit, letGoHabit, me, mockFetch, uid } from '@/test/test-support';
import TodayPage from './today';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

// The first-note question has its own tests in note-sheet.test.tsx; here the account has answered it.
beforeEach(() => dismissNotice(noteChoiceId(me.id)));
afterEach(() => {
  dismissedNotices.set([]);
  localStorage.removeItem('ember.dismissedNotices');
  localStorage.removeItem('ember.yesterdayHidden');
});

vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account'), evicted: new Store(false) },
    backup: {
      backupReminderDue: vi.fn(async () => false),
      snoozeBackupReminder: vi.fn(async () => {}),
      exportBackup: vi.fn(async () => ({})),
      markBackedUp: vi.fn(async () => {}),
    },
  };
});
vi.mock('@/lib/native/save-file', () => ({ saveExport: vi.fn(async () => true) }));

const weekly: WeeklyStats = {
  totalDone: 0,
  totalPossible: 0,
  headline: 'A calm week.',
  footer: '',
  habits: [],
};

const doneHabit: Habit = { ...habit, today: { ...habit.today, state: 'done', completed: true } };

function renderToday(
  entry = '/today',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const router = createMemoryRouter([{ path: '/today', Component: TodayPage }], {
    initialEntries: [entry],
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

async function answerLoad(
  f: FetchMock,
  habits: AnyHabit[],
  {
    localToday = '2026-11-01',
    stats = weekly,
    routines = [],
    account = {},
    lowDays = [],
  }: {
    localToday?: string;
    stats?: WeeklyStats;
    routines?: Routine[];
    account?: Partial<Me>;
    lowDays?: string[];
  } = {},
) {
  (await f.next('GET', '/api/me')).respond(200, { ...me, localToday, ...account });
  (await f.next('GET', '/api/habits')).respond(200, habits);
  (await f.next('GET', `/api/low-days?from=${localToday}&to=${localToday}`)).respond(200, lowDays);
  (await f.next('GET', '/api/stats/weekly')).respond(200, stats);
  (await f.next('GET', '/api/routines')).respond(200, routines);
}

const checkButton = () => screen.findByRole('button', { name: 'Check in Walk for today' });

describe('TodayPage', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    document.documentElement.style.removeProperty('--ember-reward');
    localMode.mode.set('account');
  });

  it("keeps the header's words outside what calm mode hides", async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await checkButton();

    const summary = screen.getByText('Nothing checked in yet today');
    expect(summary.closest('[data-calm-hide]')).toBeNull();
  });

  it('looks up low days for the local day reloaded from the server, not the stale cached one', async () => {
    renderToday();

    const meCall = await f.next('GET', '/api/me');
    expect(f.pending.some((c) => c.url.startsWith('/api/low-days'))).toBe(false);
    meCall.respond(200, { ...me, localToday: '2026-11-02' });

    (await f.next('GET', '/api/low-days?from=2026-11-02&to=2026-11-02')).respond(200, []);
    (await f.next('GET', '/api/habits')).respond(200, []);
    (await f.next('GET', '/api/stats/weekly')).respond(200, weekly);
    (await f.next('GET', '/api/routines')).respond(200, []);

    expect(await screen.findByText(/2 November|November 2/)).toBeInTheDocument();
    expect(f.all.some((c) => c.url.includes('2026-11-01'))).toBe(false);
  });

  it('makes no second /api/me request on first load when me is current', async () => {
    const localToday = new Intl.DateTimeFormat('en-CA', { timeZone: me.timezone }).format(
      new Date(),
    );
    auth.setMe({ ...me, localToday });
    renderToday();

    (await f.next('GET', '/api/habits')).respond(200, [habit]);
    (await f.next('GET', `/api/low-days?from=${localToday}&to=${localToday}`)).respond(200, []);
    (await f.next('GET', '/api/stats/weekly')).respond(200, weekly);
    (await f.next('GET', '/api/routines')).respond(200, []);

    await checkButton();
    expect(f.all.filter((c) => c.url === '/api/me')).toHaveLength(0);
  });

  it('checks in, presses the button and announces it', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    const button = await checkButton();
    expect(button).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(button);
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(put.body).toEqual({ completed: true });
    expect(button).toHaveAttribute('aria-pressed', 'true');

    put.respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'true');
  });

  it('rolls a failed check-in back and says it did not save', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await userEvent.click(await checkButton());

    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(500, { title: 'Server error' });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Your check-in for Walk didn't save",
    );
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Walk: checked in for today.')).toBeNull();
  });

  it('keeps a newer state when a stale check-in failure arrives after it', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await userEvent.click(await checkButton());
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);

    act(() => deviceSync.synced.update((n) => n + 1));
    await answerLoad(f, [doneHabit], {
      stats: { ...weekly, totalPossible: 7, headline: 'Synced week.' },
    });
    expect(await screen.findByText('Synced week.')).toBeInTheDocument();

    put.respond(500, { title: 'Server error' });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Your check-in for Walk didn't save",
    );
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows a check-in made from a reminder or the widget', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'false');

    act(() => deviceSync.nativeCheckIn.set({ name: 'Walk' }));
    await answerLoad(f, [doneHabit]);

    await waitFor(async () => expect(await checkButton()).toHaveAttribute('aria-pressed', 'true'));
    act(() => deviceSync.nativeCheckIn.set(null));
  });

  it("plays the theme's reward only after the user's own tap, never on first render", async () => {
    document.documentElement.style.setProperty('--ember-reward', 'glow');
    const read = { ...habit, id: uid(2), name: 'Read', today: { ...doneHabit.today } };
    renderToday();
    await answerLoad(f, [habit, read]);
    const button = await checkButton();
    const alreadyDone = screen.getByRole('button', { name: 'Check in Read for today' });

    expect(button.className).not.toMatch(/ember-reward-/);
    expect(alreadyDone.className).not.toMatch(/ember-reward-/);

    await userEvent.click(button);
    await waitFor(() => expect(button.className).toMatch(/ember-reward-glow/));
    expect(alreadyDone.className).not.toMatch(/ember-reward-/);

    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, doneHabit);
    const settled = await checkButton();
    fireEvent(settled, new Event('webkitAnimationEnd', { bubbles: true }));
    await waitFor(() => expect(settled.className).not.toMatch(/ember-reward-/));
  });

  it('marks today as a low day for the local day and shows the low-day notice', async () => {
    renderToday();
    await answerLoad(f, [habit]);

    await userEvent.click(await screen.findByRole('button', { name: 'Mark today as a low day' }));
    (await f.next('PUT', '/api/low-days/2026-11-01')).respond(204);

    expect(await screen.findByText('Today is a low day')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark today as a low day' })).toBeNull();
  });

  it('marks and clears the low day with one button below the habit list, which keeps focus', async () => {
    renderToday();
    await answerLoad(f, [habit]);

    const toggle = await screen.findByRole('button', { name: 'Mark today as a low day' });
    expect(
      screen.getByRole('list').compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await userEvent.click(toggle);
    (await f.next('PUT', '/api/low-days/2026-11-01')).respond(204);
    await waitFor(() => expect(toggle).toHaveAccessibleName('Clear low day'));
    expect(screen.getAllByRole('button', { name: 'Clear low day' })).toEqual([toggle]);
    expect(toggle).toHaveFocus();
    (await f.next('GET', '/api/habits')).respond(200, [habit]);

    await userEvent.click(toggle);
    (await f.next('DELETE', '/api/low-days/2026-11-01')).respond(204);
    await waitFor(() => expect(toggle).toHaveAccessibleName('Mark today as a low day'));
    expect(toggle).toHaveFocus();
  });

  it('counts a habit at 1 of 2 as checked in today', async () => {
    const water = {
      ...habit,
      name: 'Water',
      timesPerDay: 2,
      today: { ...habit.today, state: 'partial' as const, count: 1 },
    };
    renderToday();
    await answerLoad(f, [water]);

    expect((await screen.findAllByText('1 checked in today')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Nothing checked in yet today')).toBeNull();
  });

  it('counts a checked-in habit on a low day even though its day state is lowday', async () => {
    const walked = {
      ...habit,
      today: { ...habit.today, state: 'lowday' as const, completed: true, count: 1 },
    };
    renderToday();
    await answerLoad(f, [walked], { lowDays: ['2026-11-01'] });

    expect((await screen.findAllByText(/^1 checked in today/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/That's everything for today\./).length).toBeGreaterThan(0);
    expect(screen.queryByText('Resting today')).toBeNull();
  });

  it('calls a low day everything for today once one habit reached its target, even with another partial', async () => {
    const walked = {
      ...habit,
      today: { ...habit.today, state: 'lowday' as const, completed: true, count: 1 },
    };
    const water = {
      ...habit,
      id: uid(2),
      name: 'Water',
      timesPerDay: 3,
      today: { ...habit.today, state: 'lowday' as const, completed: null, count: 1 },
    };
    renderToday();
    await answerLoad(f, [walked, water], { lowDays: ['2026-11-01'] });

    expect((await screen.findAllByText(/^2 checked in today/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/That's everything for today\./).length).toBeGreaterThan(0);
  });

  it('keeps a low day everything for today while a check-in on a multi-count habit is still saving', async () => {
    const walked = {
      ...habit,
      today: { ...habit.today, state: 'lowday' as const, completed: true, count: 1 },
    };
    const water = {
      ...habit,
      id: uid(2),
      name: 'Water',
      timesPerDay: 3,
      today: { ...habit.today, state: 'lowday' as const, completed: null, count: 0 },
    };
    renderToday();
    await answerLoad(f, [walked, water], { lowDays: ['2026-11-01'] });
    expect((await screen.findAllByText(/That's everything for today\./)).length).toBeGreaterThan(0);

    await userEvent.click(await screen.findByRole('button', { name: /^Check in Water for today/ }));
    const put = await f.next('PUT', `/api/habits/${uid(2)}/days/2026-11-01`);

    expect(screen.getAllByText(/^2 checked in today/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/That's everything for today\./).length).toBeGreaterThan(0);
    put.respond(200, { ...water, today: { ...water.today, count: 1 } });
    expect(await screen.findByText('Water: 1 of 3 for today.')).toBeInTheDocument();
  });

  it('keeps a low-day check-in pressed and clears it with a second tap', async () => {
    const walked = {
      ...habit,
      today: { ...habit.today, state: 'lowday' as const, completed: true, count: 1 },
    };
    renderToday();
    await answerLoad(f, [walked], { lowDays: ['2026-11-01'] });

    const button = await checkButton();
    expect(button).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(button);
    (await f.next('DELETE', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, {
      ...walked,
      today: { ...walked.today, completed: null, count: 0 },
    });

    await waitFor(() => expect(screen.getAllByText('Resting today').length).toBeGreaterThan(0));
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText(/^1 checked in today/)).toBeNull();
  });

  it('scrolls to and rings the habit a reminder tap opened, then drops it from the URL', async () => {
    const scrolled = vi.fn<(this: Element, options?: ScrollIntoViewOptions) => void>(function (
      this: Element,
    ) {});
    Element.prototype.scrollIntoView = scrolled;
    const router = renderToday(`/today?habit=${uid(2)}`);
    await answerLoad(f, [habit, { ...habit, id: uid(2), name: 'Read' }]);

    await waitFor(() => expect(router.state.location.search).toBe(''));
    const row = screen.getByRole('heading', { name: 'Read' }).closest('li')!;
    expect(scrolled).toHaveBeenCalledOnce();
    expect(scrolled.mock.contexts[0]).toBe(row);
    expect(scrolled.mock.calls[0][0]).toMatchObject({ block: 'center' });
    expect(row.firstElementChild!.className).toMatch(/ring-primary/);
    await waitFor(() => expect(row.firstElementChild!.className).not.toMatch(/ring-primary/), {
      timeout: 2500,
    });
  });

  it('clears the low day with a DELETE and brings the mark button back', async () => {
    renderToday();
    (await f.next('GET', '/api/me')).respond(200, me);
    (await f.next('GET', '/api/habits')).respond(200, [habit]);
    (await f.next('GET', '/api/low-days?from=2026-11-01&to=2026-11-01')).respond(200, [
      '2026-11-01',
    ]);
    (await f.next('GET', '/api/stats/weekly')).respond(200, weekly);
    (await f.next('GET', '/api/routines')).respond(200, []);

    await userEvent.click(await screen.findByRole('button', { name: 'Clear low day' }));
    (await f.next('DELETE', '/api/low-days/2026-11-01')).respond(204);

    expect(
      await screen.findByRole('button', { name: 'Mark today as a low day' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Today is a low day')).toBeNull();
  });

  it('shows the synced list after a check-in that interrupted a sync refetch', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    const button = await checkButton();

    act(() => deviceSync.synced.update((n) => n + 1));
    await vi.waitFor(() => expect(f.pending.some((c) => c.url === '/api/me')).toBe(true));
    await userEvent.click(button);
    (await f.next('GET', '/api/me')).respond(200, { ...me, localToday: '2026-11-01' });
    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, doneHabit);

    const read = { ...habit, id: uid(2), name: 'Read' };
    await vi.waitFor(
      () => {
        for (const call of [...f.pending]) {
          if (call.url === '/api/habits') call.respond(200, [doneHabit, read]);
          else if (call.url.startsWith('/api/low-days')) call.respond(200, []);
          else if (call.url === '/api/stats/weekly') call.respond(200, weekly);
          else if (call.url === '/api/routines') call.respond(200, []);
          else if (call.url === '/api/me') call.respond(200, { ...me, localToday: '2026-11-01' });
        }
        expect(screen.getByRole('heading', { name: 'Read' })).toBeInTheDocument();
      },
      { timeout: 2000, interval: 20 },
    );
  });
  it('adds one to a multi-count habit with an absolute count and shows the new progress', async () => {
    const water = {
      ...habit,
      name: 'Water',
      timesPerDay: 3,
      today: { ...habit.today, state: 'partial' as const, count: 1 },
    };
    renderToday();
    await answerLoad(f, [water]);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Check in Water for today, 1/3 done' }),
    );
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(put.body).toEqual({ count: 2 });
    expect(
      screen.getByRole('button', { name: 'Check in Water for today, 2/3 done' }),
    ).toHaveAttribute('aria-pressed', 'false');

    put.respond(200, { ...water, today: { ...water.today, count: 2 } });
    expect(await screen.findByText('Water: 2 of 3 for today.')).toBeInTheDocument();
    expect(screen.getByText('2 of 3 today')).toBeInTheDocument();
  });

  it("checks in once from a tap on the habit's picture, through the same absolute count as the check button", async () => {
    const water: Habit = {
      ...habit,
      name: 'Water',
      timesPerDay: 8,
      picture: 'bottle',
      portionAmount: 250,
      portionUnit: 'ml',
      today: { ...habit.today, state: 'partial', count: 5 },
    };
    renderToday();
    await answerLoad(f, [water]);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Water, 5 of 8 glasses. Add 250 ml.' }),
    );
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(put.body).toEqual({ count: 6 });
    expect(screen.getByText('6 of 8, 1.5 L')).toBeInTheDocument();
    put.respond(200, { ...water, today: { ...water.today, count: 6 } });

    expect(
      await screen.findByRole('button', { name: 'Check in Water for today, 6/8 done' }),
    ).toBeInTheDocument();
  });

  it('takes back only the last pill slot and offers Undo, and sends nothing for an earlier slot or a tap on a full bottle', async () => {
    const tablets: Habit = {
      ...habit,
      name: 'Tablets',
      timesPerDay: 3,
      picture: 'pills',
      today: { ...habit.today, state: 'partial', count: 2, slots: [0, 1] },
    };
    const full: Habit = {
      ...habit,
      id: uid(2),
      name: 'Water',
      timesPerDay: 2,
      picture: 'bottle',
      portionAmount: 250,
      portionUnit: 'ml',
      today: { ...habit.today, state: 'done', completed: true, count: 2 },
    };
    renderToday();
    await answerLoad(f, [tablets, full]);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Water, 2 of 2 glasses. All done for today.' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Tablets, 1st' }));
    expect(f.all.filter((call) => call.method === 'PUT')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Tablets, 2nd' }));
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(put.body).toEqual({ slots: [0] });
    put.respond(200, { ...tablets, today: { ...tablets.today, count: 1, slots: [0] } });

    await waitFor(() =>
      expect(toast.get()?.text).toBe('Tablets: 2nd taken back, 1 of 3. Next: 2nd.'),
    );
    expect(screen.getByRole('button', { name: 'Tablets, 2nd' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    toast.get()!.action!.run();
    const undo = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(undo.body).toEqual({ slots: [0, 1] });
    expect(f.all.filter((call) => call.method === 'PUT')).toHaveLength(2);
  });

  it('ticks only Evening when it is the next slot and shows the slot the day ticked', async () => {
    const tablets: Habit = {
      ...habit,
      name: 'Tablets',
      timesPerDay: 2,
      picture: 'pills',
      pillSlots: [
        { name: 'Morning', note: '', time: '08:00' },
        { name: 'Evening', note: '', time: '20:00' },
      ],
      today: { ...habit.today, state: 'partial', count: 1, slots: [0] },
    };
    renderToday();
    await answerLoad(f, [tablets]);

    await userEvent.click(await screen.findByRole('button', { name: 'Tablets, 8:00 PM, Evening' }));

    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(put.body).toEqual({ slots: [0, 1] });
  });

  it('labels a pill slot with its own time and the slots without one by ordinal', async () => {
    renderToday();
    await answerLoad(f, [
      {
        ...habit,
        name: 'Tablets',
        timesPerDay: 3,
        picture: 'pills',
        reminderTimes: ['20:00'],
        pillSlots: [
          { name: '', note: '', time: null },
          { name: '', note: '', time: '20:00' },
        ],
      },
    ]);

    expect(await screen.findByRole('button', { name: 'Tablets, 1st' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tablets, 8:00 PM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tablets, 3rd' })).toBeInTheDocument();
  });

  it('says a checked-in rest day is still a rest day, and returns to the plain rest line when its check-in is cleared', async () => {
    const restDone = {
      ...habit,
      frequency: 'weekdays' as const,
      days: ['mon' as const],
      today: { ...habit.today, state: 'done' as const, completed: true, count: 1 },
    };
    renderToday();
    await answerLoad(f, [restDone]);

    await userEvent.click(await screen.findByRole('button', { name: 'Not for today · 1' }));
    expect(screen.getByText(/Rest day, and you checked in anyway/)).toBeInTheDocument();
    expect(screen.queryByText('Done today')).toBeNull();
    await userEvent.click(await checkButton());
    await f.next('DELETE', `/api/habits/${uid(1)}/days/2026-11-01`);

    expect(screen.getByText(/Rest day, nothing planned/)).toBeInTheDocument();
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows each routine in For today as one closed row that opens to its habits in routine order', async () => {
    const water = { ...habit, id: uid(3), name: 'Water' };
    const read = { ...habit, id: uid(2), name: 'Read' };
    renderToday();
    await answerLoad(f, [habit, read, water], {
      routines: [
        {
          id: uid(5),
          name: 'Morning',
          reminderTime: null,
          reminderChannels: [],
          habitIds: [uid(3), uid(1)],
          reminderExclusions: [],
          serverReminders: false,
        },
      ],
    });

    await screen.findByRole('heading', { name: 'Morning' });
    const headings = () =>
      screen
        .getAllByRole('heading')
        .map((h) => `${h.tagName} ${h.textContent}`)
        .slice(1);
    expect(headings()).toEqual(['H2 For today', 'H3 Morning', 'H3 Read', 'H2 How was today?']);
    await userEvent.click(screen.getByRole('button', { name: 'Morning' }));
    expect(headings()).toEqual([
      'H2 For today',
      'H3 Morning',
      'H4 Water',
      'H4 Walk',
      'H3 Read',
      'H2 How was today?',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Options for Morning routine' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toHaveAttribute(
      'href',
      `/routines/${uid(5)}/edit`,
    );
  });

  it('shows habits ungrouped when routines fail to load', async () => {
    renderToday();
    (await f.next('GET', '/api/me')).respond(200, me);
    (await f.next('GET', '/api/habits')).respond(200, [habit]);
    (await f.next('GET', '/api/low-days?from=2026-11-01&to=2026-11-01')).respond(200, []);
    (await f.next('GET', '/api/stats/weekly')).respond(200, weekly);
    (await f.next('GET', '/api/routines')).respond(500);

    expect(await screen.findByRole('heading', { level: 3, name: 'Walk' })).toBeInTheDocument();
  });

  it('without an account, shows the backup reminder when one is due and "Not now" snoozes it', async () => {
    localMode.mode.set('local');
    vi.mocked(backup.backupReminderDue).mockResolvedValue(true);
    const user = userEvent.setup();
    renderToday();
    await answerLoad(f, [habit]);

    const reminder = await screen.findByText(/It's been a while since your last backup/);
    expect(screen.getByRole('button', { name: 'Export backup' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not now' }));

    expect(backup.snoozeBackupReminder).toHaveBeenCalledOnce();
    await waitFor(() => expect(reminder).not.toBeInTheDocument());
  });

  it('without an account, exporting from the reminder records the backup once it was saved', async () => {
    localMode.mode.set('local');
    vi.mocked(backup.backupReminderDue).mockResolvedValue(true);
    renderToday();
    await answerLoad(f, [habit]);

    await userEvent.setup().click(await screen.findByRole('button', { name: 'Export backup' }));

    expect(await screen.findByText('Backup saved.')).toBeInTheDocument();
    expect(backup.markBackedUp).toHaveBeenCalledOnce();
    expect(screen.queryByText(/It's been a while since your last backup/)).toBeNull();
  });

  it('moves focus to the check button when the last check-in is taken off', async () => {
    const water = {
      ...habit,
      name: 'Water',
      timesPerDay: 3,
      today: { ...habit.today, state: 'partial' as const, count: 1 },
    };
    renderToday();
    await answerLoad(f, [water]);

    await userEvent.click(
      await screen.findByRole('button', { name: 'Take one check-in off Water' }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Check in Water for today, 0/3 done' }),
      ).toHaveFocus(),
    );
  });

  it('says so when every habit is done for today', async () => {
    renderToday();
    await answerLoad(f, [habit, { ...doneHabit, id: uid(2), name: 'Read' }]);
    await checkButton();
    expect(screen.queryByText(/That's everything for today/)).toBeNull();

    await userEvent.click(await checkButton());
    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, doneHabit);

    expect((await screen.findAllByText(/That's everything for today/)).length).toBeGreaterThan(0);
  });

  it('titles the weekly card "Last 7 days", keeps it in calm mode and gives the count without a percentage', async () => {
    renderToday();
    await answerLoad(f, [habit], {
      stats: {
        totalDone: 5,
        totalPossible: 7,
        headline: 'This week you completed 5/7 check-ins (71%).',
        footer: 'Keep it up.',
        habits: [],
      },
    });

    expect(
      (await screen.findByRole('heading', { name: 'Last 7 days' })).closest('[data-calm-hide]'),
    ).toBeNull();
    expect(
      screen.getByText('5 check-ins in the last 7 days. Every one of those counts.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/71%/)).toBeNull();
    expect(screen.queryByText('Keep it up.')).toBeNull();
  });

  it('hides the weekly card while there is nothing to summarise or the oldest habit is under 7 days old', async () => {
    const stats = {
      totalDone: 0,
      totalPossible: 5,
      headline: "It's been a quiet week.",
      footer: '',
      habits: [],
    };
    renderToday();
    await answerLoad(f, [{ ...habit, startDate: '2026-10-28' }], { stats });

    await checkButton();
    expect(screen.queryByRole('heading', { name: 'Last 7 days' })).toBeNull();
    expect(screen.queryByText("It's been a quiet week.")).toBeNull();
  });

  const discordUnanswered: ReminderDestination = {
    id: 'discord',
    kind: 'discord',
    label: 'Discord DMs',
    enabled: false,
    current: false,
  };
  const browserOff: ReminderDestination = {
    id: 'browser-3',
    kind: 'browser',
    label: 'Firefox on Linux',
    enabled: false,
    current: true,
  };

  it('asks to turn on reminders when a habit has a reminder time and no reminder destination is on', async () => {
    renderToday();
    await answerLoad(f, [{ ...habit, reminderTime: '08:00', reminderTimes: ['08:00'] }]);
    (await f.next('GET', '/api/me/reminder-destinations')).respond(200, [
      discordUnanswered,
      browserOff,
    ]);

    expect(await screen.findByText("Your reminders can't reach you yet")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn on reminders in Settings' })).toHaveAttribute(
      'href',
      '/settings#discord',
    );
  });

  it('lets the user dismiss the reminder warning with "No reminders, thanks" and keeps it hidden', async () => {
    const user = userEvent.setup();
    renderToday();
    await answerLoad(f, [{ ...habit, reminderTime: '08:00', reminderTimes: ['08:00'] }]);
    (await f.next('GET', '/api/me/reminder-destinations')).respond(200, [discordUnanswered]);

    try {
      await user.click(await screen.findByRole('button', { name: 'No reminders, thanks' }));

      expect(screen.queryByText("Your reminders can't reach you yet")).toBeNull();
      expect(JSON.parse(localStorage.getItem('ember.dismissedNotices') ?? '[]')).toContain(
        'today-reminders-unheard',
      );
    } finally {
      dismissedNotices.set([]);
      localStorage.removeItem('ember.dismissedNotices');
    }
  });

  it('counts Discord with paused DM reminders as not reaching the user', async () => {
    renderToday();
    (await f.next('GET', '/api/me')).respond(200, {
      ...me,
      localToday: '2026-11-01',
      discord: { ...me.discord, linked: true },
      dmReminders: { paused: true },
    });
    (await f.next('GET', '/api/habits')).respond(200, [
      { ...habit, reminderTime: '08:00', reminderTimes: ['08:00'] },
    ]);
    (await f.next('GET', '/api/low-days?from=2026-11-01&to=2026-11-01')).respond(200, []);
    (await f.next('GET', '/api/stats/weekly')).respond(200, weekly);
    (await f.next('GET', '/api/routines')).respond(200, []);
    (await f.next('GET', '/api/me/reminder-destinations')).respond(200, [
      { ...discordUnanswered, enabled: true },
    ]);

    expect(await screen.findByText("Your reminders can't reach you yet")).toBeInTheDocument();
  });

  it('shows no reminder warning once any reminder destination is on', async () => {
    renderToday();
    await answerLoad(f, [{ ...habit, reminderTime: '08:00', reminderTimes: ['08:00'] }]);
    (await f.next('GET', '/api/me/reminder-destinations')).respond(200, [
      discordUnanswered,
      { ...browserOff, enabled: true },
    ]);

    await checkButton();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Your reminders can't reach you yet")).toBeNull();
  });

  const openYesterday: Habit['yesterday'] = {
    date: '2026-10-31',
    state: 'pending',
    completed: null,
    count: 0,
    skipped: false,
  };
  const yesterdayButton = (name = 'Check in Walk for yesterday') =>
    screen.findByRole('button', { name });

  it("checks in a habit still open from yesterday for that day and leaves today's check-in alone", async () => {
    const user = userEvent.setup();
    renderToday();
    await answerLoad(f, [{ ...habit, yesterday: openYesterday }], {
      stats: { ...weekly, totalPossible: 7 },
    });

    await user.click(await yesterdayButton());
    const save = await f.next('PUT', `/api/habits/${habit.id}/days/2026-10-31`);
    expect(save.body).toEqual({ completed: true });
    save.respond(200, {
      ...habit,
      yesterday: { ...openYesterday, state: 'done', completed: true, count: 1 },
    });

    expect(await screen.findByText('Walk: checked in for yesterday.')).toBeInTheDocument();
    expect(await yesterdayButton()).toHaveAttribute('aria-pressed', 'true');
    expect(await checkButton()).toHaveAttribute('aria-pressed', 'false');
    (await f.next('GET', '/api/stats/weekly')).respond(200, {
      ...weekly,
      totalDone: 1,
      totalPossible: 7,
    });
    expect(await screen.findByText(weeklyHeadline({ ...weekly, totalDone: 1, totalPossible: 7 }))).toBeInTheDocument();
  });

  it("keeps yesterday's other doses when the last one is taken back", async () => {
    const user = userEvent.setup();
    const meds: Habit = {
      ...habit,
      name: 'Meds',
      timesPerDay: 2,
      picture: 'pills',
      pillSlots: [
        { name: 'Morning', note: '', time: null },
        { name: 'Evening', note: '', time: null },
      ],
      yesterday: { ...openYesterday, state: 'partial', count: 1 },
    };
    renderToday();
    await answerLoad(f, [meds]);

    const group = (await screen.findByRole('heading', { name: 'Still open from yesterday' })).closest(
      'section',
    )!;
    expect(within(group).getByText('Next: Evening')).toBeInTheDocument();
    await user.click(await yesterdayButton('Check in Meds for yesterday, 1/2 done'));
    const take = await f.next('PUT', `/api/habits/${habit.id}/days/2026-10-31`);
    expect(take.body).toEqual({ count: 2 });
    take.respond(200, {
      ...meds,
      yesterday: { ...openYesterday, state: 'done', completed: true, count: 2 },
    });
    await waitFor(async () =>
      expect(await yesterdayButton('Check in Meds for yesterday, 2/2 done')).not.toHaveAttribute(
        'aria-disabled',
      ),
    );

    await user.click(await yesterdayButton('Check in Meds for yesterday, 2/2 done'));
    expect((await f.next('PUT', `/api/habits/${habit.id}/days/2026-10-31`)).body).toEqual({
      count: 1,
    });
  });

  it("puts yesterday's check-in back to open when it could not be saved", async () => {
    const user = userEvent.setup();
    renderToday();
    await answerLoad(f, [{ ...habit, yesterday: openYesterday }]);

    await user.click(await yesterdayButton());
    (await f.next('PUT', `/api/habits/${habit.id}/days/2026-10-31`)).respond(500, {});

    expect(await screen.findByText("Your check-in for Walk didn't save")).toBeInTheDocument();
    expect(await yesterdayButton()).toHaveAttribute('aria-pressed', 'false');
  });

  it('hides yesterday until the next day', async () => {
    const user = userEvent.setup();
    renderToday();
    await answerLoad(f, [{ ...habit, yesterday: openYesterday }]);

    await user.click(await screen.findByRole('button', { name: 'Hide until tomorrow' }));
    expect(screen.queryByText('Still open from yesterday')).toBeNull();
    expect(screen.getByRole('heading', { name: 'For today' })).toHaveFocus();
    cleanup();

    renderToday();
    await answerLoad(f, [{ ...habit, yesterday: openYesterday }]);
    await checkButton();
    expect(screen.queryByText('Still open from yesterday')).toBeNull();
    cleanup();

    renderToday();
    await answerLoad(
      f,
      [
        {
          ...habit,
          today: { ...habit.today, date: '2026-11-02' },
          yesterday: { ...openYesterday, date: '2026-11-01' },
        },
      ],
      { localToday: '2026-11-02' },
    );
    expect(await screen.findByText('Still open from yesterday')).toBeInTheDocument();
  });

  it('starts folded when more than three habits are open from yesterday', async () => {
    const user = userEvent.setup();
    renderToday();
    await answerLoad(
      f,
      [1, 2, 3, 4].map((n) => ({
        ...habit,
        id: uid(n),
        name: `Habit ${n}`,
        yesterday: openYesterday,
      })),
    );

    const toggle = await screen.findByRole('button', { name: 'Still open from yesterday' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Check in Habit 1 for yesterday' })).toBeNull();
    await user.click(toggle);
    expect(await yesterdayButton('Check in Habit 4 for yesterday')).toBeVisible();
  });

  it('says everything is done while a weekly habit is still open today', async () => {
    renderToday();
    await answerLoad(f, [
      doneHabit,
      { ...habit, id: uid(2), name: 'Swim', frequency: 'weekly', weeklyTarget: 2 },
    ]);

    expect((await screen.findAllByText(/That's everything for today/)).length).toBeGreaterThan(0);
  });

  const monthly: Habit = {
    ...habit,
    id: uid(2),
    name: 'Water plants',
    frequency: 'monthly',
    stats: {
      ...habit.stats,
      streak: null,
      graceUsed: null,
      bestStreak: null,
      period: { from: '2026-11-01', to: '2026-11-30', done: 0, target: 1 },
    },
  };

  it('says everything is done while a monthly habit is still open this month', async () => {
    renderToday();
    await answerLoad(f, [doneHabit, monthly]);

    expect((await screen.findAllByText(/That's everything for today/)).length).toBeGreaterThan(0);
  });
});

describe('TodayPage let-go habits', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    localMode.mode.set('account');
  });

  it('lists a let-go habit in its own section without touching the build counts', async () => {
    renderToday();
    await answerLoad(f, [doneHabit, letGoHabit]);

    const section = (await screen.findByRole('heading', { name: 'Letting go' })).closest(
      'section',
    )!;
    expect(within(section).getByText('Coffee')).toBeInTheDocument();
    expect(within(section).getByText('4 days without')).toBeInTheDocument();
    expect(within(section).getByRole('button', { name: 'I slipped: Coffee' })).toBeInTheDocument();
    expect(section).not.toContainElement(
      screen.getByRole('button', { name: 'Check in Walk for today' }),
    );
    expect((await screen.findAllByText(/^1 checked in today/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('2 checked in today')).toBeNull();
    expect(screen.getAllByText(/That's everything for today\./).length).toBeGreaterThan(0);
  });

  it('folds the Letting go section from its heading and keeps it folded on this device', async () => {
    renderToday();
    await answerLoad(f, [doneHabit, letGoHabit]);

    const toggle = await screen.findByRole('button', { name: 'Letting go' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'I slipped: Coffee' })).toBeVisible();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'I slipped: Coffee' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try instead' })).toBeNull();

    cleanup();
    renderToday();
    await answerLoad(f, [doneHabit, letGoHabit]);
    const again = await screen.findByRole('button', { name: 'Letting go' });
    expect(again).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'I slipped: Coffee' })).toBeNull();

    await userEvent.click(again);
    expect(screen.getByRole('button', { name: 'I slipped: Coffee' })).toBeVisible();
    expect(localStorage.getItem('ember.letGoFolded')).toBeNull();
  });

  it('opens the Try instead ideas from the let-go section only when asked', async () => {
    renderToday();
    await answerLoad(f, [doneHabit, letGoHabit]);

    const toggle = await screen.findByRole('button', { name: 'Try instead' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: 'Try instead' })).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(
      within(screen.getByRole('list', { name: 'Try instead' })).getByText('Meet a friend'),
    ).toBeInTheDocument();
  });

  it('shows the let-go section for an account with only let-go habits, not the empty state', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);

    expect(await screen.findByText('4 days without')).toBeInTheDocument();
    expect(screen.queryByText('Ready when you are.')).toBeNull();
  });

  it('saves a slip with the picked reason, names the longest stretch and undoes it', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    await userEvent.click(await screen.findByRole('button', { name: 'I slipped: Coffee' }));

    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tired' }));
    expect(within(dialog).getByRole('button', { name: 'Tired' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    const post = await f.next('POST', `/api/habits/${uid(9)}/slips`);
    expect(post.body).toEqual({ date: '2026-11-01', reason: 'tired' });
    post.respond(200, {
      ...letGoHabit,
      today: { ...letGoHabit.today, state: 'slipped', slips: 1 },
      stats: { ...letGoHabit.stats, daysFree: 0 },
    });

    const line = await within(dialog).findByText('Noted. Your longest stretch so far is 12 days.');
    expect(line).toBeInTheDocument();
    expect(dialog.textContent ?? '').not.toMatch(/fail|broke|lost|streak/i);
    expect(await screen.findByText('Starting again, gently')).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo' }));
    const del = await f.next('DELETE', `/api/habits/${uid(9)}/slips/2026-11-01`);
    del.respond(200, letGoHabit);
    expect(
      await within(dialog).findByText('Taken back. Today has no slips noted.'),
    ).toBeInTheDocument();
    expect(await screen.findByText('4 days without')).toBeInTheDocument();
  });

  it('saves a slip without a reason as just the date', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    await userEvent.click(await screen.findByRole('button', { name: 'I slipped: Coffee' }));
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }),
    );

    expect((await f.next('POST', `/api/habits/${uid(9)}/slips`)).body).toEqual({ date: '2026-11-01' });
  });

  it('shows the reason form again with no reason picked when the sheet is reopened after a save, and saves a second slip', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const slipped = {
      ...letGoHabit,
      today: { ...letGoHabit.today, state: 'slipped' as const, slips: 1 },
    };
    await userEvent.click(await screen.findByRole('button', { name: 'I slipped: Coffee' }));
    let dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tired' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    (await f.next('POST', `/api/habits/${uid(9)}/slips`)).respond(200, slipped);
    await within(dialog).findByText(/^Noted\./);
    expect(within(dialog).getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await userEvent.click(screen.getByRole('button', { name: 'I slipped: Coffee' }));
    dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/^Noted\./)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Tired' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect((await f.next('POST', `/api/habits/${uid(9)}/slips`)).body).toEqual({ date: '2026-11-01' });
  });

  it('offers no Undo when the saved slip is not the only one that day', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    await userEvent.click(await screen.findByRole('button', { name: 'I slipped: Coffee' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    (await f.next('POST', `/api/habits/${uid(9)}/slips`)).respond(200, {
      ...letGoHabit,
      today: { ...letGoHabit.today, state: 'slipped', slips: 2 },
    });

    await within(dialog).findByText(/^Noted\./);
    expect(within(dialog).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('offers no slip button while the let-go habit is paused', async () => {
    renderToday();
    await answerLoad(f, [
      { ...letGoHabit, pausedUntil: '2026-11-10', today: { ...letGoHabit.today, state: 'paused' } },
    ]);

    expect(await screen.findByText('Coffee')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I slipped: Coffee' })).toBeNull();
  });
});

describe('TodayPage made it today', () => {
  let f: FetchMock;
  const marked = { ...letGoHabit, today: { ...letGoHabit.today, madeIt: true } };

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    auth.clearSession();
    localMode.mode.set('account');
  });

  it('marks a free day made it with a warm line that fades after six seconds, and unmarks on a second tap', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const button = await screen.findByRole('button', { name: 'Made it today: Coffee' });
    expect(button).toHaveAttribute('aria-pressed', 'false');

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(200, marked);

    expect(await screen.findByText('Nice. Let that feel good.')).toBeVisible();
    expect(button).toHaveAttribute('aria-pressed', 'true');

    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Nice. Let that feel good.')).toBeNull();
    expect(button).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(button);
    (await f.next('DELETE', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(200, letGoHabit);
    await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.queryByText('Nice. Let that feel good.')).toBeNull();
  });

  it('keeps the warm line for the full stretch before six seconds are up', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const button = await screen.findByRole('button', { name: 'Made it today: Coffee' });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(200, marked);
    await screen.findByText('Nice. Let that feel good.');
    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.getByText('Nice. Let that feel good.')).toBeVisible();
  });

  it.each([
    ['slipped', { state: 'slipped' as const, slips: 1 }, {}],
    ['paused', { state: 'paused' as const }, { pausedUntil: '2026-11-10' }],
    ['not started', { state: 'beforestart' as const }, { startDate: '2026-11-05' }],
  ])('offers no made it toggle on a %s day', async (_name, today, habitChange) => {
    renderToday();
    await answerLoad(f, [
      { ...letGoHabit, ...habitChange, today: { ...letGoHabit.today, ...today } },
    ]);

    expect(await screen.findByText('Coffee')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Made it today: Coffee' })).toBeNull();
  });

  it('shows a quiet notice and leaves the toggle unpressed when marking fails', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const button = await screen.findByRole('button', { name: 'Made it today: Coffee' });

    await userEvent.click(button);
    (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(500, {
      title: 'Server error',
      status: 500,
    });

    expect(await screen.findByText("That didn't save just now")).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Nice. Let that feel good.')).toBeNull();
  });
});

describe('TodayPage folding a let-go card', () => {
  let f: FetchMock;
  const phone = { ...letGoHabit, id: uid(10), name: 'Phone' };
  const coffeeName = { name: 'Coffee', expanded: true };
  const slipButton = () => screen.queryByRole('button', { name: 'I slipped: Coffee' });
  const madeItButton = () => screen.queryByRole('button', { name: 'Made it today: Coffee' });

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    localMode.mode.set('account');
  });

  it('opens by default, folds its actions away from its name and keeps the menu, with focus on the name', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const name = await screen.findByRole('button', coffeeName);
    expect(name).toHaveAccessibleDescription('4 days without');
    expect(madeItButton()).toBeInTheDocument();

    await userEvent.click(name);

    expect(name).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(name.getAttribute('aria-controls')!)).not.toBeVisible();
    expect(madeItButton()).toBeNull();
    expect(slipButton()).toBeNull();
    expect(screen.getByRole('button', { name: 'Options for Coffee' })).toBeInTheDocument();
    expect(name).toHaveFocus();

    await userEvent.keyboard('{Enter}');

    expect(name).toHaveAttribute('aria-expanded', 'true');
    expect(slipButton()).toBeInTheDocument();
    expect(name).toHaveFocus();
  });

  it('remembers each card folded on this device on its own', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit, phone]);
    await userEvent.click(await screen.findByRole('button', coffeeName));
    expect(localStorage.getItem('ember.foldedLetGo')).toBe(letGoHabit.id);

    cleanup();
    renderToday();
    await answerLoad(f, [letGoHabit, phone]);
    expect(
      await screen.findByRole('button', { name: 'Coffee', expanded: false }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Phone', expanded: true })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Phone' }));
    await userEvent.click(screen.getByRole('button', { name: 'Coffee' }));
    cleanup();
    renderToday();
    await answerLoad(f, [letGoHabit, phone]);
    expect(
      await screen.findByRole('button', { name: 'Coffee', expanded: true }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Phone', expanded: false })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Phone' }));
    expect(localStorage.getItem('ember.foldedLetGo')).toBeNull();
  });

  it('says Made it on a folded card once the day is marked, and not after undo', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const name = await screen.findByRole('button', coffeeName);

    await userEvent.click(madeItButton()!);
    (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(200, {
      ...letGoHabit,
      today: { ...letGoHabit.today, madeIt: true },
    });
    await waitFor(() => expect(name).toHaveAccessibleDescription('4 days without, Made it'));
    await userEvent.click(name);
    expect(name).toHaveAccessibleDescription('4 days without, Made it');

    await userEvent.click(name);
    await userEvent.click(madeItButton()!);
    (await f.next('DELETE', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(200, letGoHabit);
    await waitFor(() => expect(name).toHaveAccessibleDescription('4 days without'));
  });

  it('drops Made it from the description once the marked day gets a slip', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const name = await screen.findByRole('button', coffeeName);
    await userEvent.click(madeItButton()!);
    (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(200, {
      ...letGoHabit,
      today: { ...letGoHabit.today, madeIt: true },
    });
    await waitFor(() => expect(name).toHaveAccessibleDescription('4 days without, Made it'));

    await userEvent.click(slipButton()!);
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }),
    );
    (await f.next('POST', `/api/habits/${uid(9)}/slips`)).respond(200, {
      ...letGoHabit,
      today: { ...letGoHabit.today, state: 'slipped', slips: 1, madeIt: false },
      stats: { ...letGoHabit.stats, daysFree: 0 },
    });

    await waitFor(() => expect(name).toHaveAccessibleDescription('Starting again, gently'));
  });

  it('still shows a failed Made it when the card was folded while saving', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    const name = await screen.findByRole('button', coffeeName);

    await userEvent.click(madeItButton()!);
    await userEvent.click(name);
    (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-01`)).respond(500, {
      title: 'Server error',
      status: 500,
    });

    expect(await screen.findByText("That didn't save just now")).toBeVisible();
  });

  it.each([
    [
      'paused',
      { state: 'paused' as const },
      { pausedUntil: '2026-11-10' },
      /^Paused until (10 November|November 10)/,
    ],
    [
      'not started',
      { state: 'beforestart' as const },
      { startDate: '2026-11-05' },
      /^Starts (5 November|November 5)/,
    ],
  ])(
    'shows a %s card with its heading and status line and nothing to fold',
    async (_name, today, change, status) => {
      renderToday();
      await answerLoad(f, [{ ...letGoHabit, ...change, today: { ...letGoHabit.today, ...today } }]);

      expect(await screen.findByRole('heading', { name: 'Coffee' })).toBeInTheDocument();
      expect(screen.getByText(status)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();
    },
  );

  it('keeps a fold through a pause', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderToday('/today', client);
    await answerLoad(f, [letGoHabit]);
    await userEvent.click(await screen.findByRole('button', coffeeName));
    const setCoffee = (coffee: typeof letGoHabit) => {
      act(() => {
        client.setQueryData<TodayData>(todayKey, (data) => data && { ...data, letGo: [coffee] });
      });
    };

    setCoffee({
      ...letGoHabit,
      pausedUntil: '2026-11-10',
      today: { ...letGoHabit.today, state: 'paused' },
    });
    expect(await screen.findByText(/^Paused until (10 November|November 10)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Coffee' })).toBeNull();

    setCoffee(letGoHabit);
    expect(
      await screen.findByRole('button', { name: 'Coffee', expanded: false }),
    ).toBeInTheDocument();
    expect(slipButton()).toBeNull();
  });
});

describe('TodayPage sections and order', () => {
  let f: FetchMock;
  const at = (
    id: number,
    name: string,
    time: string | null,
    change: Partial<Habit> = {},
  ): Habit => ({
    ...habit,
    id: uid(id),
    name,
    reminderTime: time,
    reminderTimes: time ? [time] : [],
    ...change,
  });
  const restDay = (id: number, name: string): Habit =>
    at(id, name, null, { frequency: 'weekdays', days: ['mon'] });
  const section = (name: string | RegExp) =>
    screen.getByRole('heading', { level: 2, name }).closest('section')!;
  const rowNames = (name: string | RegExp) =>
    within(section(name))
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
  const choose = async (menu: string, item: string) => {
    await userEvent.click(screen.getByRole('button', { name: menu }));
    await userEvent.click(await screen.findByRole('menuitem', { name: item }));
  };

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
    localStorage.removeItem('ember.notTodayOpen');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    localStorage.removeItem('ember.notTodayOpen');
  });

  it('lists only what is for today, and keeps the rest in a collapsed "Not for today" that this device remembers open', async () => {
    const swim = at(3, 'Swim', null, {
      frequency: 'weekly',
      weeklyTarget: 2,
      stats: { ...habit.stats, week: { done: 2, target: 2 } },
    });
    renderToday();
    await answerLoad(f, [habit, restDay(2, 'Gym'), swim]);

    const toggle = await screen.findByRole('button', { name: 'Not for today · 2' });
    expect(rowNames('For today')).toEqual(['Walk']);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { name: 'Gym' })).toBeNull();

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(rowNames(/Not for today/)).toEqual(['Gym', 'Swim']);
    expect(within(section(/Not for today/)).getByText('Done for this week')).toBeInTheDocument();
    expect(localStorage.getItem('ember.notTodayOpen')).toBe('1');

    cleanup();
    renderToday();
    await answerLoad(f, [habit, restDay(2, 'Gym'), swim]);
    expect(await screen.findByRole('button', { name: 'Not for today · 2' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('says when an every-few-weeks habit done earlier in its weeks is back', async () => {
    const fridge = at(3, 'Clean the fridge', null, {
      frequency: 'weekly',
      periodWeeks: 2,
      stats: {
        ...habit.stats,
        streak: null,
        period: { from: '2026-10-26', to: '2026-11-08', done: 1, target: 1 },
      },
    });
    renderToday();
    await answerLoad(f, [habit, fridge]);

    await userEvent.click(await screen.findByRole('button', { name: 'Not for today · 1' }));
    expect(rowNames(/Not for today/)).toEqual(['Clean the fridge']);
    expect(section(/Not for today/).textContent).toMatch(
      /Done, back on (9 November|November 9)/,
    );
  });

  it('keeps a weekly habit under For today through the check-in that meets its target', async () => {
    const swim = at(3, 'Swim', null, {
      frequency: 'weekly',
      weeklyTarget: 2,
      stats: { ...habit.stats, week: { done: 1, target: 2 } },
    });
    renderToday();
    await answerLoad(f, [swim]);

    await userEvent.click(await screen.findByRole('button', { name: 'Check in Swim for today' }));
    expect(rowNames('For today')).toEqual(['Swim']);
    (await f.next('PUT', `/api/habits/${uid(3)}/days/2026-11-01`)).respond(200, {
      ...swim,
      today: { ...swim.today, state: 'done', completed: true, count: 1 },
      stats: { ...swim.stats, week: { done: 2, target: 2 } },
    });

    expect(await screen.findByText('Swim: checked in for today.')).toBeInTheDocument();
    expect(rowNames('For today')).toEqual(['Swim']);
    expect(screen.queryByRole('button', { name: /Not for today/ })).toBeNull();
  });

  it('saves the full order with "Move down", let-go keys included, and then offers "Sort by time again"', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00'), letGoHabit]);
    await screen.findByRole('heading', { name: 'Meds' });
    expect(screen.queryByRole('button', { name: 'List options' })).toBeNull();

    await choose('Options for Meds', 'Move down');

    const put = await f.next('PUT', '/api/me/today-order');
    expect(put.body).toEqual({ order: [`h:${uid(2)}`, `h:${uid(1)}`, `h:${uid(9)}`] });
    expect(rowNames('For today')).toEqual(['Read', 'Meds']);
    put.respond(200, { order: [`h:${uid(2)}`, `h:${uid(1)}`, `h:${uid(9)}`] });
    expect(await screen.findByText('Meds moved down.')).toBeInTheDocument();
    expect(auth.me.get()?.todayOrder).toEqual([`h:${uid(2)}`, `h:${uid(1)}`, `h:${uid(9)}`]);
    expect(screen.getByRole('button', { name: 'List options' })).toBeInTheDocument();
  });

  it('goes back to the time order with "Sort by time again"', async () => {
    auth.setMe({ ...me, todayOrder: [`h:${uid(2)}`, `h:${uid(1)}`] });
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')], {
      account: { todayOrder: [`h:${uid(2)}`, `h:${uid(1)}`] },
    });
    await screen.findByRole('heading', { name: 'Meds' });
    expect(rowNames('For today')).toEqual(['Read', 'Meds']);

    await choose('List options', 'Sort by time again');

    const put = await f.next('PUT', '/api/me/today-order');
    expect(put.body).toEqual({ order: null });
    put.respond(200, { order: null });
    expect(rowNames('For today')).toEqual(['Meds', 'Read']);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'List options' })).toBeNull());
  });

  it('puts the old order back and says so when the new one did not save', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')]);
    await screen.findByRole('heading', { name: 'Meds' });

    await choose('Options for Read', 'Move up');
    expect(rowNames('For today')).toEqual(['Read', 'Meds']);
    (await f.next('PUT', '/api/me/today-order')).respond(500, { type: 'internal' });

    expect(await screen.findByText("Your new order didn't save")).toBeInTheDocument();
    expect(rowNames('For today')).toEqual(['Meds', 'Read']);
    expect(auth.me.get()?.todayOrder).toBeNull();
  });

  it("moves a routine member within its routine and sends the routine's full habit list, the hidden member in its slot", async () => {
    const routine: Routine = {
      id: uid(5),
      name: 'Morning',
      reminderTime: null,
      reminderChannels: [],
      habitIds: [uid(3), uid(1), uid(2)],
      reminderExclusions: [],
      serverReminders: false,
    };
    renderToday();
    await answerLoad(f, [at(1, 'Walk', null), at(2, 'Water', null), restDay(3, 'Gym')], {
      routines: [routine],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Morning' }));

    await choose('Options for Water', 'Move up');

    const patch = await f.next('PATCH', `/api/routines/${uid(5)}`);
    expect(patch.body).toEqual({ habitIds: [uid(3), uid(2), uid(1)] });
    const block = screen.getByRole('heading', { level: 3, name: 'Morning' }).closest('section')!;
    expect(
      within(block)
        .getAllByRole('heading', { level: 4 })
        .map((h) => h.textContent),
    ).toEqual(['Water', 'Walk']);
    patch.respond(200, { ...routine, habitIds: [uid(3), uid(2), uid(1)] });
    expect(await screen.findByText('Water moved up.')).toBeInTheDocument();
  });

  it('moves a routine as one block with "Move down"', async () => {
    const routine: Routine = {
      id: uid(5),
      name: 'Morning',
      reminderTime: '07:00',
      reminderChannels: [],
      habitIds: [uid(1), uid(2)],
      reminderExclusions: [],
      serverReminders: false,
    };
    renderToday();
    await answerLoad(f, [at(1, 'Walk', null), at(2, 'Water', null), at(3, 'Read', '21:00')], {
      routines: [routine],
    });
    await screen.findByRole('heading', { name: 'Morning' });

    await choose('Options for Morning routine', 'Move down');

    expect((await f.next('PUT', '/api/me/today-order')).body).toEqual({ order: [`h:${uid(3)}`, `r:${uid(5)}`] });
    expect(rowNames('For today')).toEqual(['Read', 'Morning']);
  });

  it('lifts a row after a long press, drags it to the end and saves that order', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')]);
    const row = (await screen.findByRole('heading', { name: 'Meds' })).closest('li')!;

    fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    await waitFor(
      () =>
        expect(
          screen.getAllByText('Moving “Meds”. Let go to drop it here.').length,
        ).toBeGreaterThan(0),
      {
        timeout: 1500,
      },
    );
    fireEvent.pointerMove(row, { pointerId: 1, clientX: 10, clientY: 400 });
    expect(rowNames('For today')).toEqual(['Read', 'Meds']);
    fireEvent.pointerUp(row, { pointerId: 1, clientX: 10, clientY: 400 });

    expect((await f.next('PUT', '/api/me/today-order')).body).toEqual({ order: [`h:${uid(2)}`, `h:${uid(1)}`] });
    expect(screen.queryByText('Moving “Meds”. Let go to drop it here.')).toBeNull();
  });

  it('does not lift a row the pointer moved away from before the hold ended', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')]);
    const row = (await screen.findByRole('heading', { name: 'Meds' })).closest('li')!;

    fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(row, { pointerId: 1, clientX: 10, clientY: 60 });
    await new Promise((resolve) => setTimeout(resolve, 650));
    fireEvent.pointerUp(row, { pointerId: 1, clientX: 10, clientY: 60 });

    expect(screen.queryByText(/Let go to drop it here/)).toBeNull();
    expect(f.all.some((c) => c.url === '/api/me/today-order')).toBe(false);
  });
});

describe('TodayPage habit notes', () => {
  let f: FetchMock;
  const notesUrl = `/api/habit-notes?from=2026-09-02&to=2026-11-01&habitId=${uid(1)}`;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  const todaysNotesUrl = '/api/habit-notes?from=2026-11-01&to=2026-11-01';
  const walkRow = () => screen.getByRole('heading', { name: 'Walk' }).closest('li')!;

  it('writes a note from the row menu, shows earlier ones, saves it as plain text and marks the card', async () => {
    renderToday();
    render(<UpdateToast />);
    await answerLoad(f, [habit]);
    await checkButton();
    (await f.next('GET', todaysNotesUrl)).respond(200, []);
    expect(within(walkRow()).queryByText('Has a note today')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Options for Walk' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Note' }));
    (await f.next('GET', notesUrl)).respond(200, [
      { habitId: uid(1), date: '2026-10-30', text: 'Felt easy.' },
    ]);

    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(await within(dialog).findByText(/Felt easy\./)).toBeInTheDocument();
    const box = within(dialog).getByRole('textbox', { name: 'A note for today, just for you' });
    await userEvent.type(box, 'Heavy, went anyway.');
    expect(within(dialog).getByText('19 / 280')).toBeInTheDocument();
    expect(box).toHaveAttribute('maxlength', '280');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));

    const put = await f.next('PUT', `/api/habits/${uid(1)}/notes/2026-11-01`);
    expect(put.body).toEqual({ text: 'Heavy, went anyway.' });
    put.respond(200, { habitId: uid(1), date: '2026-11-01', text: 'Heavy, went anyway.' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const toast = (await screen.findByRole('button', { name: 'Dismiss' })).closest('[data-tone]')!;
    expect(toast).toHaveTextContent('Note on Walk saved.');

    await vi.waitFor(() => {
      for (const call of f.pending.filter((c) => c.url === todaysNotesUrl)) {
        f.pending.splice(f.pending.indexOf(call), 1);
        call.respond(200, [{ habitId: uid(1), date: '2026-11-01', text: 'Heavy, went anyway.' }]);
      }
      expect(within(walkRow()).getByText('Has a note today')).toBeInTheDocument();
    });
  });

  it('marks a let-go card that has a note today', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    (await f.next('GET', todaysNotesUrl)).respond(200, [
      { habitId: letGoHabit.id, date: '2026-11-01', text: 'Tea instead.' },
    ]);

    const row = (await screen.findByRole('heading', { name: 'Coffee' })).closest('li')!;
    expect(await within(row).findByText('Has a note today')).toBeInTheDocument();
  });

  it('opens the note on its text box and gives focus back to the row menu when it closes', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await checkButton();

    await userEvent.click(screen.getByRole('button', { name: 'Options for Walk' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Note' }));
    (await f.next('GET', notesUrl)).respond(200, []);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    await waitFor(() => expect(within(dialog).getByRole('textbox')).toHaveFocus());

    await userEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Options for Walk' })).toHaveFocus();
  });

  it('keeps the text and says so gently when the note did not save', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await checkButton();
    await userEvent.click(screen.getByRole('button', { name: 'Options for Walk' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Note' }));
    (await f.next('GET', notesUrl)).respond(200, []);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    await userEvent.type(within(dialog).getByRole('textbox'), 'Still counts.');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));
    (await f.next('PUT', `/api/habits/${uid(1)}/notes/2026-11-01`)).fail();

    expect(await within(dialog).findByText(/Your words are still here/)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox')).toHaveValue('Still counts.');
  });

  it('offers a note right after a check-in only when the account asked for it', async () => {
    auth.setMe({ ...me, offerHabitNote: true });
    renderToday();
    await answerLoad(f, [habit], { account: { offerHabitNote: true } });

    await userEvent.click(await checkButton());
    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, doneHabit);

    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(
      within(dialog).getByText('Nice. Want to note how it went? You can skip this.'),
    ).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('offers no note after a check-in on a habit whose own offer is off, even with the account switch on', async () => {
    const quiet: Habit = { ...habit, offerNote: false };
    auth.setMe({ ...me, offerHabitNote: true });
    renderToday();
    await answerLoad(f, [quiet], { account: { offerHabitNote: true } });

    await userEvent.click(await checkButton());
    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, {
      ...doneHabit,
      offerNote: false,
    });

    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('"Not for this habit" on the note offer', () => {
    const read: Habit = { ...habit, id: uid(2), name: 'Read' };
    const offerAfterWalk = async (client?: QueryClient) => {
      auth.setMe({ ...me, offerHabitNote: true });
      renderToday('/today', client);
      await answerLoad(f, [habit, read], { account: { offerHabitNote: true } });
      await userEvent.click(await checkButton());
      (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, doneHabit);
      return screen.findByRole('dialog', { name: 'Walk' });
    };
    const confirmation = /no more note offers for “Walk”/;

    it("turns that habit's offer off, closes the sheet, says where to turn it back on and keeps offering for other habits", async () => {
      const dialog = await offerAfterWalk();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Not for this habit' }));
      const sent = await f.next('PATCH', `/api/habits/${uid(1)}`);
      expect(sent.body).toEqual({ offerNote: false });
      sent.respond(200, { ...doneHabit, offerNote: false });

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const shown = screen.getByText(confirmation, { selector: '[role="status"] p' });
      expect(shown).toBeVisible();
      expect(shown.closest('[role="status"]')).toHaveAttribute('aria-live', 'off');
      expect(screen.getByText(confirmation, { selector: '[aria-live="polite"]' })).toBeInTheDocument();
      expect(auth.me.get()?.offerHabitNote).toBe(true);

      await userEvent.click(screen.getByRole('button', { name: 'Check in Read for today' }));
      (await f.next('PUT', `/api/habits/${uid(2)}/days/2026-11-01`)).respond(200, {
        ...doneHabit,
        id: uid(2),
        name: 'Read',
      });
      expect(await screen.findByRole('dialog', { name: 'Read' })).toBeInTheDocument();
      expect(screen.queryByText(confirmation)).toBeNull();
    });

    it("hands the habit's edit screen the offer as turned off, so a later save there doesn't turn it back on", async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      client.setQueryData(habitQueryKey(uid(1)), habit);
      const dialog = await offerAfterWalk(client);

      await userEvent.click(within(dialog).getByRole('button', { name: 'Not for this habit' }));
      (await f.next('PATCH', `/api/habits/${uid(1)}`)).respond(200, { ...doneHabit, offerNote: false });

      await waitFor(() =>
        expect(client.getQueryData<Habit>(habitQueryKey(uid(1)))?.offerNote).toBe(false),
      );
    });

    it('keeps the sheet open and the offer on when turning it off fails', async () => {
      const dialog = await offerAfterWalk();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Not for this habit' }));
      (await f.next('PATCH', `/api/habits/${uid(1)}`)).fail();

      expect(
        await within(dialog).findByText(
          "The Ember server can't be reached right now. Please try again in a little while.",
        ),
      ).toBeInTheDocument();
      expect(within(dialog).getByText('Note offers are still on')).toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: 'Walk' })).toBeInTheDocument();
      expect(screen.queryByText(confirmation)).toBeNull();
    });

    it('is not offered when the note was opened from the row menu', async () => {
      renderToday();
      await answerLoad(f, [habit]);
      await userEvent.click(await screen.findByRole('button', { name: 'Options for Walk' }));
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Note' }));

      const dialog = await screen.findByRole('dialog', { name: 'Walk' });
      expect(within(dialog).getByRole('button', { name: 'Not now' })).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Not for this habit' })).toBeNull();
    });
  });

  it("never offers a note after a check-in while the account's switch is off, whatever the habit's own says", async () => {
    renderToday();
    await answerLoad(f, [habit]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`)).respond(200, doneHabit);

    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('TodayPage review fixes', () => {
  let f: FetchMock;
  const at = (
    id: number,
    name: string,
    time: string | null,
    change: Partial<Habit> = {},
  ): Habit => ({
    ...habit,
    id: uid(id),
    name,
    reminderTime: time,
    reminderTimes: time ? [time] : [],
    ...change,
  });
  const restDay = (id: number, name: string): Habit =>
    at(id, name, null, { frequency: 'weekdays', days: ['mon'] });
  const forToday = () =>
    within(screen.getByRole('heading', { level: 2, name: 'For today' }).closest('section')!)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.textContent);
  const choose = async (menu: string, item: string) => {
    await userEvent.click(screen.getByRole('button', { name: menu }));
    await userEvent.click(await screen.findByRole('menuitem', { name: item }));
  };
  const lift = async (name: string) => {
    const row = (await screen.findByRole('heading', { name })).closest('li')!;
    fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    await waitFor(
      () =>
        expect(
          screen.getAllByText(`Moving “${name}”. Let go to drop it here.`).length,
        ).toBeGreaterThan(0),
      {
        timeout: 1500,
      },
    );
    return row;
  };

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
    localStorage.removeItem('ember.notTodayOpen');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    localStorage.removeItem('ember.notTodayOpen');
  });

  it('checks in a paused habit under Not for today without a warning', async () => {
    const paused = at(2, 'Read', null, {
      pausedToday: true,
      pausedUntil: '2026-11-08',
      today: { ...habit.today, state: 'paused' },
    });
    renderToday();
    await answerLoad(f, [habit, paused]);

    await userEvent.click(await screen.findByRole('button', { name: 'Not for today · 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Check in Read for today' }));

    expect((await f.next('PUT', `/api/habits/${uid(2)}/days/2026-11-01`)).body).toEqual({
      completed: true,
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opens Not for today for a reminder link to a habit in it', async () => {
    renderToday(`/today?habit=${uid(2)}`);
    await answerLoad(f, [habit, restDay(2, 'Gym')]);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Not for today · 1' })).toHaveAttribute(
        'aria-expanded',
        'true',
      ),
    );
    expect(screen.getByRole('heading', { name: 'Gym' })).toBeVisible();
  });

  it('keeps dragging after a reload dropped a row, and saves only rows that are still there', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00'), at(3, 'Tea', null)]);
    const row = await lift('Meds');
    fireEvent.pointerMove(row, { pointerId: 1, clientX: 10, clientY: 400 });

    act(() => deviceSync.synced.update((n) => n + 1));
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(3, 'Tea', null)]);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Read' })).toBeNull());
    expect(forToday()).toEqual(['Tea', 'Meds']);
    fireEvent.pointerUp(row, { pointerId: 1, clientX: 10, clientY: 400 });

    expect((await f.next('PUT', '/api/me/today-order')).body).toEqual({ order: [`h:${uid(3)}`, `h:${uid(1)}`] });
  });

  it('blocks touch scrolling only while a row is lifted', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')]);
    await screen.findByRole('heading', { name: 'Meds' });
    const touch = () => {
      const event = new Event('touchmove', { cancelable: true, bubbles: true });
      document.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(touch()).toBe(false);

    const row = await lift('Meds');
    expect(touch()).toBe(true);
    fireEvent.pointerCancel(row, { pointerId: 1 });
    expect(touch()).toBe(false);
  });

  it('after Escape, swallows the click of the still-held press even when it ends late, and nothing moves', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')]);
    const row = await lift('Meds');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(await screen.findByText('Nothing moved.')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 500));
    fireEvent.pointerUp(row, { pointerId: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Check in Meds for today' }));

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(f.all.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('puts back the order the server last confirmed, not an unconfirmed one, when saves fail', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00'), at(3, 'Tea', null)]);
    await screen.findByRole('heading', { name: 'Meds' });

    await choose('Options for Meds', 'Move down');
    await choose('Options for Meds', 'Move down');
    expect(forToday()).toEqual(['Read', 'Tea', 'Meds']);
    (await f.next('PUT', '/api/me/today-order')).respond(500, { type: 'internal' });
    (await f.next('PUT', '/api/me/today-order')).respond(500, { type: 'internal' });

    expect(await screen.findByText("Your new order didn't save")).toBeInTheDocument();
    expect(forToday()).toEqual(['Meds', 'Read', 'Tea']);
    expect(auth.me.get()?.todayOrder).toBeNull();
  });

  it('sends routine moves one at a time and hands the saved routine to the Routines screens', async () => {
    const routine: Routine = {
      id: uid(5),
      name: 'Morning',
      reminderTime: null,
      reminderChannels: [],
      habitIds: [uid(1), uid(2), uid(3)],
      reminderExclusions: [],
      serverReminders: false,
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['routines'], [routine]);
    renderToday('/today', client);
    await answerLoad(f, [at(1, 'Walk', null), at(2, 'Water', null), at(3, 'Stretch', null)], {
      routines: [routine],
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Morning' }));

    await choose('Options for Stretch', 'Move up');
    await choose('Options for Stretch', 'Move up');
    const first = await f.next('PATCH', `/api/routines/${uid(5)}`);
    expect(first.body).toEqual({ habitIds: [uid(1), uid(3), uid(2)] });
    expect(f.pending.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    first.respond(200, { ...routine, habitIds: [uid(1), uid(3), uid(2)] });
    const second = await f.next('PATCH', `/api/routines/${uid(5)}`);
    expect(second.body).toEqual({ habitIds: [uid(3), uid(1), uid(2)] });
    second.respond(200, { ...routine, habitIds: [uid(3), uid(1), uid(2)] });

    await waitFor(() =>
      expect(client.getQueryData<Routine[]>(['routines'])?.[0]?.habitIds).toEqual([uid(3), uid(1), uid(2)]),
    );
  });

  it('moves focus to For today after "Sort by time again" takes the list menu away', async () => {
    renderToday();
    await answerLoad(f, [at(1, 'Meds', '08:00'), at(2, 'Read', '21:00')], {
      account: { todayOrder: [`h:${uid(2)}`, `h:${uid(1)}`] },
    });
    await screen.findByRole('heading', { name: 'Meds' });

    await choose('List options', 'Sort by time again');

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'For today' })).toHaveFocus(),
    );
  });

  it("offers Save only once the day's note has loaded and the text changed, so a slow load never deletes it", async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await checkButton();
    await choose('Options for Walk', 'Note');
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    const save = within(dialog).getByRole('button', { name: 'Save note' });

    expect(save).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(save);
    (await f.next('GET', `/api/habit-notes?from=2026-09-02&to=2026-11-01&habitId=${uid(1)}`)).respond(200, [
      { habitId: uid(1), date: '2026-11-01', text: 'Kept.' },
    ]);
    await waitFor(() => expect(within(dialog).getByRole('textbox')).toHaveValue('Kept.'));
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(f.all.some((c) => c.url.startsWith(`/api/habits/${uid(1)}/notes`))).toBe(false);

    await userEvent.type(within(dialog).getByRole('textbox'), ' Still.');
    expect(save).not.toHaveAttribute('aria-disabled');
  });
});

describe('TodayPage routine row', () => {
  let f: FetchMock;
  const member = (id: number, name: string, change: Partial<Habit> = {}): Habit => ({
    ...habit,
    id: uid(id),
    name,
    ...change,
  });
  const day = (state: Habit['today']['state'], change: Partial<Habit['today']> = {}) => ({
    today: { ...habit.today, state, ...change },
  });
  const morning = (members: number[]): Routine => ({
    id: uid(5),
    name: 'Morning',
    reminderTime: null,
    reminderChannels: [],
    habitIds: members.map(uid),
    reminderExclusions: [],
    serverReminders: false,
  });
  const toggle = () => screen.findByRole('button', { name: 'Morning' });

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('counts skipped members as settled, partial ones as open, and leaves paused ones out of the progress', async () => {
    renderToday();
    await answerLoad(
      f,
      [
        member(1, 'Walk', day('done', { completed: true, count: 1 })),
        member(2, 'Water', day('notdone', { completed: false, skipped: true })),
        member(3, 'Read'),
        member(4, 'Stretch', { timesPerDay: 2, ...day('partial', { count: 1 }) }),
        member(6, 'Meds', { pausedToday: true, ...day('paused') }),
      ],
      { routines: [morning([1, 2, 3, 4, 6])] },
    );

    expect(await toggle()).toHaveAccessibleDescription('2 of 4 done');
    expect(screen.getByText('2/4')).toBeInTheDocument();
  });

  it('says Done today once every member is done or skipped, and shows the low-day line on a low day', async () => {
    renderToday();
    await answerLoad(
      f,
      [
        member(1, 'Walk', day('done', { completed: true, count: 1 })),
        member(2, 'Water', day('notdone', { completed: false, skipped: true })),
      ],
      { routines: [morning([1, 2])] },
    );
    expect(await toggle()).toHaveAccessibleDescription('Done today');
    cleanup();

    renderToday();
    (await f.next('GET', '/api/me')).respond(200, me);
    (await f.next('GET', '/api/habits')).respond(200, [
      member(1, 'Walk', day('lowday')),
      member(2, 'Water', day('lowday')),
    ]);
    (await f.next('GET', '/api/low-days?from=2026-11-01&to=2026-11-01')).respond(200, [
      '2026-11-01',
    ]);
    (await f.next('GET', '/api/stats/weekly')).respond(200, weekly);
    (await f.next('GET', '/api/routines')).respond(200, [morning([1, 2])]);
    expect(await toggle()).toHaveAccessibleDescription('Resting');
  });

  it('opens and closes with a tap or the keyboard, and the members it controls show only while open', async () => {
    renderToday();
    await answerLoad(f, [member(1, 'Walk'), member(2, 'Water')], { routines: [morning([1, 2])] });
    const button = await toggle();
    const members = document.getElementById(button.getAttribute('aria-controls')!)!;

    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(members).not.toBeVisible();
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(within(members).getByRole('heading', { level: 4, name: 'Walk' })).toBeVisible();
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { level: 4 })).toBeNull();
  });

  it('remembers an open routine on this device after a reload', async () => {
    renderToday();
    await answerLoad(f, [member(1, 'Walk')], { routines: [morning([1])] });
    await userEvent.click(await toggle());
    cleanup();

    renderToday();
    await answerLoad(f, [member(1, 'Walk')], { routines: [morning([1])] });
    expect(await toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('heading', { level: 4, name: 'Walk' })).toBeVisible();
  });

  it('starts closed and still opens when this device refuses storage', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    renderToday();
    await answerLoad(f, [member(1, 'Walk')], { routines: [morning([1])] });

    const button = await toggle();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('heading', { level: 4, name: 'Walk' })).toBeVisible();
  });

  it('lifts the closed routine row with a long press and drops it as one block, without the ending tap opening it', async () => {
    renderToday();
    await answerLoad(
      f,
      [
        member(1, 'Walk'),
        member(2, 'Water'),
        member(3, 'Read', { reminderTime: '21:00', reminderTimes: ['21:00'] }),
      ],
      {
        routines: [{ ...morning([1, 2]), reminderTime: '07:00' }],
      },
    );
    const row = (await toggle()).closest('li')!;

    fireEvent.pointerDown(row, { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    await waitFor(
      () =>
        expect(
          screen.getAllByText('Moving “Morning routine”. Let go to drop it here.').length,
        ).toBeGreaterThan(0),
      {
        timeout: 1500,
      },
    );
    fireEvent.pointerMove(row, { pointerId: 1, clientX: 10, clientY: 400 });
    fireEvent.pointerUp(row, { pointerId: 1, clientX: 10, clientY: 400 });
    fireEvent.click(await toggle());

    expect((await f.next('PUT', '/api/me/today-order')).body).toEqual({ order: [`h:${uid(3)}`, `r:${uid(5)}`] });
    expect(await toggle()).toHaveAttribute('aria-expanded', 'false');
  });

  it('updates the progress when a member is checked in inside the open routine', async () => {
    renderToday();
    await answerLoad(f, [member(1, 'Walk'), member(2, 'Water')], { routines: [morning([1, 2])] });
    const button = await toggle();
    expect(button).toHaveAccessibleDescription('0 of 2 done');
    await userEvent.click(button);

    await userEvent.click(screen.getByRole('button', { name: 'Check in Walk for today' }));
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-01`);
    expect(put.body).toEqual({ completed: true });
    put.respond(200, { ...doneHabit, id: uid(1), name: 'Walk' });

    await waitFor(() => expect(button).toHaveAccessibleDescription('1 of 2 done'));
  });

  it('opens the routine a reminder link points into, then scrolls to and rings the habit', async () => {
    const scrolled = vi.fn<(this: Element, options?: ScrollIntoViewOptions) => void>(function (
      this: Element,
    ) {});
    Element.prototype.scrollIntoView = scrolled;
    renderToday(`/today?habit=${uid(2)}`);
    await answerLoad(f, [member(1, 'Walk'), member(2, 'Water')], { routines: [morning([1, 2])] });

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Morning' })).toHaveAttribute(
        'aria-expanded',
        'true',
      ),
    );
    const row = screen.getByRole('heading', { level: 4, name: 'Water' }).closest('li')!;
    expect(row).toBeVisible();
    await waitFor(() => expect(scrolled.mock.contexts).toEqual([row]));
    expect(row.firstElementChild!.className).toMatch(/ring-primary/);
  });

  it("points the guide's check-in at a shown check button, never one inside a closed routine", async () => {
    renderToday();
    await answerLoad(f, [member(1, 'Walk'), member(2, 'Read')], { routines: [morning([1])] });
    await screen.findByRole('button', { name: 'Morning' });

    expect(findGuideTarget('check-in')).toBe(
      screen.getByRole('button', { name: 'Check in Read for today' }),
    );
  });
});

describe('TodayPage while Ember is being upgraded', () => {
  let f: FetchMock;
  const upgrade = (retryAfter: number) => ({
    status: 503,
    body: { type: 'maintenance', title: 'Ember is resting', status: 503 },
    headers: { 'X-Ember-Fallback': '1', 'Retry-After': String(retryAfter) },
  });
  const unplugged = { status: 0, body: null, headers: {} };
  const healthy = (url: string) => {
    if (url === '/api/me') return { status: 200, body: me, headers: {} };
    if (url === '/api/habits') return { status: 200, body: [habit], headers: {} };
    if (url === '/api/stats/weekly') return { status: 200, body: weekly, headers: {} };
    return { status: 200, body: [], headers: {} };
  };
  const habitCalls = () => f.all.filter((call) => call.url === '/api/habits').length;
  const apiCalls = () => f.all.filter((call) => call.url.startsWith('/api/')).length;

  async function flush(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function serve(answer: (url: string) => { status: number; body: unknown; headers: Record<string, string> }) {
    for (let round = 0; round < 6; round++) {
      const open = f.pending.splice(0).filter((call) => call.url.startsWith('/api/'));
      for (const call of open) {
        const { status, body, headers } = answer(call.url);
        if (status === 0) call.fail();
        else call.respond(status, body, headers);
      }
      await flush();
    }
  }

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    auth.clearSession();
    localMode.mode.set('account');
  });

  it('shows the upgrade panel instead of "can\'t be reached", retries after Retry-After without a tap, and shows the habits once the API answers', async () => {
    renderToday();
    await flush();
    await serve(() => upgrade(7));

    expect(screen.getByRole('heading', { level: 2, name: 'Ember is updating' })).toBeInTheDocument();
    expect(screen.queryByText(/can't be reached/)).toBeNull();
    expect(screen.queryByText("Your habits didn't load")).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('Loading your habits')).toBeNull();
    const firstRun = habitCalls();
    expect(firstRun).toBe(1);

    const sent = apiCalls();
    await flush(6_999);
    expect(apiCalls()).toBe(sent);
    await flush(1);
    expect(apiCalls()).toBeGreaterThan(sent);
    expect(screen.getByRole('heading', { level: 2, name: 'Ember is updating' })).toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).toBeNull();
    await serve(() => upgrade(7));
    expect(habitCalls()).toBe(firstRun + 1);
    expect(screen.getByRole('heading', { level: 2, name: 'Ember is updating' })).toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).toBeNull();

    const sentAgain = apiCalls();
    await flush(6_999);
    expect(apiCalls()).toBe(sentAgain);
    await flush(1);
    expect(apiCalls()).toBeGreaterThan(sentAgain);
    await serve(healthy);
    expect(habitCalls()).toBe(firstRun + 2);

    expect(screen.getByRole('button', { name: 'Check in Walk for today' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ember is updating' })).toBeNull();
  });

  it('says "Your habits didn\'t load" with the offline text once the device goes offline after a maintenance answer', async () => {
    renderToday();
    await flush();
    await serve(() => upgrade(5));
    expect(screen.getByRole('heading', { name: 'Ember is updating' })).toBeInTheDocument();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await flush(5_000);
    await serve(() => unplugged);

    expect(screen.getByText("Your habits didn't load")).toBeInTheDocument();
    expect(screen.getByText('You may be offline. Check your connection and try again.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ember is updating' })).toBeNull();
  });

  it('waits by itself with the server-down copy while the server is down, and shows the habits once it answers', async () => {
    renderToday();
    await flush();
    await serve(() => unplugged);

    const down = "The Ember server can't be reached right now";
    expect(screen.getByRole('heading', { level: 2, name: down })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'contact@nicowoellnitz.de' })).toBeInTheDocument();
    expect(screen.queryByText("Your habits didn't load")).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText(/offline/)).toBeNull();

    const sent = apiCalls();
    await flush(20_000);
    expect(apiCalls()).toBeGreaterThan(sent);
    await serve(() => ({ status: 503, body: { type: 'maintenance', reason: 'unreachable' }, headers: { 'X-Ember-Fallback': '1' } }));
    expect(screen.getByRole('heading', { level: 2, name: down })).toBeInTheDocument();

    await flush(20_000);
    await serve(healthy);
    expect(screen.getByRole('button', { name: 'Check in Walk for today' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: down })).toBeNull();
  });

  it('shows "Your habits didn\'t load" instead of waiting when loading fails without a server answer', async () => {
    renderToday();
    await flush();
    await serve((url) => (url === '/api/habits' ? { status: 200, body: {}, headers: {} } : healthy(url)));

    expect(screen.getByText("Your habits didn't load")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: "The Ember server can't be reached right now" })).toBeNull();
  });
});

describe('TodayPage moment door', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('links to the moment and carries the guide target the "Show me" help points at', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await checkButton();

    const door = screen.getByRole('link', { name: /^I need a moment/ });
    expect(door).toHaveAttribute('href', '/moment');
    expect(door).toHaveAttribute('data-guide', 'moment');
    expect(findGuideTarget('moment')).toBe(door);
  });

  it('is named by its label alone, without a line of explanation in the name', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    await checkButton();

    expect(screen.getByRole('link', { name: 'I need a moment' })).toBeInTheDocument();
  });
});

describe('TodayPage New habit link', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('sits in the For today section header and is the only New habit link', async () => {
    renderToday();
    await answerLoad(f, [habit]);

    const section = (await screen.findByRole('heading', { name: 'For today' })).closest('section')!;
    expect(within(section).getByRole('link', { name: 'New habit' })).toHaveAttribute(
      'href',
      '/habits/new',
    );
    expect(screen.getAllByRole('link', { name: 'New habit' })).toHaveLength(1);
  });

  it('is still there, once, for someone with only a let-go habit (guard: no For today section)', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);

    expect(await screen.findByRole('heading', { name: 'Letting go' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'For today' })).toBeNull();
    const links = screen.getAllByRole('link', { name: 'New habit' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/habits/new');
  });
});

describe('TodayPage warmth banner focus', () => {
  let f: FetchMock;
  const mara = {
    id: 7,
    name: 'Mara',
    asking: false,
    checkedInToday: null,
    muted: false,
    shareFlame: false,
    renamedFrom: null,
    joinedViaMyCode: false,
    canSendWarmth: true,
  };
  const waiting = (count: number): Fireside => ({
    enabled: true,
    name: 'Nia',
    notify: false,
    askingUntil: null,
    code: null,
    friends: [mara],
    warmth: Array.from({ length: count }, (_, i) => ({
      id: 5 + i,
      friendId: 7,
      name: 'Mara',
      message: 'proud' as const,
      sentAt: '2026-11-01T08:00:00Z',
    })),
    consentVersion: '2026-11',
    consentGiven: true,
  });

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('puts focus on For today after the last warmth is dismissed with Okay', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    (await f.next('GET', '/api/fireside')).respond(200, waiting(1));

    await userEvent.click(await screen.findByRole('button', { name: 'Okay, from Mara' }));
    (await f.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);

    await waitFor(() => expect(screen.getByRole('heading', { name: 'For today' })).toHaveFocus());
  });

  it('puts focus on For today after Okay to all, with one dismiss per warmth', async () => {
    renderToday();
    await answerLoad(f, [habit]);
    (await f.next('GET', '/api/fireside')).respond(200, waiting(4));

    await userEvent.click(await screen.findByRole('button', { name: 'Okay to all' }));
    for (const id of [5, 6, 7, 8]) {
      (await f.next('POST', `/api/fireside/warmth/${id}/dismiss`)).respond(204);
    }

    await waitFor(() => expect(screen.getByRole('heading', { name: 'For today' })).toHaveFocus());
  });

  it('puts focus on the page heading when there is no For today section', async () => {
    renderToday();
    await answerLoad(f, [letGoHabit]);
    (await f.next('GET', '/api/fireside')).respond(200, waiting(1));

    await userEvent.click(await screen.findByRole('button', { name: 'Okay, from Mara' }));
    (await f.next('POST', '/api/fireside/warmth/5/dismiss')).respond(204);

    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toHaveFocus());
  });
});

describe('TodayPage note offer after the reward', () => {
  let f: FetchMock;
  const day = `/api/habits/${uid(1)}/days/2026-11-01`;
  const dayOf = (id: number) => `/api/habits/${uid(id)}/days/2026-11-01`;
  const water: Habit = {
    ...habit,
    id: uid(2),
    name: 'Water',
    timesPerDay: 3,
  };
  const waterAt = (count: number): Habit => ({
    ...water,
    today: { ...water.today, state: count > 0 ? 'partial' : 'pending', count },
  });
  const rewardEnds = (button: HTMLElement) =>
    fireEvent(button, new Event('webkitAnimationEnd', { bubbles: true }));
  const noDialog = () => expect(screen.queryByRole('dialog')).toBeNull();

  async function load(habits: AnyHabit[], routines: Routine[] = []) {
    auth.setMe({ ...me, offerHabitNote: true });
    renderToday();
    await answerLoad(f, habits, { account: { offerHabitNote: true }, routines });
  }

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
    document.documentElement.style.setProperty('--ember-reward', 'glow');
    document.documentElement.style.setProperty('--ember-dur-slow', '20ms');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    document.documentElement.style.removeProperty('--ember-reward');
    document.documentElement.style.removeProperty('--ember-dur-slow');
  });

  it('waits for the check-in reward to end before opening the sheet', async () => {
    await load([habit]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    noDialog();

    rewardEnds(await checkButton());
    expect(await screen.findByRole('dialog', { name: 'Walk' })).toBeInTheDocument();
  });

  it("opens the sheet once the campfire's flare is over when the save returns after the reward", async () => {
    await load([habit]);

    await userEvent.click(await checkButton());
    rewardEnds(await checkButton());
    noDialog();
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    noDialog();

    expect(await screen.findByRole('dialog', { name: 'Walk' })).toBeInTheDocument();
  });

  it('drops the offer when a menu is open by the time it would come', async () => {
    await load([habit, water]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    const walkButton = await checkButton();
    await userEvent.click(screen.getByRole('button', { name: 'Options for Water' }));
    const menu = await screen.findByRole('menu');
    await new Promise((resolve) => setTimeout(resolve, 800));
    rewardEnds(walkButton);

    noDialog();
    expect(menu).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    noDialog();
  });

  it('drops the offer when the check-in is undone before the reward ends', async () => {
    await load([habit]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    noDialog();

    await userEvent.click(await checkButton());
    (await f.next('DELETE', day)).respond(200, habit);
    expect(await screen.findByText('Walk: check-in cleared.')).toBeInTheDocument();
    rewardEnds(await checkButton());

    noDialog();
  });

  it('offers nothing when the save fails, also after the reward ends (guard: nothing is pending after a failed save)', async () => {
    await load([habit]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', day)).respond(500);
    expect(await screen.findByText("Your check-in for Walk didn't save")).toBeInTheDocument();
    rewardEnds(await checkButton());

    noDialog();
  });

  it("keeps one habit's pending offer when another habit's check-in is taken back", async () => {
    await load([habit, water]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    noDialog();

    const walkButton = await checkButton();
    await userEvent.click(screen.getByRole('button', { name: /^Check in Water for today/ }));
    const first = await f.next('PUT', dayOf(2));
    expect(first.body).toEqual({ count: 1 });
    first.respond(200, waterAt(1));
    expect(await screen.findByText('Water: 1 of 3 for today.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Take one check-in off Water' }));
    const back = await f.next('PUT', dayOf(2));
    expect(back.body).toEqual({ count: 0 });
    back.respond(200, waterAt(0));
    expect(await screen.findByText('Water: check-ins cleared for today.')).toBeInTheDocument();
    noDialog();

    rewardEnds(walkButton);
    expect(await screen.findByRole('dialog', { name: 'Walk' })).toBeInTheDocument();
  });

  it("cancels another habit's pending offer when a note is started by hand", async () => {
    await load([habit, water]);

    await userEvent.click(await checkButton());
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    noDialog();

    const walkButton = await checkButton();
    await userEvent.click(screen.getByRole('button', { name: 'Options for Water' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Note' }));
    (await f.next('GET', `/api/habit-notes?from=2026-09-02&to=2026-11-01&habitId=${uid(2)}`)).respond(200, []);
    expect(await screen.findByRole('dialog', { name: 'Water' })).toBeInTheDocument();

    rewardEnds(walkButton);

    expect(screen.getByRole('dialog', { name: 'Water' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Walk' })).toBeNull();
  });

  it('keeps a note started by hand while another check-in is still saving', async () => {
    await load([habit, water]);

    const walkButton = await checkButton();
    await userEvent.click(walkButton);
    const save = await f.next('PUT', day);
    await userEvent.click(screen.getByRole('button', { name: 'Options for Water' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Note' }));
    (await f.next('GET', `/api/habit-notes?from=2026-09-02&to=2026-11-01&habitId=${uid(2)}`)).respond(200, []);
    expect(await screen.findByRole('dialog', { name: 'Water' })).toBeInTheDocument();

    save.respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();
    rewardEnds(walkButton);

    expect(screen.getByRole('dialog', { name: 'Water' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Walk' })).toBeNull();
  });

  it('offers the note for the latest check-in when the saves return out of order', async () => {
    const read: Habit = { ...habit, id: uid(3), name: 'Read' };
    await load([habit, read]);

    const walkButton = await checkButton();
    const readButton = screen.getByRole('button', { name: /^Check in Read for today/ });
    await userEvent.click(walkButton);
    const walkSave = await f.next('PUT', day);
    await userEvent.click(readButton);
    (await f.next('PUT', dayOf(3))).respond(200, { ...read, today: doneHabit.today });
    expect(await screen.findByText('Read: checked in for today.')).toBeInTheDocument();
    walkSave.respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();

    rewardEnds(walkButton);
    rewardEnds(readButton);

    expect(await screen.findByRole('dialog', { name: 'Read' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Walk' })).toBeNull();
  });

  it('still offers the note for a check-in when a later one fails to save', async () => {
    const read: Habit = { ...habit, id: uid(3), name: 'Read' };
    await load([habit, read]);

    const walkButton = await checkButton();
    await userEvent.click(walkButton);
    const walkSave = await f.next('PUT', day);
    await userEvent.click(screen.getByRole('button', { name: /^Check in Read for today/ }));
    (await f.next('PUT', dayOf(3))).respond(500);
    expect(await screen.findByText("Your check-in for Read didn't save")).toBeInTheDocument();
    walkSave.respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();

    rewardEnds(walkButton);

    expect(await screen.findByRole('dialog', { name: 'Walk' })).toBeInTheDocument();
  });

  it("drops an earlier habit's waiting offer once a later check-in starts, so closing the later offer leaves none waiting", async () => {
    const read: Habit = { ...habit, id: uid(3), name: 'Read' };
    await load([habit, read]);

    const walkButton = await checkButton();
    await userEvent.click(walkButton);
    (await f.next('PUT', day)).respond(200, doneHabit);
    expect(await screen.findByText('Walk: checked in for today.')).toBeInTheDocument();

    const readButton = screen.getByRole('button', { name: /^Check in Read for today/ });
    await userEvent.click(readButton);
    const readSave = await f.next('PUT', dayOf(3));
    rewardEnds(walkButton);
    noDialog();

    readSave.respond(200, { ...read, today: doneHabit.today });
    expect(await screen.findByText('Read: checked in for today.')).toBeInTheDocument();
    rewardEnds(readButton);
    const dialog = await screen.findByRole('dialog', { name: 'Read' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not for this habit' }));
    (await f.next('PATCH', `/api/habits/${uid(3)}`)).respond(200, {
      ...read,
      today: doneHabit.today,
      offerNote: false,
    });
    await waitFor(noDialog);

    rewardEnds(walkButton);
    rewardEnds(readButton);
    noDialog();
  });

  it('opens the offered sheet when the routine holding the habit is collapsed (guard: its reward cannot end while hidden)', async () => {
    const member: Habit = { ...habit, name: 'Stretch' };
    const routine: Routine = {
      id: uid(5),
      name: 'Morning',
      reminderTime: null,
      reminderChannels: [],
      habitIds: [member.id],
      reminderExclusions: [],
      serverReminders: false,
    };
    await load([member], [routine]);
    const toggle = await screen.findByRole('button', { name: 'Morning' });
    if (toggle.getAttribute('aria-expanded') !== 'true') await userEvent.click(toggle);

    await userEvent.click(await screen.findByRole('button', { name: 'Check in Stretch for today' }));
    (await f.next('PUT', day)).respond(200, { ...member, today: { ...member.today, state: 'done', completed: true } });
    expect(await screen.findByText('Stretch: checked in for today.')).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(await screen.findByRole('dialog', { name: 'Stretch' })).toBeInTheDocument();
  });

  it('opens the offered sheet when Not for today is closed over the habit (guard: its reward cannot end while hidden)', async () => {
    const paused: Habit = {
      ...habit,
      name: 'Read',
      pausedToday: true,
      pausedUntil: '2026-11-08',
      today: { ...habit.today, state: 'paused' },
    };
    localStorage.removeItem('ember.notTodayOpen');
    await load([paused]);
    const toggle = await screen.findByRole('button', { name: 'Not for today · 1' });
    await userEvent.click(toggle);

    await userEvent.click(await screen.findByRole('button', { name: 'Check in Read for today' }));
    (await f.next('PUT', day)).respond(200, { ...paused, today: { ...paused.today, state: 'done', completed: true } });
    expect(await screen.findByText('Read: checked in for today.')).toBeInTheDocument();
    noDialog();

    fireEvent.click(toggle);

    expect(await screen.findByRole('dialog', { name: 'Read' })).toBeInTheDocument();
    localStorage.removeItem('ember.notTodayOpen');
  });
});
