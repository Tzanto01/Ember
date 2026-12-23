import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localMode } from '@/lib/services';
import { type FetchMock, habit, mockFetch, uid } from '@/test/test-support';
import HabitNewPage from './habit-new';
import RoutineEditPage from './routine-edit';

vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account') },
    reminders: { requestPermission: vi.fn(async () => true) },
  };
});

function renderRoutineForm(entry: string | { pathname: string; state: unknown } = '/routines/new') {
  const router = createMemoryRouter(
    [
      { path: '/routines/new', Component: RoutineEditPage },
      { path: '/habits/new', Component: HabitNewPage },
      { path: '/routines', element: <h1>Routines</h1> },
      { path: '/today', element: <h1>Today</h1> },
    ],
    { initialEntries: [entry] },
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        })
      }
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

async function fillRoutineForm(user: ReturnType<typeof userEvent.setup>, f: FetchMock) {
  (await f.next('GET', '/api/routines')).respond(200, []);
  (await f.next('GET', '/api/habits')).respond(200, [habit]);
  await user.type(await screen.findByLabelText('Name', { exact: true }), 'Morning');
  await user.click(screen.getByRole('button', { name: 'Add Walk' }));
  await user.click(screen.getByRole('link', { name: 'Create a new habit' }));
  (await f.next('GET', '/api/habit-templates')).respond(200, []);
  (await f.next('GET', '/api/habits')).respond(200, [habit]);
}

describe('creating a habit from the routine form', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localMode.mode.set('account');
  });

  it('comes back to the form with what was typed and the new habit last in the routine', async () => {
    const user = userEvent.setup();
    const f = mockFetch();
    renderRoutineForm();
    await fillRoutineForm(user, f);

    await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');
    await user.click(screen.getByRole('button', { name: 'Create habit' }));
    const post = await f.next('POST', '/api/habits');
    const water = { ...habit, id: (post.body as { id: string }).id, name: 'Water' };
    post.respond(201, water);

    (await f.next('GET', '/api/routines')).respond(200, []);
    (await f.next('GET', '/api/habits')).respond(200, [habit, water]);
    expect(await screen.findByLabelText('Name', { exact: true })).toHaveValue('Morning');
    expect(
      await screen.findByText(/Water is created and added to this routine/),
    ).toBeInTheDocument();
    const members = screen.getByRole('list', { name: 'Habits in this routine' });
    expect(members.textContent).toMatch(/Walk.*Water/s);

    await user.click(screen.getByRole('button', { name: 'Create routine' }));
    const create = await f.next('POST', '/api/routines');
    expect(create.body).toMatchObject({ name: 'Morning', habitIds: [uid(1), water.id] });
  });

  it('comes back unchanged and without a new habit when the user cancels', async () => {
    const user = userEvent.setup();
    const f = mockFetch();
    const router = renderRoutineForm();
    await fillRoutineForm(user, f);

    await user.click(await screen.findByRole('link', { name: 'Cancel' }));

    (await f.next('GET', '/api/routines')).respond(200, []);
    (await f.next('GET', '/api/habits')).respond(200, [habit]);
    expect(await screen.findByLabelText('Name', { exact: true })).toHaveValue('Morning');
    expect(router.state.location.pathname).toBe('/routines/new');
    expect(screen.getByRole('list', { name: 'Habits in this routine' }).textContent).toContain(
      'Walk',
    );
    expect(screen.queryByText(/is created and added/)).toBeNull();
  });

  it('ignores a return state that no kept draft goes with, as when history brings the form back', async () => {
    const f = mockFetch();
    renderRoutineForm({ pathname: '/routines/new', state: { fromHabitForm: true, addedHabitId: uid(2) } });
    (await f.next('GET', '/api/routines')).respond(200, []);
    (await f.next('GET', '/api/habits')).respond(200, [habit, { ...habit, id: uid(2), name: 'Water' }]);

    expect(await screen.findByLabelText('Name', { exact: true })).toHaveValue('');
    expect(screen.getByText('None yet. Add the habits you do together below.')).toBeInTheDocument();
    expect(screen.queryByText(/is created and added/)).toBeNull();
  });
});
