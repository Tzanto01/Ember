import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Habit, ReminderDestination, Routine } from '@/lib/models';
import { localMode } from '@/lib/services';
import { type FetchMock, habit, letGoHabit, mockFetch, uid, newId } from '@/test/test-support';
import RoutineEditPage from './routine-edit';

vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return { ...(await original<typeof import('@/lib/services')>()), localMode: { mode: new Store('account') } };
});

const water: Habit = { ...habit, id: uid(3), name: 'Water' };

function renderNew() {
  const router = createMemoryRouter(
    [
      { path: '/routines/new', Component: RoutineEditPage },
      { path: '/routines', element: <h1>Routines</h1> },
    ],
    { initialEntries: ['/routines/new'] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

async function load(f: FetchMock) {
  (await f.next('GET', '/api/routines')).respond(200, []);
  (await f.next('GET', '/api/habits')).respond(200, [habit, water]);
  await screen.findByRole('heading', { name: 'Details' });
}

describe('RoutineEditPage (new)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localMode.mode.set('account');
  });

  it('offers no reminder time without an account on the web', async () => {
    localMode.mode.set('local');
    const f = mockFetch();
    renderNew();
    await load(f);

    expect(screen.queryByLabelText(/Reminder time/)).toBeNull();
  });

  it('offers only build habits to put in a routine', async () => {
    const f = mockFetch();
    renderNew();
    (await f.next('GET', '/api/routines')).respond(200, []);
    (await f.next('GET', '/api/habits')).respond(200, [habit, letGoHabit]);
    await screen.findByRole('heading', { name: 'Details' });

    expect(await screen.findByRole('button', { name: 'Add Walk' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Coffee' })).toBeNull();
  });

  it('creates a routine with its habits in the chosen order, then lands on /routines', async () => {
    const user = userEvent.setup();
    const f = mockFetch();
    const router = renderNew();
    await load(f);

    await user.type(screen.getByLabelText('Name', { exact: true }), '  Morning ');
    await user.click(screen.getByRole('button', { name: 'Add Walk' }));
    await user.click(screen.getByRole('button', { name: 'Add Water' }));
    const up = screen.getByRole('button', { name: 'Move Water up' });
    await user.click(up);
    expect(up).toHaveFocus();
    expect(await screen.findByText('Water moved to 1 of 2.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: '07:30' } });
    await user.click(screen.getByRole('button', { name: 'Create routine' }));

    const create = await f.next('POST', '/api/routines');
    expect(create.body).toEqual({ id: newId, name: 'Morning', habitIds: [uid(3), uid(1)], reminderTime: '07:30' });
    create.respond(201, { id: uid(1), name: 'Morning', reminderTime: '07:30', reminderChannels: [], habitIds: [uid(3), uid(1)] });
    expect(await screen.findByRole('heading', { name: 'Routines' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/routines');
  });

  it('edits the routine an earlier try stored when the form was changed before trying again, so the last try wins', async () => {
    const user = userEvent.setup();
    const f = mockFetch();
    const router = renderNew();
    await load(f);
    const name = screen.getByLabelText('Name', { exact: true });
    await user.type(name, 'Morning');

    await user.click(screen.getByRole('button', { name: 'Create routine' }));
    const first = await f.next('POST', '/api/routines');
    const id = (first.body as { id: string }).id;
    first.fail();
    await user.click(await screen.findByRole('button', { name: 'Add Walk' }));
    await user.clear(name);
    await user.type(name, 'Early');
    await user.click(screen.getByRole('button', { name: 'Create routine' }));
    const stored: Routine = { id, name: 'Morning', reminderTime: null, reminderChannels: [], habitIds: [] } as unknown as Routine;
    (await f.next('POST', '/api/routines')).respond(201, stored);

    const edit = await f.next('PATCH', `/api/routines/${id}`);
    expect(edit.body).toEqual({ name: 'Early', habitIds: [uid(1)] });
    edit.respond(200, { ...stored, name: 'Early', habitIds: [uid(1)] });
    expect(await screen.findByRole('heading', { name: 'Routines' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/routines');
  });

  it('says gently when the routine limit is reached', async () => {
    const user = userEvent.setup();
    const f = mockFetch();
    renderNew();
    await load(f);

    await user.type(screen.getByLabelText('Name', { exact: true }), 'Evening');
    await user.click(screen.getByRole('button', { name: 'Create routine' }));
    (await f.next('POST', '/api/routines')).respond(409, { type: 'conflict', detail: 'Limit reached.' });

    expect(
      await screen.findByText('You have 10 routines, the most Ember keeps. Remove one you no longer need to make room.'),
    ).toBeInTheDocument();
  });
});

describe('RoutineEditPage (edit)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves the destinations a routine skips when one is unticked', async () => {
    const morning: Routine = {
      id: uid(4),
      name: 'Morning',
      reminderTime: '07:30',
      reminderChannels: ['discord'],
      habitIds: [habit.id, water.id],
      reminderExclusions: [],
      serverReminders: false,
    };
    const discord: ReminderDestination = { id: 'discord', kind: 'discord', label: 'Discord DMs', enabled: true, current: false };
    const f = mockFetch();
    const router = createMemoryRouter([{ path: '/routines/:id/edit', Component: RoutineEditPage }], {
      initialEntries: [`/routines/${uid(4)}/edit`],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    (await f.next('GET', '/api/routines')).respond(200, [morning]);
    (await f.next('GET', '/api/habits')).respond(200, [habit, water]);
    (await f.next('GET', '/api/me/reminder-destinations')).respond(200, [discord]);

    await userEvent.setup().click(await screen.findByRole('checkbox', { name: 'Discord DMs' }));

    const patch = await f.next('PATCH', `/api/routines/${uid(4)}`);
    expect(patch.body).toEqual({ reminderExclusions: ['discord'] });
    patch.respond(200, { ...morning, reminderExclusions: ['discord'] });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Discord DMs' })).not.toBeChecked();
    expect(screen.getByText(/No reminders will go out for this routine/)).toBeInTheDocument();
  });
});
