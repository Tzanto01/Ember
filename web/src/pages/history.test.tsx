import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyHabit, DayEntry } from '@/lib/models';
import { auth } from '@/lib/services';
import { type FetchMock, habit, letGoHabit, me, mockFetch, uid } from '@/test/test-support';
import HistoryPage from './history';

const localToday = '2026-11-04';

function renderHistory(path = '/history') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/history', Component: HistoryPage },
      { path: '/history/:habitId', Component: HistoryPage },
    ],
    { initialEntries: [path] },
  );
  const view = render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return view.container;
}

async function answerHabits(f: FetchMock, habits: AnyHabit[]) {
  (await f.next('GET', '/api/me')).respond(200, { ...me, localToday });
  (await f.next('GET', '/api/habits')).respond(200, habits);
}

async function answerMonth(f: FetchMock, n: number, from: string, to: string, days: DayEntry[] = []) {
  (await f.next('GET', `/api/habits/${uid(n)}/days?from=${from}&to=${to}`)).respond(200, days);
  (await f.next('GET', `/api/low-days?from=${from}&to=${to}`)).respond(200, []);
}

const dayButtonIds = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('button[id^="day-"]')).map((b) => b.id);

describe('HistoryPage', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe(me);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('makes only the editable days of the shown month day buttons', async () => {
    const container = renderHistory();
    await answerHabits(f, [{ ...habit, startDate: '2026-11-02' }]);
    await answerMonth(f, 1, '2026-11-02', '2026-11-04');

    await waitFor(() =>
      expect(dayButtonIds(container)).toEqual(['day-2026-11-02', 'day-2026-11-03', 'day-2026-11-04']),
    );
    for (const id of dayButtonIds(container)) {
      expect(container.querySelector(`#${id}`)).toHaveAttribute('aria-expanded', 'false');
    }
  });

  it('follows the server\'s local day, not the stale cached one, when choosing the month', async () => {
    auth.setMe({ ...me, localToday: '2026-10-31' });
    renderHistory(`/history/${uid(1)}`);

    (await f.next('GET', '/api/me')).respond(200, { ...me, localToday: '2026-11-02' });
    (await f.next('GET', '/api/habits')).respond(200, [habit]);

    await answerMonth(f, 1, '2026-11-01', '2026-11-02');
    expect(f.all.some((c) => c.url.includes('to=2026-10-'))).toBe(false);
  });

  it('marks a day done from the day panel and shows it as done', async () => {
    const container = renderHistory();
    await answerHabits(f, [habit]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04');
    const day = await waitFor(() => {
      const button = container.querySelector<HTMLButtonElement>('#day-2026-11-03');
      expect(button).not.toBeNull();
      return button!;
    });
    expect(day).toHaveAttribute('data-state', 'notdone');

    await userEvent.click(day);
    expect(day).toHaveAttribute('aria-expanded', 'true');
    const panel = container.querySelector<HTMLElement>('#day-panel')!;
    expect(panel.querySelector('#day-panel-heading')).toHaveFocus();

    await userEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    const put = await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-03`);
    expect(put.body).toEqual({ completed: true });
    put.respond(200, habit);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04', [
      { date: '2026-11-03', state: 'done', completed: true, count: 1, skipped: false },
    ]);

    await waitFor(() => expect(day).toHaveAttribute('data-state', 'done'));
    expect(await screen.findByText(/marked done\.$/)).toBeInTheDocument();
  });

  it("shows the selected habit's note for the open day and edits it in the note sheet", async () => {
    const container = renderHistory();
    await answerHabits(f, [habit]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04');
    const day = await waitFor(() => container.querySelector<HTMLButtonElement>('#day-2026-11-03')!);

    await userEvent.click(day);
    (await f.next('GET', `/api/habit-notes?from=2026-09-04&to=2026-11-03&habitId=${uid(1)}`)).respond(200, [
      { habitId: uid(1), date: '2026-11-03', text: 'Felt easy, seeing progress.' },
      { habitId: uid(1), date: '2026-11-01', text: 'Short one, still counts.' },
    ]);

    const card = (await screen.findByRole('heading', { name: 'Note on Walk' })).closest('section')!;
    expect(await within(card).findByText('Felt easy, seeing progress.')).toBeInTheDocument();
    expect(within(card).queryByText('Short one, still counts.')).toBeNull();

    await userEvent.click(within(card).getByRole('button', { name: 'Edit note' }));
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(within(dialog).getByRole('textbox', { name: 'A note for this day, just for you' })).toHaveValue(
      'Felt easy, seeing progress.',
    );
  });

  it("pages months only between the habit's start month and the current month", async () => {
    renderHistory(`/history/${uid(1)}`);
    await answerHabits(f, [{ ...habit, startDate: '2026-10-15' }]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04');
    await answerMonth(f, 1, '2026-10-15', '2026-11-04');

    const previous = await screen.findByRole('button', { name: 'Previous month' });
    const next = screen.getByRole('button', { name: 'Next month' });
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(previous).not.toHaveAttribute('aria-disabled');

    await userEvent.click(next);
    expect(f.pending).toEqual([]);

    await userEvent.click(previous);
    await answerMonth(f, 1, '2026-10-15', '2026-10-31');
    expect(await screen.findByRole('button', { name: 'Previous month' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Next month' })).not.toHaveAttribute('aria-disabled');

    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    expect(f.pending).toEqual([]);
  });

  it('closes the open day when the month changes, so coming back does not reopen it', async () => {
    const container = renderHistory(`/history/${uid(1)}`);
    await answerHabits(f, [{ ...habit, startDate: '2026-10-15' }]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04');
    await userEvent.click(await screen.findByRole('button', { name: /3 November|November 3/ }));
    expect(container.querySelector('#day-panel')).not.toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await answerMonth(f, 1, '2026-10-15', '2026-10-31');
    await userEvent.click(await screen.findByRole('button', { name: 'Next month' }));
    await answerMonth(f, 1, '2026-11-01', '2026-11-04');

    await waitFor(() => expect(container.querySelector('#day-2026-11-03')).not.toBeNull());
    expect(container.querySelector('#day-2026-11-03')).toHaveAttribute('aria-expanded', 'false');
    expect(container.querySelector('#day-panel')).toBeNull();
  });
  it('names a partly done day "2 of 3 done" and steps its count with an absolute value', async () => {
    const container = renderHistory();
    await answerHabits(f, [{ ...habit, timesPerDay: 3 }]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04', [
      { date: '2026-11-03', state: 'partial', completed: null, count: 2, skipped: false },
    ]);

    const day = await screen.findByRole('button', { name: /(3 November|November 3).*, 2 of 3 done$/ });
    await userEvent.click(day);
    const panel = container.querySelector<HTMLElement>('#day-panel')!;
    expect(within(panel).getByText('2 of 3 done')).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole('button', { name: 'One more check-in' }));
    expect((await f.next('PUT', `/api/habits/${uid(1)}/days/2026-11-03`)).body).toEqual({ count: 3 });
  });

  describe('Not done', () => {
    const put = `/api/habits/${uid(1)}/days/2026-11-03`;
    const wrote = () => f.all.some((c) => c.method === 'PUT' && c.url === put);

    async function openPartlyDone(count: number) {
      const container = renderHistory();
      await answerHabits(f, [{ ...habit, timesPerDay: 3 }]);
      await answerMonth(f, 1, '2026-11-01', '2026-11-04', [
        { date: '2026-11-03', state: 'partial', completed: null, count, skipped: false },
      ]);
      await userEvent.click(await waitFor(() => container.querySelector<HTMLButtonElement>('#day-2026-11-03')!));
      return container.querySelector<HTMLElement>('#day-panel')!;
    }

    it('asks first on a day with check-ins, and keeping them writes nothing and returns to Not done', async () => {
      const panel = await openPartlyDone(2);
      const notDone = within(panel).getByRole('button', { name: 'Not done' });

      await userEvent.click(notDone);
      const ask = within(panel).getByRole('group', { name: 'Mark this day not done?' });
      expect(ask).toHaveAccessibleDescription(/2 check-ins/);
      expect(within(ask).getByRole('button', { name: 'Keep them' })).toHaveFocus();

      await userEvent.keyboard('{Escape}');
      expect(within(panel).queryByRole('group', { name: 'Mark this day not done?' })).toBeNull();
      expect(notDone).toHaveFocus();
      expect(document.querySelector('#day-panel')).not.toBeNull();
      expect(wrote()).toBe(false);
    });

    it('marks the day not done once confirmed', async () => {
      const panel = await openPartlyDone(1);

      await userEvent.click(within(panel).getByRole('button', { name: 'Not done' }));
      await userEvent.click(within(panel).getByRole('button', { name: 'Mark not done' }));

      expect((await f.next('PUT', put)).body).toEqual({ completed: false });
      expect(within(panel).getByRole('button', { name: 'Not done' })).toHaveFocus();
    });

    it('asks first on a done day too, since Not done clears its check-ins', async () => {
      const container = renderHistory();
      await answerHabits(f, [habit]);
      await answerMonth(f, 1, '2026-11-01', '2026-11-04', [
        { date: '2026-11-03', state: 'done', completed: true, count: 1, skipped: false },
      ]);
      await userEvent.click(await waitFor(() => container.querySelector<HTMLButtonElement>('#day-2026-11-03')!));
      const panel = container.querySelector<HTMLElement>('#day-panel')!;

      await userEvent.click(within(panel).getByRole('button', { name: 'Not done' }));

      expect(within(panel).getByRole('group', { name: 'Mark this day not done?' })).toHaveAccessibleDescription(/1 check-in/);
      expect(wrote()).toBe(false);
    });

    it('marks a day without check-ins not done right away', async () => {
      const container = renderHistory();
      await answerHabits(f, [habit]);
      await answerMonth(f, 1, '2026-11-01', '2026-11-04');
      await userEvent.click(await waitFor(() => container.querySelector<HTMLButtonElement>('#day-2026-11-03')!));
      const panel = container.querySelector<HTMLElement>('#day-panel')!;

      await userEvent.click(within(panel).getByRole('button', { name: 'Not done' }));

      expect(within(panel).queryByRole('group')).toBeNull();
      expect((await f.next('PUT', put)).body).toEqual({ completed: false });
    });
  });

  it("says a today marked not done is marked, presses only the button for the day's state and names the habit", async () => {
    const container = renderHistory();
    await answerHabits(f, [habit]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04', [
      { date: '2026-11-03', state: 'done', completed: true, count: 1, skipped: false },
      { date: '2026-11-04', state: 'pending', completed: false, count: 0, skipped: true },
    ]);
    const pressed = (panel: HTMLElement) =>
      within(panel)
        .getAllByRole('button', { pressed: true })
        .map((b) => b.textContent);

    await userEvent.click(await waitFor(() => container.querySelector<HTMLButtonElement>('#day-2026-11-04')!));
    let panel = container.querySelector<HTMLElement>('#day-panel')!;
    expect(within(panel).getByRole('heading', { level: 3 })).toHaveAccessibleName(/^Walk, .*4/);
    expect(within(panel).getByText(/^Today, .*marked/)).toBeInTheDocument();
    expect(within(panel).queryByText(/still open/)).toBeNull();
    expect(pressed(panel)).toEqual(['Not done']);

    await userEvent.click(container.querySelector<HTMLButtonElement>('#day-2026-11-03')!);
    panel = container.querySelector<HTMLElement>('#day-panel')!;
    expect(pressed(panel)).toEqual(['Done']);

    await userEvent.click(container.querySelector<HTMLButtonElement>('#day-2026-11-02')!);
    panel = container.querySelector<HTMLElement>('#day-panel')!;
    expect(pressed(panel)).toEqual(['Clear']);
  });

  it('shows the kept days of the last 7 and 30 days for a daily habit, low days included', async () => {
    renderHistory();
    await answerHabits(f, [habit]);
    await answerMonth(f, 1, '2026-11-01', '2026-11-04');
    (await f.next('GET', `/api/habits/${uid(1)}/days?from=2026-10-06&to=2026-11-04`)).respond(200, [
      { date: '2026-10-10', state: 'done', completed: true, count: 1, skipped: false },
      { date: '2026-11-03', state: 'done', completed: true, count: 1, skipped: false },
    ]);
    (await f.next('GET', '/api/low-days?from=2026-10-06&to=2026-11-04')).respond(200, ['2026-11-02']);

    expect((await screen.findByText('Last 7 days')).nextSibling).toHaveTextContent('Kept 2 of 7');
    expect(screen.getByText('Last 30 days').nextSibling).toHaveTextContent('Kept 3 of 30');
  });
});

describe('HistoryPage for a let-go habit', () => {
  let f: FetchMock;
  const coffee = { ...letGoHabit, startDate: '2026-10-01' };

  beforeEach(() => {
    f = mockFetch();
    auth.setMe({ ...me, showStreaks: false });
  });

  afterEach(() => {
    clearInterval(refetchTimer);
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  async function answerSlips(slips: { date: string; count: number; reasons: string[] }[] = []) {
    (await f.next('GET', `/api/habits/${uid(9)}/slips?from=2026-11-01&to=2026-11-04`)).respond(200, slips);
  }

  let refetchTimer: ReturnType<typeof setInterval> | undefined;
  function answerRefetches(slips: { date: string; count: number; reasons: string[] }[], madeIt: { date: string }[] = []) {
    clearInterval(refetchTimer);
    const timer = (refetchTimer = setInterval(() => {
      for (const call of f.pending.filter((c) => c.url.startsWith(`/api/habits/${uid(9)}/slips?`))) {
        f.pending.splice(f.pending.indexOf(call), 1);
        call.respond(200, slips);
      }
      for (const call of f.pending.filter((c) => c.url.startsWith(`/api/habits/${uid(9)}/made-it?`))) {
        f.pending.splice(f.pending.indexOf(call), 1);
        call.respond(200, madeIt);
      }
    }, 5));
    setTimeout(() => clearInterval(timer), 1500);
  }

  it('shows days free, longest stretch and free days this month even with streaks off, and no check-in requests', async () => {
    renderHistory(`/history/${uid(9)}`);
    await answerHabits(f, [coffee]);
    await answerSlips();

    expect((await screen.findByText('Days without')).nextSibling).toHaveTextContent(/^4 days$/);
    expect(screen.getByText('Longest stretch').nextSibling).toHaveTextContent('12 days');
    expect(screen.getByText('Days without this month').nextSibling).toHaveTextContent('1 day');
    expect(f.all.some((c) => c.url.includes('/days') || c.url.includes('/low-days'))).toBe(false);
  });

  it('keeps all three tiles on a fresh start with nothing counted yet', async () => {
    renderHistory(`/history/${uid(9)}`);
    await answerHabits(f, [{ ...coffee, stats: { ...coffee.stats, daysFree: 0, longestStretch: 0, freeDaysThisMonth: 0 } }]);
    await answerSlips();

    expect((await screen.findByText('Days without')).nextSibling).toHaveTextContent('Starting again, gently');
    expect(screen.getByText('Longest stretch').nextSibling).toHaveTextContent('0 days');
    expect(screen.getByText('Days without this month').nextSibling).toHaveTextContent('0 days');
  });

  it('marks days with a slip and lets a past day get a slip added and removed', async () => {
    const container = renderHistory(`/history/${uid(9)}`);
    await answerHabits(f, [coffee]);
    await answerSlips([{ date: '2026-11-02', count: 1, reasons: ['tired'] }]);

    const slipped = await waitFor(() => {
      const b = container.querySelector<HTMLButtonElement>('#day-2026-11-02');
      expect(b).not.toBeNull();
      return b!;
    });
    await waitFor(() => expect(slipped).toHaveAttribute('data-state', 'slipped'));
    expect(slipped).toHaveAccessibleName(/one slip noted/);
    const free = container.querySelector<HTMLButtonElement>('#day-2026-11-03')!;
    expect(free).toHaveAttribute('data-state', 'free');

    await userEvent.click(free);
    const panel = container.querySelector<HTMLElement>('#day-panel')!;
    expect(within(panel).queryByRole('button', { name: "Remove this day's slips" })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Note a slip on this day' }));
    const post = await f.next('POST', `/api/habits/${uid(9)}/slips`);
    expect(post.body).toEqual({ date: '2026-11-03' });
    post.respond(200, coffee);
    answerRefetches([
      { date: '2026-11-02', count: 1, reasons: ['tired'] },
      { date: '2026-11-03', count: 1, reasons: [] },
    ]);
    await waitFor(() => expect(container.querySelector('#day-2026-11-03')).toHaveAttribute('data-state', 'slipped'));

    await userEvent.click(await within(panel).findByRole('button', { name: "Remove this day's slips" }));
    (await f.next('DELETE', `/api/habits/${uid(9)}/slips/2026-11-03`)).respond(200, coffee);
    answerRefetches([{ date: '2026-11-02', count: 1, reasons: ['tired'] }]);
    await waitFor(() => expect(container.querySelector('#day-2026-11-03')).toHaveAttribute('data-state', 'free'));
  });
  describe('made it marks', () => {
    const madeItUrl = `/api/habits/${uid(9)}/made-it?from=2026-11-01&to=2026-11-04`;
    const slipsUrl = `/api/habits/${uid(9)}/slips?from=2026-11-01&to=2026-11-04`;

    async function open(markedDays: string[], slippedDays: string[] = []) {
      const container = renderHistory(`/history/${uid(9)}`);
      await answerHabits(f, [coffee]);
      (await f.next('GET', slipsUrl)).respond(
        200,
        slippedDays.map((date) => ({ date, count: 1, reasons: [] })),
      );
      (await f.next('GET', madeItUrl)).respond(
        200,
        markedDays.map((date) => ({ date })),
      );
      return container;
    }

    const dayButton = (container: HTMLElement, date: string) =>
      waitFor(() => {
        const b = container.querySelector<HTMLButtonElement>(`#day-${date}`);
        expect(b).not.toBeNull();
        return b!;
      });

    it('names a marked free day "made it" and leaves an unmarked free day plain', async () => {
      const container = await open(['2026-11-02']);

      const marked = await dayButton(container, '2026-11-02');
      await waitFor(() => expect(marked).toHaveAccessibleName(/a day without, made it$/));
      expect(marked).toHaveAttribute('data-state', 'free');
      expect(container.querySelector('#day-2026-11-03')).toHaveAccessibleName(/a day without$/);
    });

    it('lists "Made it" in the legend', async () => {
      await open([]);

      expect(within(await screen.findByRole('list', { name: 'Legend' })).getByText('Made it')).toBeInTheDocument();
    });

    it('marks a free day made it from the day panel and shows it marked', async () => {
      const container = await open([]);
      await userEvent.click(await dayButton(container, '2026-11-03'));
      const panel = container.querySelector<HTMLElement>('#day-panel')!;
      expect(within(panel).queryByRole('button', { name: 'Remove the made it mark' })).toBeNull();

      await userEvent.click(within(panel).getByRole('button', { name: 'Mark this day as made it' }));
      (await f.next('PUT', `/api/habits/${uid(9)}/made-it/2026-11-03`)).respond(200, coffee);
      answerRefetches([], [{ date: '2026-11-03' }]);

      await waitFor(() =>
        expect(container.querySelector('#day-2026-11-03')).toHaveAccessibleName(/a day without, made it$/),
      );
      expect(await within(panel).findByRole('button', { name: 'Remove the made it mark' })).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Mark this day as made it' })).toBeNull();
    });

    it('removes the made it mark from a marked day', async () => {
      const container = await open(['2026-11-03']);
      await userEvent.click(await dayButton(container, '2026-11-03'));
      const panel = container.querySelector<HTMLElement>('#day-panel')!;

      await userEvent.click(await within(panel).findByRole('button', { name: 'Remove the made it mark' }));
      (await f.next('DELETE', `/api/habits/${uid(9)}/made-it/2026-11-03`)).respond(200, coffee);
      answerRefetches([], []);

      await waitFor(() =>
        expect(container.querySelector('#day-2026-11-03')).toHaveAccessibleName(/a day without$/),
      );
      expect(await within(panel).findByRole('button', { name: 'Mark this day as made it' })).toBeInTheDocument();
    });

    it('offers no made it action on a slipped day, even one with a stale mark', async () => {
      const container = await open(['2026-11-02'], ['2026-11-02']);
      const slipped = await dayButton(container, '2026-11-02');
      await waitFor(() => expect(slipped).toHaveAttribute('data-state', 'slipped'));
      expect(slipped).not.toHaveAccessibleName(/made it/);

      await userEvent.click(slipped);
      const panel = container.querySelector<HTMLElement>('#day-panel')!;

      expect(within(panel).getByRole('button', { name: "Remove this day's slips" })).toBeInTheDocument();
      expect(within(panel).queryByRole('button', { name: 'Mark this day as made it' })).toBeNull();
      expect(within(panel).queryByRole('button', { name: 'Remove the made it mark' })).toBeNull();
    });
  });
});
