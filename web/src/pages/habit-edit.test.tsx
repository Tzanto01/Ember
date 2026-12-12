import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Habit, ReminderDestination } from '@/lib/models';
import { auth, push } from '@/lib/services';
import { type FetchMock, habit, me, mockFetch, uid } from '@/test/test-support';
import { inGerman } from '@/test/test-utils';
import HabitEditPage from './habit-edit';

const stretch: Habit = {
  ...habit,
  id: uid(7),
  name: 'Stretch',
  reminderTime: '08:00',
  reminderTimes: ['08:00'],
  reminderChannels: ['mobile'],
};
const discord: ReminderDestination = {
  id: 'discord',
  kind: 'discord',
  label: 'Discord DMs',
  enabled: true,
  current: false,
};
const laptop: ReminderDestination = {
  id: 'browser-3',
  kind: 'browser',
  label: 'Firefox on Linux',
  enabled: true,
  current: true,
};
const phone: ReminderDestination = {
  id: 'phone-5',
  kind: 'phone',
  label: 'Pixel 8',
  enabled: true,
  current: false,
};

function renderPage() {
  const router = createMemoryRouter(
    [
      { path: '/habits/:id/edit', Component: HabitEditPage },
      { path: '/today', element: <h1>Today</h1> },
    ],
    { initialEntries: [`/habits/${uid(7)}/edit`] },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

async function load(fetch: FetchMock, data: Habit = stretch, today = me.localToday, who = me) {
  (await fetch.next('GET', '/api/me')).respond(200, { ...who, localToday: today });
  (await fetch.next('GET', `/api/habits/${uid(7)}`)).respond(200, data);
  await screen.findByRole('heading', { name: 'Details' });
}

describe('HabitEditPage', () => {
  beforeEach(() => {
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
    vi.restoreAllMocks();
    push.available.set(false);
    push.subscribed.set(false);
  });

  it('shows every saved reminder time, and saves an added one with the times sorted', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    const water: Habit = {
      ...stretch,
      timesPerDay: 3,
      reminderTime: '08:00',
      reminderTimes: ['08:00', '20:00'],
      reminderChannels: ['discord'],
    };
    await load(fetch, water);

    expect(screen.getByLabelText('Reminder time 1')).toHaveValue('08:00');
    expect(screen.getByLabelText('Reminder time 2')).toHaveValue('20:00');
    expect(screen.getByRole('button', { name: 'Remove 8:00 PM' })).toBeInTheDocument();
    expect(
      screen.getByText("Ember reminds you at 8:00 AM and 8:00 PM until you've checked in 3 times."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add another time' }));
    fireEvent.change(screen.getByLabelText('Reminder time 3'), { target: { value: '13:00' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(patch.body).toEqual({ reminderTimes: ['08:00', '13:00', '20:00'] });
    patch.respond(200, { ...water, reminderTimes: ['08:00', '13:00', '20:00'] });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(screen.getByLabelText('Reminder time 2')).toHaveValue('13:00');
  });

  it('asks this browser for notifications when a reminder time is set and this browser is not a destination yet', async () => {
    push.available.set(true);
    vi.spyOn(push, 'check').mockResolvedValue();
    const subscribe = vi
      .spyOn(push, 'subscribe')
      .mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, { ...stretch, reminderTime: null, reminderTimes: [] });
    (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, [discord]);

    fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: '07:00' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(patch.body).toEqual({ reminderTimes: ['07:00'] });
    patch.respond(200, { ...stretch, reminderTimes: ['07:00'] });
    expect(
      await screen.findByText(/Notifications are off for Ember in this browser/),
    ).toBeInTheDocument();
  });

  it('asks this browser for notifications when a pill box slot gets a time', async () => {
    push.available.set(true);
    vi.spyOn(push, 'check').mockResolvedValue();
    const subscribe = vi
      .spyOn(push, 'subscribe')
      .mockImplementation(async () => push.subscribed.set(true));
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, {
      ...stretch,
      name: 'Take vitamins',
      reminderTime: null,
      reminderTimes: [],
      picture: 'pills',
      pictureOfferAnswered: true,
    });
    (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, [discord]);

    fireEvent.change(screen.getByLabelText('Time for 1st slot'), { target: { value: '07:00' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(patch.body).toEqual({
      pillSlots: [{ name: '', note: '', time: '07:00' }],
      reminderTimes: ['07:00'],
    });
  });

  it('sends a changed timer length, clears an emptied one, and leaves it out when unchanged', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, { ...stretch, timerMinutes: 20 });
    const length = screen.getByLabelText(/^Timer length/);
    const save = async (shown: number | null) => {
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
      patch.respond(200, { ...stretch, timerMinutes: shown });
      expect(await screen.findByText('Saved.')).toBeInTheDocument();
      return patch.body;
    };
    expect(length).toHaveValue('20');

    await user.clear(length);
    await user.type(length, '45');
    expect(await save(45)).toEqual({ timerMinutes: 45 });

    await user.type(screen.getByLabelText('Name', { exact: true }), ' more');
    expect(await save(45)).toEqual({ name: 'Stretch more' });

    await user.clear(length);
    expect(await save(null)).toEqual({ clearTimer: true });
  });

  it('shows the start day, sends it only when changed, and words a refusal gently next to the field', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, { ...stretch, startDate: '2026-10-20' });
    const started = screen.getByLabelText('Started on');
    expect(started).toHaveValue('2026-10-20');
    expect(started).toHaveAttribute('max', me.localToday);
    expect(started).toHaveAttribute('min', '2020-01-01');

    await user.type(screen.getByLabelText('Name', { exact: true }), ' more');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const unchanged = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(unchanged.body).toEqual({ name: 'Stretch more' });
    unchanged.respond(200, { ...stretch, name: 'Stretch more', startDate: '2026-10-20' });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();

    fireEvent.change(started, { target: { value: '2026-10-25' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const later = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(later.body).toEqual({ startDate: '2026-10-25' });
    later.respond(400, {
      type: 'validation',
      errors: { startDate: ["Can't be after the first entry on 2026-10-22."] },
    });
    expect(
      await screen.findByText(
        "There's already an entry on October 22, 2026. Pick that day or an earlier one.",
      ),
    ).toBeInTheDocument();
    expect(started).toHaveAccessibleDescription(/already an entry on October 22, 2026/);
  });

  it('shows a let-go habit’s start as Letting go since and sends a changed day', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, { ...stretch, kind: 'letGo', startDate: '2026-10-20' } as unknown as Habit);

    expect(screen.queryByLabelText('Started on')).toBeNull();
    const since = screen.getByLabelText('Letting go since');
    expect(since).toHaveValue('2026-10-20');
    fireEvent.change(since, { target: { value: '2026-08-01' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect((await fetch.next('PATCH', `/api/habits/${uid(7)}`)).body).toMatchObject({
      startDate: '2026-08-01',
    });
  });

  it("shows the habit's note offer and sends it only when switched", async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, { ...stretch, offerNote: false });
    const offer = screen.getByRole('switch', { name: 'Ask for a note after check-in' });
    expect(offer).not.toBeChecked();

    await user.click(offer);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(patch.body).toEqual({ offerNote: true });
    patch.respond(200, { ...stretch, offerNote: true });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(offer).toBeChecked();

    await user.type(screen.getByLabelText('Name', { exact: true }), ' more');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect((await fetch.next('PATCH', `/api/habits/${uid(7)}`)).body).toEqual({
      name: 'Stretch more',
    });
  });

  it('shows the note offer on for a habit saved before it had one', async () => {
    const fetch = mockFetch();
    renderPage();
    const { offerNote: _, ...older } = stretch;
    await load(fetch, older);

    expect(screen.getByRole('switch', { name: 'Ask for a note after check-in' })).toBeChecked();
  });

  describe('picture on Today', () => {
    const bottle: Habit = {
      ...stretch,
      timesPerDay: 8,
      picture: 'bottle',
      portionAmount: 250,
      portionUnit: 'ml',
      pictureOfferAnswered: true,
    };

    afterEach(() => {
      auth.me.set(null);
    });

    async function open(data: Habit, who = me) {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, data, me.localToday, who);
      const save = async (saved: Habit) => {
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
        patch.respond(200, saved);
        expect(await screen.findByText('Saved.')).toBeInTheDocument();
        return patch.body;
      };
      return { user, fetch, save };
    }

    it('leaves an untouched portion out even where fl oz rounds, and sends a changed one in ml', async () => {
      const { user, save } = await open(bottle, { ...me, units: 'imperial' });
      const portion = screen.getByLabelText('Each tap counts as');
      expect(portion).toHaveValue('8.5');
      expect(screen.getByLabelText('Daily goal')).toHaveValue('68');

      await user.type(screen.getByLabelText('Name', { exact: true }), ' more');
      expect(await save({ ...bottle, name: 'Stretch more' })).toEqual({ name: 'Stretch more' });

      await user.clear(portion);
      await user.type(portion, '10');
      expect(screen.getByLabelText('Times a day')).toHaveValue('7');
      expect(await save({ ...bottle, timesPerDay: 7, portionAmount: 296 })).toEqual({
        timesPerDay: 7,
        portionAmount: 296,
        portionUnit: 'ml',
      });
    });

    it('shows the habit’s own picture switched on, and clears it when switched off', async () => {
      const { user, save } = await open(bottle);
      const toggle = screen.getByRole('switch', { name: 'Show as a bottle you fill up' });
      expect(toggle).toBeChecked();

      await user.click(toggle);
      expect(toggle).not.toBeChecked();
      expect(toggle).toHaveFocus();
      expect(screen.queryByLabelText('Each tap counts as')).toBeNull();
      expect(
        await save({ ...bottle, picture: null, portionAmount: null, portionUnit: null }),
      ).toEqual({ clearPicture: true });
    });

    it('keeps kindling switchable off although no name matches it', async () => {
      const kindling: Habit = { ...stretch, picture: 'kindling', pictureOfferAnswered: true };
      const { user, save } = await open(kindling);
      expect(screen.getAllByRole('switch', { name: /^Show as / })).toHaveLength(1);
      const toggle = screen.getByRole('switch', { name: 'Show as kindling' });
      expect(toggle).toBeChecked();

      await user.click(toggle);
      expect(toggle).not.toBeChecked();
      expect(toggle).toHaveFocus();
      expect(await save({ ...kindling, picture: null })).toEqual({ clearPicture: true });
    });

    describe('pill box slots', () => {
      const pills: Habit = {
        ...stretch,
        name: 'Take vitamins',
        timesPerDay: 2,
        reminderTime: '08:00',
        reminderTimes: ['08:00'],
        picture: 'pills',
        pictureOfferAnswered: true,
        pillSlots: [
          { name: 'Morning', note: 'Vitamin D', time: '08:00' },
          { name: '', note: '', time: null },
        ],
      };
      const setTime = (slot: string, value: string) =>
        fireEvent.change(screen.getByLabelText(`Time for ${slot} slot`), { target: { value } });

      it('opens with each slot’s time, name and note, and sends the slots with their times once changed', async () => {
        const { user, save } = await open(pills);
        expect(screen.getByRole('group', { name: 'Slots (optional)' })).toBeInTheDocument();
        expect(screen.queryByLabelText(/^Reminder time/)).toBeNull();
        expect(screen.getByLabelText('Time for 1st slot')).toHaveValue('08:00');
        expect(screen.getByLabelText('Name for 1st slot')).toHaveValue('Morning');
        expect(screen.getByLabelText('Note for 1st slot')).toHaveValue('Vitamin D');
        expect(screen.getByLabelText('Time for 2nd slot')).toHaveValue('');

        await user.type(screen.getByLabelText('Name', { exact: true }), ' daily');
        expect(await save({ ...pills, name: 'Take vitamins daily' })).toEqual({
          name: 'Take vitamins daily',
        });

        await user.type(screen.getByLabelText('Name for 2nd slot'), 'Evening');
        const named: Habit = {
          ...pills,
          pillSlots: [pills.pillSlots![0]!, { name: 'Evening', note: '', time: null }],
        };
        expect(await save(named)).toEqual({
          pillSlots: [
            { name: 'Morning', note: 'Vitamin D', time: '08:00' },
            { name: 'Evening', note: '', time: null },
          ],
          reminderTimes: ['08:00'],
        });

        setTime('2nd', '20:00');
        expect(
          await save({
            ...named,
            reminderTimes: ['08:00', '20:00'],
            pillSlots: [pills.pillSlots![0]!, { name: 'Evening', note: '', time: '20:00' }],
          }),
        ).toEqual({
          pillSlots: [
            { name: 'Morning', note: 'Vitamin D', time: '08:00' },
            { name: 'Evening', note: '', time: '20:00' },
          ],
          reminderTimes: ['08:00', '20:00'],
        });
      });

      it('sends the rows with no time and no reminder times when every time is cleared', async () => {
        const { save } = await open(pills);
        setTime('1st', '');
        expect(
          await save({
            ...pills,
            reminderTime: null,
            reminderTimes: [],
            pillSlots: [{ name: 'Morning', note: 'Vitamin D', time: null }],
          }),
        ).toEqual({
          pillSlots: [
            { name: 'Morning', note: 'Vitamin D', time: null },
            { name: '', note: '', time: null },
          ],
          reminderTimes: [],
        });
      });

      it('shows the server’s slot message in the slots', async () => {
        const { user, fetch } = await open(pills);
        setTime('2nd', '20:00');
        await user.click(screen.getByRole('button', { name: 'Save changes' }));
        (await fetch.next('PATCH', `/api/habits/${uid(7)}`)).respond(400, {
          type: 'https://ember/problems/validation',
          status: 400,
          errors: { pillSlots: ['Each time must be later than the slot times above it.'] },
        });

        expect(
          await within(screen.getByRole('group', { name: 'Slots (optional)' })).findByText(
            'Each time must be later than the slot times above it.',
          ),
        ).toBeInTheDocument();
      });

      it('moves the slot times to the reminder times when the pill box is switched off', async () => {
        const { user, save } = await open(pills);
        await user.click(screen.getByRole('switch', { name: 'Show as a pill box' }));
        expect(screen.getByLabelText('Reminder time 1')).toHaveValue('08:00');
        expect(await save({ ...pills, picture: null, pillSlots: [] })).toEqual({
          clearPicture: true,
        });
      });
    });

    it('offers no picture for a plain habit whose name matches none', async () => {
      await open(stretch);
      expect(screen.queryByRole('switch', { name: /^Show as / })).toBeNull();
    });

    it('keeps times a day when the bottle is chosen, and restores it when a typed goal is switched off', async () => {
      const { user, fetch } = await open({ ...stretch, name: 'Water' });
      const times = screen.getByLabelText('Times a day');
      const toggle = screen.getByRole('switch', { name: 'Show as a bottle you fill up' });

      await user.click(toggle);
      expect(times).toHaveValue('1');
      expect(screen.getByLabelText('Daily goal')).toHaveValue('0.25');
      const goal = screen.getByLabelText('Daily goal');
      await user.clear(goal);
      await user.type(goal, '2');
      expect(times).toHaveValue('8');

      await user.click(toggle);
      expect(times).toHaveValue('1');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(await screen.findByText('Nothing has changed yet.')).toBeInTheDocument();
      expect(fetch.all.some((call) => call.method === 'PATCH')).toBe(false);
    });

    it('does not raise times a day from a rounded goal when another field changes', async () => {
      const glasses: Habit = { ...bottle, timesPerDay: 3, portionAmount: 335 };
      const { user, save } = await open(glasses);
      expect(screen.getByLabelText('Daily goal')).toHaveValue('1.01');

      await user.click(screen.getByRole('radio', { name: 'On set days' }));
      await user.click(screen.getByRole('checkbox', { name: 'Monday' }));
      expect(screen.getByLabelText('Times a day')).toHaveValue('3');
      expect(await save({ ...glasses, frequency: 'weekdays', days: ['mon'] })).toEqual({
        frequency: 'weekdays',
        days: ['mon'],
      });
    });
  });

  describe('remind me on', () => {
    it('ticks every destination the habit does not skip, marks this browser, and saves the skipped set', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, { ...stretch, reminderExclusions: ['phone-5'] });
      (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, [
        discord,
        laptop,
        phone,
      ]);

      const group = within(await screen.findByRole('group', { name: 'Remind me on' }));
      expect(group.getByRole('checkbox', { name: 'Discord DMs' })).toBeChecked();
      expect(group.getByRole('checkbox', { name: 'Firefox on Linux, This browser' })).toBeChecked();
      expect(group.getByRole('checkbox', { name: 'Pixel 8' })).not.toBeChecked();

      await user.click(group.getByRole('checkbox', { name: 'Discord DMs' }));
      const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
      expect(patch.body).toEqual({ reminderExclusions: ['phone-5', 'discord'] });
      patch.respond(200, { ...stretch, reminderExclusions: ['phone-5', 'discord'] });

      expect(await screen.findByText('Saved.')).toBeInTheDocument();
      expect(group.getByRole('checkbox', { name: 'Discord DMs' })).not.toBeChecked();

      await user.click(group.getByRole('checkbox', { name: 'Pixel 8' }));
      expect((await fetch.next('PATCH', `/api/habits/${uid(7)}`)).body).toEqual({
        reminderExclusions: ['discord'],
      });
    });

    it('locks the other places while a change saves, and says what was kept when it fails', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch);
      (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, [discord, laptop]);

      const group = await screen.findByRole('group', { name: 'Remind me on' });
      await user.click(within(group).getByRole('checkbox', { name: 'Discord DMs' }));
      const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);

      expect(group).toHaveAttribute('aria-busy', 'true');
      expect(
        within(group).getByRole('checkbox', { name: 'Firefox on Linux, This browser' }),
      ).toBeDisabled();

      patch.respond(500, { type: 'internal' });

      expect(await screen.findByRole('alert')).toHaveTextContent(
        "That didn't save, so Discord DMs is still on. Try again in a moment.",
      );
      expect(within(group).getByRole('checkbox', { name: 'Discord DMs' })).toBeChecked();
      expect(
        within(group).getByRole('checkbox', { name: 'Firefox on Linux, This browser' }),
      ).toBeEnabled();
      expect(group).not.toHaveAttribute('aria-busy');
    });

    it('shows a destination switched off in Settings as disabled, with a link to Settings', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch);
      (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, [
        { ...discord, enabled: false },
        laptop,
      ]);

      const off = await screen.findByRole('checkbox', { name: 'Discord DMs' });
      expect(off).toBeDisabled();
      expect(off).not.toBeChecked();
      expect(off).toHaveAccessibleDescription('Turned off in Settings.');
      expect(
        within(screen.getByRole('region', { name: 'Remind me on' })).getByRole('link', {
          name: 'Settings',
        }),
      ).toHaveAttribute('href', '/settings#push');

      await user.click(off);
      expect(fetch.pending.filter((call) => call.method === 'PATCH')).toHaveLength(0);
    });

    it('without any destination, says nothing can remind you yet and links to Settings', async () => {
      const fetch = mockFetch();
      renderPage();
      await load(fetch);
      (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, []);

      expect(await screen.findByText(/Nothing can remind you yet/)).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(
        within(screen.getByRole('region', { name: 'Remind me on' })).getByRole('link', {
          name: 'Settings',
        }),
      ).toHaveAttribute('href', '/settings#push');
    });
  });

  it('sends nothing when unchanged, then patches only the changed field', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch);

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Nothing has changed yet.')).toBeInTheDocument();
    expect(fetch.all.some((call) => call.method === 'PATCH')).toBe(false);

    const name = screen.getByLabelText('Name', { exact: true });
    await user.clear(name);
    await user.type(name, 'Stretch longer');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const patch = await fetch.next('PATCH', `/api/habits/${uid(7)}`);
    expect(patch.body).toEqual({ name: 'Stretch longer' });
    patch.respond(200, { ...stretch, name: 'Stretch longer' });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
  });

  describe('weekly and monthly schedules', () => {
    const weekly: Habit = {
      ...stretch,
      frequency: 'weekly',
      weeklyTarget: 3,
      periodWeeks: 1,
      stats: { ...stretch.stats, streak: null, week: { done: 0, target: 3 } },
    };

    async function save(user: ReturnType<typeof userEvent.setup>, fetch: FetchMock) {
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      return (await fetch.next('PATCH', `/api/habits/${uid(7)}`)).body;
    }

    it('sends one check-in a day when 3 times a day becomes once a month', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, { ...stretch, timesPerDay: 3 });

      await user.click(screen.getByRole('radio', { name: 'Once a month' }));

      expect(await save(user, fetch)).toEqual({ frequency: 'monthly', timesPerDay: 1 });
    });

    it('sends only the weeks, without a weekly target, when every week becomes every 3 weeks', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, weekly);
      expect(screen.getByRole('radio', { name: 'A few times a week' })).toBeChecked();

      await user.click(screen.getByRole('radio', { name: 'Every few weeks' }));
      await user.selectOptions(screen.getByLabelText('Once every'), '3');

      expect(await save(user, fetch)).toEqual({ periodWeeks: 3 });
    });

    it('opens an every-few-weeks habit on its choice and sends the weekly target when it goes back to every week', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, { ...weekly, weeklyTarget: null, periodWeeks: 2 });
      expect(screen.getByRole('radio', { name: 'Every few weeks' })).toBeChecked();
      expect(screen.getByLabelText('Once every')).toHaveValue('2');

      await user.click(screen.getByRole('radio', { name: 'A few times a week' }));

      expect(await save(user, fetch)).toEqual({ periodWeeks: 1, weeklyTarget: 3 });
    });

    it('starts a weekly habit without a reminder day on "Every day until done" and sends a picked day', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, weekly);
      const day = screen.getByLabelText('Reminder day');
      expect(day).toHaveValue('');

      await user.selectOptions(day, 'Thursday');
      expect(await save(user, fetch)).toEqual({ reminderDay: 4 });
    });

    it('clears a saved reminder day with "Every day until done"', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, { ...weekly, reminderDay: 4 });

      await user.selectOptions(screen.getByLabelText('Reminder day'), 'Every day until done');

      expect(await save(user, fetch)).toEqual({ clearReminderDay: true });
    });

    it('drops the weekday when a weekly habit becomes monthly, so the day of the month starts at the 1st', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch, { ...weekly, reminderDay: 4 });

      await user.click(screen.getByRole('radio', { name: 'Once a month' }));
      expect(screen.queryByLabelText('Reminder day')).toBeNull();
      expect(screen.getByLabelText('Reminder day of the month')).toHaveValue('1');

      expect(await save(user, fetch)).toEqual({ frequency: 'monthly' });
    });

    it('sends no reminder day when a daily habit goes to once a month on day 31 and back to every day', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await load(fetch);

      await user.click(screen.getByRole('radio', { name: 'Once a month' }));
      await user.selectOptions(screen.getByLabelText('Reminder day of the month'), '31');
      await user.click(screen.getByRole('radio', { name: 'Every day' }));
      const name = screen.getByLabelText('Name', { exact: true });
      await user.clear(name);
      await user.type(name, 'Stretch longer');

      expect(await save(user, fetch)).toEqual({ name: 'Stretch longer' });
    });
  });

  it('cancels the delete confirm with Escape, but ignores Escape while the delete is in flight', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    const router = renderPage();
    await load(fetch);

    await user.click(screen.getByRole('button', { name: 'Delete habit' }));
    expect(
      screen.getByRole('group', { name: /Delete Stretch and all its check-ins/ }),
    ).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: /Delete Stretch/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete habit' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Delete habit' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete it' }));
    const remove = await fetch.next('DELETE', `/api/habits/${uid(7)}`);
    await user.keyboard('{Escape}');
    expect(screen.getByRole('group', { name: /Delete Stretch/ })).toBeInTheDocument();

    remove.respond(204);
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/today');
  });

  it('reloads me on entry, so a pause cannot end before the fresh local today', async () => {
    auth.setMe({ ...me, localToday: '2026-10-31' });
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    await load(fetch, stretch, '2026-11-01');

    fireEvent.change(screen.getByLabelText('Pause until'), { target: { value: '2026-10-31' } });
    await user.click(screen.getByRole('button', { name: 'Pause habit' }));

    expect(screen.getByText('Pick today or a later day.')).toBeInTheDocument();
    expect(fetch.all.some((call) => call.url === `/api/habits/${uid(7)}/pause`)).toBe(false);
  });
  it("shows the saved schedule and the routine reminder that replaces the habit's own", async () => {
    const fetch = mockFetch();
    renderPage();
    const scheduled: Habit = {
      ...stretch,
      frequency: 'weekdays',
      days: ['mon', 'wed'],
      timesPerDay: 2,
      routineId: uid(5),
    };
    (await fetch.next('GET', '/api/me')).respond(200, me);
    (await fetch.next('GET', `/api/habits/${uid(7)}`)).respond(200, scheduled);
    (await fetch.next('GET', '/api/routines')).respond(200, [
      {
        id: uid(5),
        name: 'Morning',
        reminderTime: '07:30',
        reminderChannels: ['mobile'],
        habitIds: [uid(7)],
      },
    ]);

    expect(
      await screen.findByText(/Your Morning routine reminds you at 7:30 AM instead/),
    ).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'On set days' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Wednesday' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Tuesday' })).not.toBeChecked();
    expect(screen.getByLabelText('Times a day')).toHaveValue('2');

    await userEvent.selectOptions(screen.getByLabelText('Times a day'), '1');
    expect(
      screen.getByText('Past days with more check-ins are trimmed to the new number.'),
    ).toBeInTheDocument();
  });

  it("shows the routine reminder that replaces a pill box's slot times under its slots", async () => {
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/me')).respond(200, me);
    (await fetch.next('GET', `/api/habits/${uid(7)}`)).respond(200, {
      ...stretch,
      name: 'Take vitamins',
      picture: 'pills',
      pictureOfferAnswered: true,
      pillSlots: [{ name: '', note: '', time: '08:00' }],
      routineId: uid(5),
    });
    (await fetch.next('GET', '/api/routines')).respond(200, [
      {
        id: uid(5),
        name: 'Morning',
        reminderTime: '07:30',
        reminderChannels: ['mobile'],
        habitIds: [uid(7)],
      },
    ]);

    expect(
      await screen.findByText(/Your Morning routine reminds you at 7:30 AM instead/),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Time for 1st slot')).toHaveValue('08:00');
  });

  it('writes the routine reminder in the German clock when the app is German', async () => {
    await inGerman();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/me')).respond(200, me);
    (await fetch.next('GET', `/api/habits/${uid(7)}`)).respond(200, {
      ...stretch,
      routineId: uid(5),
    });
    (await fetch.next('GET', '/api/routines')).respond(200, [
      {
        id: uid(5),
        name: 'Morning',
        reminderTime: '07:30',
        reminderChannels: ['mobile'],
        habitIds: [uid(7)],
      },
    ]);

    expect(await screen.findByText(/erinnert dich stattdessen um 7:30,/)).toBeInTheDocument();
  });
});
