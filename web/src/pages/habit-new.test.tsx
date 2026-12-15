import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import type { HabitTemplate } from '@/lib/models';
import { auth, localMode, push, reminders } from '@/lib/services';
import { type FetchMock, habit, me, mockFetch, newId, uid } from '@/test/test-support';
import HabitNewPage from './habit-new';

vi.mock('@/lib/env', async (original) => ({
  env: { ...(await original<typeof import('@/lib/env')>()).env },
}));
vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account') },
    reminders: { requestPermission: vi.fn(async () => true) },
  };
});

const template: HabitTemplate = {
  key: 'walk',
  name: 'Walk',
  description: 'A short walk outside.',
  suggestedReminderTime: '08:00',
  frequency: 'daily',
  weeklyTarget: null,
};

function renderPage() {
  const router = createMemoryRouter(
    [
      { path: '/habits/new', Component: HabitNewPage },
      { path: '/today', element: <h1>Today</h1> },
    ],
    { initialEntries: ['/habits/new'] },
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

describe('HabitNewPage', () => {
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
    localMode.mode.set('account');
    env.native = false;
    auth.me.set(null);
    push.available.set(false);
    push.subscribed.set(false);
  });

  describe('reminder times', () => {
    async function threeTimes(user: ReturnType<typeof userEvent.setup>, fetch: FetchMock) {
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');
      await user.selectOptions(screen.getByLabelText('Times a day'), '3');
      fireEvent.change(screen.getByLabelText('Reminder time 1'), { target: { value: '20:00' } });
      await user.click(screen.getByRole('button', { name: 'Add another time' }));
      fireEvent.change(screen.getByLabelText('Reminder time 2'), { target: { value: '08:00' } });
      await user.click(screen.getByRole('button', { name: 'Add another time' }));
      fireEvent.change(screen.getByLabelText('Reminder time 3'), { target: { value: '13:00' } });
    }

    it('offers a time per check-in, focuses each new one and spells out the schedule', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');
      expect(screen.queryByRole('button', { name: 'Add another time' })).toBeNull();
      await user.selectOptions(screen.getByLabelText('Times a day'), '3');
      const group = screen.getByRole('group', { name: 'Reminder times (optional)' });
      fireEvent.change(screen.getByLabelText('Reminder time 1'), { target: { value: '20:00' } });
      expect(group).toHaveAccessibleDescription(/Ember reminds you once, at 8:00 PM/);
      await user.click(screen.getByRole('button', { name: 'Add another time' }));
      expect(screen.getByLabelText('Reminder time 2')).toHaveFocus();
      fireEvent.change(screen.getByLabelText('Reminder time 2'), { target: { value: '08:00' } });
      await user.click(screen.getByRole('button', { name: 'Add another time' }));
      fireEvent.change(screen.getByLabelText('Reminder time 3'), { target: { value: '13:00' } });

      expect(screen.queryByRole('button', { name: 'Add another time' })).toBeNull();
      expect(group).toHaveAccessibleDescription(
        /Ember reminds you at 8:00 AM, 1:00 PM and 8:00 PM until you've checked in 3 times\./,
      );
    });

    it('removes a time, drops the latest when check-ins go down, and sends the times sorted', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      await threeTimes(user, fetch);

      await user.click(screen.getByRole('button', { name: 'Remove 1:00 PM' }));
      expect(screen.getByLabelText('Reminder time 2')).toHaveFocus();
      expect(screen.queryByLabelText('Reminder time 3')).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Add another time' }));
      fireEvent.change(screen.getByLabelText('Reminder time 3'), { target: { value: '13:00' } });

      await user.selectOptions(screen.getByLabelText('Times a day'), '2');
      expect(
        screen.getAllByText('8:00 PM was taken off, since you now check in 2 times a day.'),
      ).toHaveLength(2);
      expect(screen.getByLabelText('Reminder time 1')).toHaveValue('08:00');
      expect(screen.getByLabelText('Reminder time 2')).toHaveValue('13:00');
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toEqual({

        id: newId,
        name: 'Water',
        frequency: 'daily',
        timesPerDay: 2,
        reminderTimes: ['08:00', '13:00'],
      });
    });
  });

  describe('picture on Today', () => {
    /** Types the name; with `keepPlain` answers the picture offer with "Keep it plain", which brings up the switch. */
    async function start(name: string, { keepPlain = true } = {}) {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), name);
      if (keepPlain) await user.click(screen.getByRole('button', { name: 'Keep it plain' }));
      return { user, fetch };
    }
    const create = (user: ReturnType<typeof userEvent.setup>) =>
      user.click(screen.getByRole('button', { name: 'Create habit' }));

    const pictureSwitch = /^Show as /;
    const bottleSwitch = { name: 'Show as a bottle you fill up' };

    it('shows nothing about pictures for a name that matches none', async () => {
      const { user, fetch } = await start('Journal', { keepPlain: false });
      expect(screen.queryByRole('switch', { name: pictureSwitch })).toBeNull();
      expect(screen.queryByText('Tap it on Today to check in once.')).toBeNull();
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).not.toHaveProperty('picture');
    });

    it('asks with the offer alone, without the switch, until the offer is answered', async () => {
      await start('Take vitamins', { keepPlain: false });
      expect(screen.getByRole('button', { name: 'Try the pill box' })).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: pictureSwitch })).toBeNull();
    });

    it('shows one switch, off, for the matched picture, and drops it for a habit to let go of', async () => {
      const { user, fetch } = await start('Take vitamins');
      expect(screen.getAllByRole('switch', { name: pictureSwitch })).toHaveLength(1);
      const pills = screen.getByRole('switch', { name: 'Show as a pill box' });
      expect(pills).not.toBeChecked();
      expect(pills).toHaveAccessibleDescription('Tap it on Today to check in once.');

      await user.selectOptions(screen.getByLabelText('Times a day'), '2');
      expect(pills).toHaveAccessibleDescription(
        'One slot for each of the 2 check-ins a day. Tap the next slot on Today to check it in; the last one you took can be taken back.',
      );
      await user.click(pills);
      expect(pills).toBeChecked();
      expect(pills).toHaveAccessibleDescription(
        'Tap the next slot on Today to check it in; the last one you took can be taken back.',
      );
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      expect(screen.queryByRole('switch', { name: pictureSwitch })).toBeNull();
      await create(user);

      const body = (await fetch.next('POST', '/api/habits')).body;
      expect(body).not.toHaveProperty('picture');
      expect(body).not.toHaveProperty('portionAmount');
    });

    it('follows the name while off and keeps the chosen picture while on', async () => {
      const { user, fetch } = await start('Drink water');
      const name = screen.getByLabelText('Name', { exact: true });
      expect(screen.getByRole('switch', bottleSwitch)).not.toBeChecked();

      await user.clear(name);
      expect(screen.queryByRole('switch', { name: pictureSwitch })).toBeNull();
      await user.type(name, 'Read a book');
      const shelf = screen.getByRole('switch', { name: 'Show as a shelf' });
      expect(shelf).not.toBeChecked();
      expect(screen.queryByLabelText('Each tap counts as')).toBeNull();

      await user.click(shelf);
      expect(screen.getByLabelText('Each tap counts as')).toHaveValue('15');
      await user.clear(name);
      await user.type(name, 'Journal');
      expect(screen.getByRole('switch', { name: 'Show as a shelf' })).toBeChecked();
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        name: 'Journal',
        picture: 'shelf',
      });
    });

    it('sets times a day from a 2 L goal at 250 ml a tap, and sends the bottle with its portion in ml', async () => {
      const { user, fetch } = await start('Drink water');
      await user.click(screen.getByRole('switch', bottleSwitch));

      expect(screen.getByLabelText('Daily goal')).toHaveValue('2');
      expect(screen.getByLabelText('Each tap counts as')).toHaveValue('250');
      expect(screen.getByLabelText('Times a day')).toHaveValue('8');
      expect(screen.getByLabelText('Daily goal')).toHaveAccessibleDescription(
        /That's 8 taps a day\./,
      );

      const portion = screen.getByLabelText('Each tap counts as');
      await user.clear(portion);
      await user.type(portion, '40');
      await create(user);
      expect(portion).toHaveFocus();
      expect(portion).toHaveAccessibleDescription(/Use 50 to 2000 ml\./);
      expect(fetch.all.some((call) => call.method === 'POST')).toBe(false);

      await user.clear(portion);
      await user.type(portion, '300');
      expect(screen.getByLabelText('Times a day')).toHaveValue('7');
      expect(screen.getByText("That's 7 taps a day, 2.1 L in all.")).toBeInTheDocument();
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).toEqual({

        id: newId,
        name: 'Drink water',
        frequency: 'daily',
        timesPerDay: 7,
        picture: 'bottle',
        portionAmount: 300,
        portionUnit: 'ml',
        pictureOfferAnswered: true,
      });
    });

    it('gives back the earlier times a day when the bottle is switched off', async () => {
      const { user, fetch } = await start('Drink water');
      const times = screen.getByLabelText('Times a day');
      const bottle = screen.getByRole('switch', bottleSwitch);
      await user.click(bottle);
      expect(times).toHaveValue('8');

      await user.click(bottle);
      expect(times).toHaveValue('1');
      expect(screen.queryByLabelText('Daily goal')).toBeNull();
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).toEqual({

        id: newId,
        name: 'Drink water',
        frequency: 'daily',
        timesPerDay: 1,
        pictureOfferAnswered: true,
      });
    });

    describe('pill box slots', () => {
      const slots = () => screen.getByRole('group', { name: 'Slots (optional)' });
      const pillsOn = (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('switch', { name: 'Show as a pill box' }));
      const setTime = (slot: string, value: string) =>
        fireEvent.change(screen.getByLabelText(`Time for ${slot} slot`), { target: { value } });

      it('shows an open row per check-in with a time, a name and a note, in place of the reminder times', async () => {
        const { user, fetch } = await start('Take vitamins');
        expect(screen.queryByRole('group', { name: 'Slots (optional)' })).toBeNull();
        await user.selectOptions(screen.getByLabelText('Times a day'), '3');
        expect(screen.getByRole('group', { name: 'Reminder times (optional)' })).toBeInTheDocument();
        await pillsOn(user);

        expect(screen.queryByRole('group', { name: 'Reminder times (optional)' })).toBeNull();
        expect(screen.queryByLabelText(/^Reminder time/)).toBeNull();
        expect(slots().closest('details')).toBeNull();
        expect(slots()).toHaveAccessibleDescription(/Each slot can remind you at its own time\./);
        const inputs = within(slots()).getAllByLabelText(/ slot$/);
        expect(inputs.map((input) => input.getAttribute('aria-label'))).toEqual([
          'Time for 1st slot',
          'Name for 1st slot',
          'Note for 1st slot',
          'Time for 2nd slot',
          'Name for 2nd slot',
          'Note for 2nd slot',
          'Time for 3rd slot',
          'Name for 3rd slot',
          'Note for 3rd slot',
        ]);
        expect(screen.getByLabelText('Time for 1st slot')).toHaveAttribute('type', 'time');
        for (const input of inputs) {
          expect(input).not.toHaveAttribute('placeholder');
          expect(input).not.toHaveAttribute('aria-required');
        }
        expect(within(slots()).getAllByText('(optional)')).toHaveLength(1);

        await user.type(screen.getByLabelText('Name for 1st slot'), ' Morning ');
        await user.type(screen.getByLabelText('Name for 3rd slot'), 'Bedtime');
        await user.type(screen.getByLabelText('Note for 3rd slot'), 'Vitamin D');
        await user.selectOptions(screen.getByLabelText('Times a day'), '1');
        expect(screen.queryByLabelText('Name for 3rd slot')).toBeNull();
        await user.selectOptions(screen.getByLabelText('Times a day'), '3');
        expect(screen.getByLabelText('Name for 3rd slot')).toHaveValue('Bedtime');
        setTime('2nd', '20:00');
        expect(
          screen.getByText(/^Ember reminds you once, at 8:00 PM\./),
        ).toBeInTheDocument();
        await create(user);

        const body = (await fetch.next('POST', '/api/habits')).body;
        expect(body).toMatchObject({
          picture: 'pills',
          timesPerDay: 3,
          pillSlots: [
            { name: 'Morning', note: '', time: null },
            { name: '', note: '', time: '20:00' },
            { name: 'Bedtime', note: 'Vitamin D', time: null },
          ],
          reminderTimes: ['20:00'],
        });
      });

      it('sends one row per check-in with a null time and no reminder times when nothing is typed', async () => {
        const { user, fetch } = await start('Take vitamins');
        await user.selectOptions(screen.getByLabelText('Times a day'), '2');
        await pillsOn(user);
        await create(user);

        const body = (await fetch.next('POST', '/api/habits')).body;
        expect(body).toMatchObject({
          pillSlots: [
            { name: '', note: '', time: null },
            { name: '', note: '', time: null },
          ],
          reminderTimes: [],
        });
      });

      it('moves the reminder times onto the slots when switched on, and back when switched off', async () => {
        const { user, fetch } = await start('Take vitamins');
        await user.selectOptions(screen.getByLabelText('Times a day'), '2');
        fireEvent.change(screen.getByLabelText('Reminder time 1'), { target: { value: '20:00' } });
        await user.click(screen.getByRole('button', { name: 'Add another time' }));
        fireEvent.change(screen.getByLabelText('Reminder time 2'), { target: { value: '08:00' } });
        await pillsOn(user);

        expect(screen.getByLabelText('Time for 1st slot')).toHaveValue('08:00');
        expect(screen.getByLabelText('Time for 2nd slot')).toHaveValue('20:00');
        setTime('2nd', '21:00');
        await pillsOn(user);

        expect(screen.getByLabelText('Reminder time 1')).toHaveValue('08:00');
        expect(screen.getByLabelText('Reminder time 2')).toHaveValue('21:00');
        await create(user);
        const body = (await fetch.next('POST', '/api/habits')).body;
        expect(body).toMatchObject({ reminderTimes: ['08:00', '21:00'] });
        expect(body).not.toHaveProperty('pillSlots');
      });

      it('flags a slot time that is not later than the ones above it, and creates nothing', async () => {
        const { user, fetch } = await start('Take vitamins');
        await user.selectOptions(screen.getByLabelText('Times a day'), '3');
        await pillsOn(user);
        setTime('1st', '20:00');
        setTime('3rd', '08:00');

        const third = screen.getByLabelText('Time for 3rd slot');
        expect(third).toHaveAttribute('aria-invalid', 'true');
        expect(third).toHaveAccessibleDescription('Pick a time later than the slots above.');
        expect(screen.getByLabelText('Time for 1st slot')).not.toHaveAttribute('aria-invalid');
        await create(user);
        expect(third).toHaveFocus();
        expect(fetch.all.filter((call) => call.method === 'POST')).toHaveLength(0);

        setTime('3rd', '21:00');
        expect(third).not.toHaveAttribute('aria-invalid');
      });

      it('drops the latest slot time when check-ins go down, and says so', async () => {
        const { user } = await start('Take vitamins');
        await user.selectOptions(screen.getByLabelText('Times a day'), '3');
        await pillsOn(user);
        setTime('1st', '08:00');
        setTime('2nd', '13:00');
        setTime('3rd', '20:00');
        await user.type(screen.getByLabelText('Name for 3rd slot'), 'Bedtime');

        await user.selectOptions(screen.getByLabelText('Times a day'), '2');
        expect(
          screen.getAllByText('8:00 PM was taken off, since you now check in 2 times a day.')[0],
        ).toBeInTheDocument();
        expect(screen.getByLabelText('Time for 2nd slot')).toHaveValue('13:00');
        await user.selectOptions(screen.getByLabelText('Times a day'), '3');
        expect(screen.getByLabelText('Time for 3rd slot')).toHaveValue('');
        expect(screen.getByLabelText('Name for 3rd slot')).toHaveValue('Bedtime');
      });

      it("keeps a template's suggested time on the first slot when the offer picks the pill box", async () => {
        const user = userEvent.setup();
        const fetch = mockFetch();
        renderPage();
        (await fetch.next('GET', '/api/habit-templates')).respond(200, [
          {
            ...template,
            key: 'test-vitamins',
            name: 'Take vitamins',
            description: 'One with breakfast.',
            suggestedReminderTime: '09:00',
          },
        ]);
        await user.click(await screen.findByRole('button', { name: /Take vitamins/ }));
        await user.click(screen.getByRole('button', { name: 'Try the pill box' }));

        expect(screen.getByLabelText('Time for 1st slot')).toHaveValue('09:00');
        await create(user);
        const body = (await fetch.next('POST', '/api/habits')).body;
        expect(body).toMatchObject({
          picture: 'pills',
          pictureOfferAnswered: true,
          pillSlots: [{ name: '', note: '', time: '09:00' }],
          reminderTimes: ['09:00'],
        });
      });

      it('stops a name at 24 characters and flags a note over 80', async () => {
        const { user } = await start('Take vitamins');
        await pillsOn(user);
        const name = screen.getByLabelText('Name for 1st slot');
        await user.type(name, 'a'.repeat(25));
        expect(name).toHaveValue('a'.repeat(24));

        const note = screen.getByLabelText('Note for 1st slot');
        expect(note).toHaveAttribute('maxlength', '80');
        fireEvent.change(note, { target: { value: 'b'.repeat(81) } });
        expect(note).toHaveAttribute('aria-invalid', 'true');
        expect(note).toHaveAccessibleDescription('Keep it to 80 characters or fewer.');
        await create(user);
        expect(note).toHaveFocus();
      });
    });

    it('keeps 10 taps for a 3 L goal and suggests a bigger portion, with no goal for a weekly habit', async () => {
      const { user } = await start('Drink water');
      await user.click(screen.getByRole('switch', bottleSwitch));
      const goal = screen.getByLabelText('Daily goal');
      await user.clear(goal);
      await user.type(goal, '3');

      expect(screen.getByLabelText('Times a day')).toHaveValue('10');
      expect(
        screen.getByText(
          'Ember counts up to 10 taps a day, so this stays at 10 (2.5 L). For 3 L, try 300 ml or more per tap.',
        ),
      ).toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: 'A few times a week' }));
      expect(screen.queryByLabelText('Daily goal')).toBeNull();
      expect(screen.getByLabelText('Each tap counts as')).toHaveValue('250');
    });

    it('takes the portion in fl oz with imperial units and stores whole ml', async () => {
      auth.setMe({ ...me, units: 'imperial' });
      const { user, fetch } = await start('Drink water');
      await user.click(screen.getByRole('switch', bottleSwitch));
      expect(screen.getByLabelText('Daily goal')).toHaveValue('64');
      const portion = screen.getByLabelText('Each tap counts as');
      expect(portion).toHaveAccessibleDescription(/fl oz/);

      await user.clear(portion);
      await user.type(portion, '1');
      await create(user);
      expect(portion).toHaveAccessibleDescription(/Use 1\.7 to 67\.6 fl oz\./);

      await user.clear(portion);
      await user.type(portion, '12');
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        timesPerDay: 6,
        picture: 'bottle',
        portionAmount: 355,
        portionUnit: 'ml',
      });
    });

    it('types a trail distance in km and stores meters', async () => {
      const { user, fetch } = await start('Evening walk');
      await user.click(screen.getByRole('switch', { name: 'Show as a trail' }));
      expect(screen.getByLabelText('Each tap counts as')).toHaveValue('10');
      await user.selectOptions(screen.getByLabelText('Counted in'), 'm');
      const portion = screen.getByLabelText('Each tap counts as');
      expect(portion).toHaveValue('1');
      await user.clear(portion);
      await user.type(portion, '2.5');
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        timesPerDay: 1,
        picture: 'trail',
        portionAmount: 2500,
        portionUnit: 'm',
      });
    });

    it('offers the bottle for a water habit in English and German and sends the answer with "Try the bottle"', async () => {
      const { user, fetch } = await start('Wasser trinken', { keepPlain: false });
      const offer = { name: 'Want to see this one as a bottle you fill up?' };
      expect(screen.getByRole('group', offer)).toBeInTheDocument();
      await user.clear(screen.getByLabelText('Name', { exact: true }));
      expect(screen.queryByRole('group', offer)).toBeNull();
      await user.type(screen.getByLabelText('Name', { exact: true }), 'Drink water');
      expect(screen.getByRole('group', offer)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Try the bottle' }));
      expect(screen.queryByRole('button', { name: 'Try the bottle' })).toBeNull();
      expect(screen.queryByRole('group', offer)).toBeNull();
      const bottle = screen.getByRole('switch', bottleSwitch);
      expect(bottle).toBeChecked();
      expect(bottle).toHaveFocus();
      expect(screen.getByLabelText('Daily goal')).toHaveValue('2');
      await create(user);

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        picture: 'bottle',
        portionAmount: 250,
        pictureOfferAnswered: true,
      });
    });

    it('creates a plain habit marked answered with "Keep it plain", and leaves an ignored offer unanswered', async () => {
      const { user, fetch } = await start('Drink water');
      expect(screen.queryByRole('button', { name: 'Try the bottle' })).toBeNull();
      expect(screen.getByLabelText('Name', { exact: true })).toHaveFocus();
      await create(user);
      const answered = (await fetch.next('POST', '/api/habits')).body;
      expect(answered).toMatchObject({ name: 'Drink water', pictureOfferAnswered: true });
      expect(answered).not.toHaveProperty('picture');
    });

    it('sends no answer when the offer is ignored', async () => {
      const { user, fetch } = await start('Read a page', { keepPlain: false });
      expect(screen.getByRole('button', { name: 'Try the shelf' })).toBeInTheDocument();
      await create(user);
      expect((await fetch.next('POST', '/api/habits')).body).toEqual({
        id: newId,
        name: 'Read a page',
        frequency: 'daily',
        timesPerDay: 1,
      });
    });

    it('offers nothing with picture suggestions turned off, and keeps the switch, off', async () => {
      auth.setMe({ ...me, suggestPictures: false });
      await start('Drink water', { keepPlain: false });
      expect(screen.queryByRole('button', { name: 'Try the bottle' })).toBeNull();
      expect(screen.getByRole('switch', bottleSwitch)).not.toBeChecked();
    });
  });

  describe('timer length', () => {
    it('is empty by default, asks for whole minutes in range, and is sent with the habit', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Walk');
      const length = screen.getByLabelText(/^Timer length/);
      expect(length).toHaveValue('');

      for (const wrong of ['0', '241', '1.5']) {
        await user.clear(length);
        await user.type(length, wrong);
        await user.click(screen.getByRole('button', { name: 'Create habit' }));
        expect(length).toHaveFocus();
        expect(length).toHaveAccessibleDescription(
          /Use whole minutes from 1 to 240, or leave it empty\./,
        );
      }
      expect(fetch.all.some((call) => call.method === 'POST')).toBe(false);

      await user.clear(length);
      await user.type(length, '30');
      await user.click(screen.getByRole('button', { name: 'Create habit' }));
      const post = await fetch.next('POST', '/api/habits');
      expect(post.body).toEqual({
        id: newId,
        name: 'Walk',
        frequency: 'daily',
        timesPerDay: 1,
        timerMinutes: 30,
      });
      post.respond(400, {
        type: 'https://ember/problems/validation',
        status: 400,
        errors: { timerMinutes: ['Too long.'] },
      });
      await waitFor(() => expect(length).toHaveAccessibleDescription(/Too long\./));
    });

    it('is dropped for a habit to let go of', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Coffee');
      await user.type(screen.getByLabelText(/^Timer length/), '300');
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      expect(screen.queryByLabelText(/^Timer length/)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).not.toHaveProperty('timerMinutes');
    });

    it('is hidden for a pill box, unless a length is already typed, which stays until it is cleared', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Take vitamins');
      await user.type(screen.getByLabelText(/^Timer length/), '5');
      await user.click(screen.getByRole('button', { name: 'Try the pill box' }));

      const length = screen.getByLabelText(/^Timer length/);
      expect(length).toHaveValue('5');
      await user.clear(length);
      expect(length).toBeInTheDocument();
      await user.tab();
      expect(screen.queryByLabelText(/^Timer length/)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      const body = (await fetch.next('POST', '/api/habits')).body;
      expect(body).toMatchObject({ picture: 'pills' });
      expect(body).not.toHaveProperty('timerMinutes');
    });
  });

  describe('note offer after check-in', () => {
    const offerSwitch = { name: 'Ask for a note after check-in' };

    it('is on by default, and sends offerNote false once switched off', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      auth.me.set({ ...me, offerHabitNote: true });
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Walk');
      const offer = screen.getByRole('switch', offerSwitch);
      expect(offer).toBeChecked();
      expect(offer).not.toHaveAccessibleDescription(/off for all habits/);

      await user.click(offer);
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        name: 'Walk',
        offerNote: false,
      });
    });

    it("says where to turn offers on while the account's switch is off", async () => {
      const fetch = mockFetch();
      auth.me.set({ ...me, offerHabitNote: false });
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      expect(await screen.findByRole('switch', offerSwitch)).toHaveAccessibleDescription(
        /off for all habits.*Settings/,
      );
    });

    it('is not offered or sent for a habit to let go of', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Coffee');
      await user.click(screen.getByRole('switch', offerSwitch));
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      expect(screen.queryByRole('switch', offerSwitch)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).not.toHaveProperty('offerNote');
    });
  });

  describe('how a habit reminds you', () => {
    beforeEach(() => {
      auth.setMe({ ...me, discord: { linked: true, id: '1' } });
      push.available.set(true);
      vi.spyOn(push, 'check').mockResolvedValue();
    });

    async function createWith(fetch: FetchMock, name: string, time: string) {
      await user().type(await screen.findByLabelText('Name', { exact: true }), name);
      fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: time } });
      await user().click(screen.getByRole('button', { name: 'Create habit' }));
      return fetch.next('POST', '/api/habits');
    }
    let current: ReturnType<typeof userEvent.setup>;
    const user = () => current;
    beforeEach(() => {
      current = userEvent.setup();
    });

    it('reminds everywhere without a channel choice, asking this browser on the first reminder and not again once subscribed', async () => {
      const subscribe = vi
        .spyOn(push, 'subscribe')
        .mockImplementation(async () => push.subscribed.set(true));
      const fetch = mockFetch();
      const router = renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      expect(await screen.findByLabelText('Name', { exact: true })).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).toBeNull();
      const first = await createWith(fetch, 'Water', '08:00');
      expect(first.body).toEqual({
        id: newId,
        name: 'Water',
        frequency: 'daily',
        timesPerDay: 1,
        reminderTimes: ['08:00'],
      });
      expect(subscribe).toHaveBeenCalledTimes(1);
      first.respond(201, { ...habit, name: 'Water' });
      expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();

      await router.navigate('/habits/new');
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      (await createWith(fetch, 'Read', '21:00')).respond(201, { ...habit, id: 2, name: 'Read' });
      expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
      expect(subscribe).toHaveBeenCalledTimes(1);
    });

    it('creates the habit when the browser blocks notifications, and says where to turn them on', async () => {
      vi.spyOn(push, 'subscribe').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
      const fetch = mockFetch();
      const router = renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      const create = await createWith(fetch, 'Water', '08:00');
      expect(create.body).toMatchObject({ reminderTimes: ['08:00'] });
      create.respond(201, { ...habit, name: 'Water' });

      expect(
        await screen.findByText(/Notifications are off for Ember in this browser/),
      ).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Turn them on in Settings' })).toHaveAttribute(
        'href',
        '/settings#push',
      );
      expect(router.state.location.pathname).toBe('/habits/new');
      expect(screen.queryByRole('button', { name: 'Create habit' })).toBeNull();
    });

    it('in the app without an account, sends no reminder times with the phone turned off, and says nothing will go out', async () => {
      env.native = true;
      localMode.mode.set('local');
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user().type(await screen.findByLabelText('Name', { exact: true }), 'Water');
      fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: '08:00' } });
      await user().click(screen.getByRole('checkbox', { name: 'Remind me on this phone' }));
      expect(screen.getByText(/No reminders will go out for this habit/)).toBeInTheDocument();
      await user().click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toEqual({

        id: newId,
        name: 'Water',
        frequency: 'daily',
        timesPerDay: 1,
        reminderChannels: [],
      });
    });

    async function pillBox(fetch: FetchMock, time?: string) {
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user().type(await screen.findByLabelText('Name', { exact: true }), 'Take vitamins');
      await user().click(screen.getByRole('button', { name: 'Try the pill box' }));
      if (time)
        fireEvent.change(screen.getByLabelText('Time for 1st slot'), { target: { value: time } });
    }

    it('asks this browser for a pill box with a slot time, and sends the time on its slot only', async () => {
      const subscribe = vi
        .spyOn(push, 'subscribe')
        .mockImplementation(async () => push.subscribed.set(true));
      const fetch = mockFetch();
      renderPage();
      await pillBox(fetch, '08:00');
      await user().click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toEqual({
        id: newId,
        name: 'Take vitamins',
        frequency: 'daily',
        timesPerDay: 1,
        picture: 'pills',
        pillSlots: [{ name: '', note: '', time: '08:00' }],
        reminderTimes: ['08:00'],
        pictureOfferAnswered: true,
      });
      expect(subscribe).toHaveBeenCalledTimes(1);
    });

    it('does not ask for a pill box without slot times', async () => {
      const subscribe = vi.spyOn(push, 'subscribe');
      const fetch = mockFetch();
      renderPage();
      await pillBox(fetch);
      await user().click(screen.getByRole('button', { name: 'Create habit' }));

      await fetch.next('POST', '/api/habits');
      expect(subscribe).not.toHaveBeenCalled();
    });

    it('in the app without an account, asks the phone for a pill box with a slot time', async () => {
      env.native = true;
      localMode.mode.set('local');
      const requestPermission = vi.mocked(reminders!.requestPermission).mockClear();
      const fetch = mockFetch();
      renderPage();
      await pillBox(fetch, '08:00');
      await user().click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        reminderChannels: ['mobile'],
        pillSlots: [{ name: '', note: '', time: '08:00' }],
      });
      expect(requestPermission).toHaveBeenCalledTimes(1);
    });

    it('says nothing will go out for a pill box with the phone turned off, and sends its slots without times', async () => {
      env.native = true;
      localMode.mode.set('local');
      const fetch = mockFetch();
      renderPage();
      await pillBox(fetch, '08:00');
      expect(screen.queryByText(/No reminders will go out for this habit/)).toBeNull();
      await user().click(screen.getByRole('checkbox', { name: 'Remind me on this phone' }));
      expect(screen.getByText(/No reminders will go out for this habit/)).toBeInTheDocument();
      await user().click(screen.getByRole('button', { name: 'Create habit' }));

      const body = (await fetch.next('POST', '/api/habits')).body;
      expect(body).toMatchObject({
        reminderChannels: [],
        pillSlots: [{ name: '', note: '', time: null }],
        reminderTimes: [],
      });
    });

    it('offers no slot times without an account on the web, keeping the names', async () => {
      localMode.mode.set('local');
      const fetch = mockFetch();
      renderPage();
      await pillBox(fetch);

      expect(screen.queryByLabelText(/^Time for/)).toBeNull();
      expect(screen.queryByLabelText(/Reminder time/)).toBeNull();
      await user().type(screen.getByLabelText('Name for 1st slot'), 'Morning');
      expect(screen.getByRole('group', { name: 'Slots (optional)' })).toHaveAccessibleDescription(
        'Today shows the name on the slot and the note under it.',
      );
      await user().click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({
        pillSlots: [{ name: 'Morning', note: '', time: null }],
        reminderTimes: [],
      });
    });
  });

  describe('something to let go of', () => {
    it('starts from the picker with no schedule fields and sends a daily let-go habit without a reminder', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

      await user.click(await screen.findByRole('button', { name: 'Something to let go of' }));
      expect(screen.queryByRole('radio', { name: 'A few times a week' })).toBeNull();
      expect(screen.queryByLabelText('Times a day')).toBeNull();
      expect(screen.queryByLabelText('Times per week')).toBeNull();
      await user.type(screen.getByLabelText('Name', { exact: true }), '  Coffee after 3pm ');
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      const create = await fetch.next('POST', '/api/habits');
      expect(create.body).toEqual({
        id: newId,
        name: 'Coffee after 3pm',
        kind: 'letGo',
        frequency: 'daily',
        timesPerDay: 1,
      });
    });

    it('drops a weekly schedule and extra times when the kind is switched to let go, keeping one check-in time', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Scrolling');
      await user.click(screen.getByRole('radio', { name: 'A few times a week' }));
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      expect(screen.queryByRole('radio', { name: 'A few times a week' })).toBeNull();
      expect(screen.queryByLabelText('Times per week')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add another time' })).toBeNull();
      fireEvent.change(screen.getByLabelText(/Quiet evening check-in/), {
        target: { value: '21:00' },
      });
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      const create = await fetch.next('POST', '/api/habits');
      expect(create.body).toEqual({
        id: newId,
        name: 'Scrolling',
        kind: 'letGo',
        frequency: 'daily',
        timesPerDay: 1,
        reminderTimes: ['21:00'],
      });
    });

    it('waits for a save before asking for a name the user never typed, and says the check-in is off until a time is picked', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

      await user.click(await screen.findByRole('button', { name: 'Something to let go of' }));
      expect(screen.getByLabelText('Name', { exact: true })).toHaveFocus();
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      expect(screen.queryByText('Give your habit a short name.')).toBeNull();
      const checkIn = screen.getByLabelText(/Quiet evening check-in/);
      expect(checkIn).toHaveAccessibleDescription(/Off$/);

      fireEvent.change(checkIn, { target: { value: '21:00' } });
      expect(checkIn).not.toHaveAccessibleDescription(/Off$/);
      await user.click(screen.getByRole('button', { name: 'Create habit' }));
      expect(screen.getByText('Give your habit a short name.')).toBeInTheDocument();
    });

    it('offers only the listed templates, none of its own', async () => {
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

      const list = await screen.findByRole('list');
      expect(within(list).getAllByRole('button').map((button) => button.textContent)).toEqual([
        expect.stringContaining('Walk'),
      ]);
    });

    it('offers Started on from today for a build habit, and sends a picked earlier day', async () => {
      auth.me.set(me);
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Read');
      const started = screen.getByLabelText('Started on');
      expect(started).toHaveValue(me.localToday);
      expect(started).toHaveAttribute('max', me.localToday);
      expect(started).toHaveAccessibleDescription(
        'Pick an earlier day to fill in days before you made this habit.',
      );
      fireEvent.change(started, { target: { value: '2026-10-22' } });
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      expect(screen.queryByLabelText('Started on')).toBeNull();
      expect(screen.getByLabelText('Letting go since')).toHaveValue('2026-10-22');
      await user.click(screen.getByRole('radio', { name: 'Something to build up' }));
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toEqual({
        id: newId,
        name: 'Read',
        frequency: 'daily',
        timesPerDay: 1,
        startDate: '2026-10-22',
      });
    });

    it('offers Letting go since for a let-go habit and sends the day you stopped', async () => {
      auth.me.set(me);
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Scrolling');
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      const since = screen.getByLabelText('Letting go since');
      expect(since).toHaveValue(me.localToday);
      expect(since).toHaveAccessibleDescription(
        'Stopped a while ago? Pick that day, and your days without count from then.',
      );
      fireEvent.change(since, { target: { value: '2026-08-01' } });
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).toMatchObject({ kind: 'letGo', startDate: '2026-08-01' });
    });

    it('sends no start day for a let-go habit left on today', async () => {
      auth.me.set(me);
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Scrolling');
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).not.toHaveProperty('startDate');
    });

    it('does not send a kind for a build habit', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Walk');
      await user.click(screen.getByRole('radio', { name: 'Something to let go of' }));
      await user.click(screen.getByRole('radio', { name: 'Something to build up' }));
      await user.click(screen.getByRole('button', { name: 'Create habit' }));

      expect((await fetch.next('POST', '/api/habits')).body).not.toHaveProperty('kind');
    });
  });

  describe('habit cap', () => {
    const habits = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ ...habit, id: uid(i + 1) }));

    it('says so before any suggestion or form once the most habits Ember keeps are there', async () => {
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);
      (await fetch.next('GET', '/api/habits')).respond(200, habits(100));

      expect(
        await screen.findByText(
          'You have 100 habits, the most Ember keeps. To start a new one, first remove one you no longer need.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Start from scratch' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Walk/ })).toBeNull();
      expect(screen.queryByLabelText('Name', { exact: true })).toBeNull();
      expect(screen.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/today');
    });

    it('takes the form away when the count arrives after it opened', async () => {
      const user = userEvent.setup();
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habit-templates')).respond(200, []);
      await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');

      (await fetch.next('GET', '/api/habits')).respond(200, habits(100));

      await waitFor(() => expect(screen.queryByLabelText('Name', { exact: true })).toBeNull());
      expect(screen.queryByRole('button', { name: 'Create habit' })).toBeNull();
    });

    it('offers the suggestions with one habit to go', async () => {
      const fetch = mockFetch();
      renderPage();
      (await fetch.next('GET', '/api/habits')).respond(200, habits(99));
      (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

      expect(await screen.findByRole('button', { name: 'Start from scratch' })).toBeInTheDocument();
      expect(screen.queryByText(/the most Ember keeps/)).toBeNull();
    });
  });

  it('creates a habit from scratch with the trimmed name and weekly target, then lands on /today', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    const router = renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

    await user.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    const name = screen.getByLabelText('Name', { exact: true });
    expect(name).toHaveFocus();
    await user.type(name, '  Stretch  ');
    await user.click(screen.getByRole('radio', { name: 'A few times a week' }));
    await user.selectOptions(screen.getByLabelText('Times per week'), '4');
    fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: '07:30' } });
    expect(screen.getByLabelText(/Reminder time/)).toHaveAccessibleDescription(
      "Ember reminds you at 7:30 AM on days you haven't checked in yet, until you've done it 4 times this week. Then it's quiet until Monday.",
    );
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    const create = await fetch.next('POST', '/api/habits');
    expect(create.body).toEqual({
      id: newId,
      name: 'Stretch',
      frequency: 'weekly',
      weeklyTarget: 4,
      reminderTimes: ['07:30'],
    });
    create.respond(201, { ...habit, name: 'Stretch' });

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/today');
  });

  it('creates a monthly habit with its reminder day and one check-in a day, after 3 times a day was chosen', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);
    await user.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    await user.type(screen.getByLabelText('Name', { exact: true }), 'Water plants');
    await user.selectOptions(screen.getByLabelText('Times a day'), '3');

    await user.click(screen.getByRole('radio', { name: 'Once a month' }));
    expect(screen.queryByLabelText('Times a day')).toBeNull();
    expect(screen.queryByLabelText('Times per week')).toBeNull();
    expect(screen.queryByLabelText('Reminder day of the month')).toBeNull();
    fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: '07:30' } });
    const day = screen.getByLabelText('Reminder day of the month');
    expect(day).toHaveValue('1');
    await user.selectOptions(day, '31');
    expect(day).toHaveAccessibleDescription(
      'In shorter months, Ember reminds you on the last day instead.',
    );
    expect(screen.getByLabelText(/Reminder time/)).toHaveAccessibleDescription(
      "Ember reminds you on day 31 of the month at 7:30 AM, unless you've already done it that month.",
    );
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    expect((await fetch.next('POST', '/api/habits')).body).toEqual({
      id: newId,
      name: 'Water plants',
      frequency: 'monthly',
      reminderTimes: ['07:30'],
      reminderDay: 31,
    });
  });

  it('creates an every-few-weeks habit with its weeks and no weekly target, reminding on Monday unless another day is picked', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);
    await user.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    await user.type(screen.getByLabelText('Name', { exact: true }), 'Clean the fridge');

    await user.click(screen.getByRole('radio', { name: 'Every few weeks' }));
    expect(screen.queryByLabelText('Times per week')).toBeNull();
    const weeks = screen.getByLabelText('Once every');
    expect(weeks).toHaveValue('2');
    await user.selectOptions(weeks, '3');
    fireEvent.change(screen.getByLabelText(/Reminder time/), { target: { value: '18:00' } });
    const day = screen.getByLabelText('Reminder day');
    expect(day).toHaveValue('1');
    expect(within(day).queryByRole('option', { name: 'Every day until done' })).toBeNull();
    expect(screen.getByLabelText(/Reminder time/)).toHaveAccessibleDescription(
      "Ember reminds you every Monday at 6:00 PM until you've done it once in these 3 weeks. Then it's quiet until the next 3 weeks start.",
    );
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    expect((await fetch.next('POST', '/api/habits')).body).toEqual({
      id: newId,
      name: 'Clean the fridge',
      frequency: 'weekly',
      periodWeeks: 3,
      reminderTimes: ['18:00'],
    });
  });

  it('sends the same new id again when a create is tried again, so the habit is stored once', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);
    await user.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    await user.type(screen.getByLabelText('Name', { exact: true }), 'Stretch');

    await user.click(screen.getByRole('button', { name: 'Create habit' }));
    const first = await fetch.next('POST', '/api/habits');
    first.respond(500);
    await user.click(await screen.findByRole('button', { name: 'Create habit' }));
    const second = await fetch.next('POST', '/api/habits');

    expect((first.body as { id: unknown }).id).toEqual(newId);
    expect((second.body as { id: unknown }).id).toBe((first.body as { id: unknown }).id);
  });

  it('edits the habit an earlier try stored when the form was changed before trying again, so the last try wins', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    const router = renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);
    await user.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    const name = screen.getByLabelText('Name', { exact: true });
    await user.type(name, 'Stretch');

    await user.click(screen.getByRole('button', { name: 'Create habit' }));
    const first = await fetch.next('POST', '/api/habits');
    const id = (first.body as { id: string }).id;
    first.fail();
    await user.type(name, ' longer');
    await user.click(await screen.findByRole('button', { name: 'Create habit' }));
    (await fetch.next('POST', '/api/habits')).respond(201, { ...habit, id, name: 'Stretch' });

    const edit = await fetch.next('PATCH', `/api/habits/${id}`);
    expect(edit.body).toEqual({ name: 'Stretch longer' });
    edit.respond(200, { ...habit, id, name: 'Stretch longer' });
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/today');
  });

  it('skips to the form when suggestions fail to load, and asks for a name before sending anything', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(500);

    const name = await screen.findByLabelText('Name', { exact: true });
    expect(screen.queryByRole('button', { name: 'Back to suggestions' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    expect(screen.getByText('Give your habit a short name.')).toBeInTheDocument();
    expect(name).toHaveFocus();
    expect(fetch.all.some((call) => call.method === 'POST')).toBe(false);
  });
  it('shows how many characters the name has once it nears the limit', async () => {
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(500);
    const name = await screen.findByLabelText('Name', { exact: true });

    fireEvent.change(name, { target: { value: 'a'.repeat(79) } });
    expect(screen.queryByText(/of 100 characters/)).toBeNull();
    fireEvent.change(name, { target: { value: 'a'.repeat(80) } });
    expect(screen.getByText('80 of 100 characters')).toBeInTheDocument();
    expect(name).toHaveAccessibleDescription(/80 of 100 characters/);
  });

  it('creates a habit on set weekdays several times a day', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

    await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');
    await user.click(screen.getByRole('radio', { name: 'On set days' }));
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday']) {
      await user.click(screen.getByRole('checkbox', { name: day }));
    }
    await user.selectOptions(screen.getByLabelText('Times a day'), '3');
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    expect((await fetch.next('POST', '/api/habits')).body).toEqual({

      id: newId,
      name: 'Water',
      frequency: 'weekdays',
      days: ['mon', 'tue', 'wed', 'thu'],
      timesPerDay: 3,
    });
  });

  it('asks for at least one day before sending anything', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

    await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');
    await user.click(screen.getByRole('radio', { name: 'On set days' }));
    for (const day of [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ]) {
      expect(screen.getByRole('checkbox', { name: day })).not.toBeChecked();
    }
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    expect(screen.getByText('Pick at least one day.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Monday' })).toHaveFocus();
    expect(fetch.all.some((call) => call.method === 'POST')).toBe(false);
  });

  it('saves all seven days as every day and shows server field messages', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, []);

    await user.type(await screen.findByLabelText('Name', { exact: true }), 'Water');
    await user.click(screen.getByRole('radio', { name: 'On set days' }));
    for (const day of [
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ]) {
      await user.click(screen.getByRole('checkbox', { name: day }));
    }
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    const create = await fetch.next('POST', '/api/habits');
    expect(create.body).toEqual({
      id: newId, name: 'Water', frequency: 'daily', timesPerDay: 1 });
    create.respond(400, {
      type: 'validation',
      errors: { timesPerDay: ['Choose 1 to 10 times a day.'] },
    });
    expect(await screen.findByText('Choose 1 to 10 times a day.')).toBeInTheDocument();
  });

  it('sends one habit when the form is submitted twice in the same moment', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

    await user.click(await screen.findByRole('button', { name: 'Start from scratch' }));
    await user.type(screen.getByLabelText('Name', { exact: true }), 'Stretch');
    const form = screen.getByRole('button', { name: 'Create habit' }).closest('form')!;
    act(() => {
      form.requestSubmit();
      form.requestSubmit();
    });

    await fetch.next('POST', '/api/habits');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetch.all.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('says how reminders can reach an account that has no channel yet, linking Discord where push is not offered', async () => {
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);
    (await fetch.next('GET', '/api/me/reminder-destinations')).respond(200, []);

    await user.click(await screen.findByRole('button', { name: /Walk/ }));

    expect(
      await screen.findByText(
        /Reminders reach you through notifications on this device, or Discord if you use it/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn one on in Settings.' })).toHaveAttribute(
      'href',
      '/settings#discord',
    );
    expect(
      screen.getByText('Once a reminder channel is on: Ember sends a gentle nudge at this time.'),
    ).toBeInTheDocument();
  });

  it('offers no reminder time without an account on the web', async () => {
    localMode.mode.set('local');
    const user = userEvent.setup();
    const fetch = mockFetch();
    renderPage();
    (await fetch.next('GET', '/api/habit-templates')).respond(200, [template]);

    const card = await screen.findByRole('button', { name: /Walk/ });
    expect(card).not.toHaveTextContent('reminder at');
    await user.click(card);
    expect(screen.queryByLabelText(/Reminder time/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create habit' }));

    expect((await fetch.next('POST', '/api/habits')).body).toEqual({

      id: newId,
      name: 'Walk',
      frequency: 'daily',
      timesPerDay: 1,
    });
  });
});
