import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalContext } from '@/components/journal/journal-context';
import { UpdateToast } from '@/components/update-toast';
import type { JournalState } from '@/lib/journal/types';
import type { HabitNote } from '@/lib/models';
import { dismissedNotices } from '@/lib/notices';
import { auth, localMode } from '@/lib/services';
import { toast } from '@/lib/toast';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import { type FetchMock, habit, me, mockFetch, uid } from '@/test/test-support';
import { NoteSheet } from './note-sheet';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

describe('NoteSheet with the private journal off or on', () => {
  const question = 'How should Ember keep your notes?';

  beforeEach(() => auth.setMe(me));

  afterEach(() => {
    auth.clearSession();
    localMode.mode.set('account');
    dismissedNotices.set([]);
    localStorage.removeItem('ember.dismissedNotices');
    toast.set(null);
  });

  /** Today with the sheet open, and Settings as the route "Private" leads to. */
  function open(state: JournalState = 'off', habitNotes: HabitNote[] = []) {
    const journal = fakeJournal({ state, habitNotes });
    const onOpenChange = vi.fn();
    const router = createMemoryRouter(
      [
        {
          path: '/today',
          element: <NoteSheet habit={habit} date="2026-11-01" open onOpenChange={onOpenChange} />,
        },
        { path: '/settings/journal', element: <h1>Journal settings</h1> },
      ],
      { initialEntries: ['/today'] },
    );
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <JournalContext value={journal}>
          <RouterProvider router={router} />
          <UpdateToast />
        </JournalContext>
      </QueryClientProvider>,
    );
    return { journal, onOpenChange, router, view };
  }

  it('asks once on the first note: Normal is remembered and goes straight to the text box', async () => {
    const first = open();
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    const choice = await within(dialog).findByRole('group', { name: question });
    const buttons = within(choice).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual([
      expect.stringContaining('Private mode (recommended)'),
      expect.stringContaining('Normal'),
    ]);
    expect(buttons[0]).toHaveFocus();
    const normal = within(choice).getByRole('button', { name: 'Normal' });
    expect(normal).toHaveAccessibleDescription(
      "Saved on Ember's server, readable like your habits.",
    );
    expect(within(dialog).queryByRole('textbox')).toBeNull();

    await userEvent.click(normal);

    const box = within(dialog).getByRole('textbox');
    expect(box).toHaveFocus();
    expect(box).toHaveAccessibleDescription(/Ember's server/);
    expect(within(dialog).getByRole('link', { name: 'Make notes private' })).toHaveAttribute(
      'href',
      '/settings/journal#journal',
    );
    first.view.unmount();

    open();
    const again = await screen.findByRole('dialog', { name: 'Walk' });
    expect(await within(again).findByRole('textbox')).toBeInTheDocument();
    expect(within(again).queryByRole('group', { name: question })).toBeNull();
  });

  it('leads Private into the journal setup and does not ask again', async () => {
    const first = open();
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'Private mode (recommended)' }),
    );

    expect(first.onOpenChange).toHaveBeenCalledWith(false);
    expect(first.router.state.location.pathname).toBe('/settings/journal');
    expect(first.router.state.location.hash).toBe('#journal');
    expect(first.journal.saveHabitNote).not.toHaveBeenCalled();
    first.view.unmount();

    open();
    const again = await screen.findByRole('dialog', { name: 'Walk' });
    expect(await within(again).findByRole('textbox')).toBeInTheDocument();
    expect(within(again).queryByRole('group', { name: question })).toBeNull();
  });

  it('does not ask when the habit already has notes', async () => {
    open('off', [{ habitId: habit.id, date: '2026-10-30', text: 'Felt easy.' }]);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });

    expect(await within(dialog).findByText(/Felt easy\./)).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox')).toHaveFocus();
    expect(within(dialog).queryByRole('group', { name: question })).toBeNull();
  });

  it('does not ask while the private journal is on, and says the note is encrypted', async () => {
    open('unlocked');
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });

    const box = await within(dialog).findByRole('textbox');
    expect(box).toHaveAccessibleDescription(/only you can read it/);
    expect(within(dialog).queryByRole('group', { name: question })).toBeNull();
    expect(within(dialog).queryByRole('link', { name: 'Make notes private' })).toBeNull();
  });

  it('does not ask without an account, where notes stay on the device', async () => {
    localMode.mode.set('local');
    open();
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });

    const box = await within(dialog).findByRole('textbox');
    expect(box).toHaveAccessibleDescription(/only on this device/);
    expect(within(dialog).queryByRole('group', { name: question })).toBeNull();
    expect(within(dialog).queryByRole('link', { name: 'Make notes private' })).toBeNull();
  });

  it('confirms a saved and a removed note in a toast', async () => {
    const { journal, onOpenChange } = open('unlocked', [
      { habitId: habit.id, date: '2026-11-01', text: 'Felt easy.' },
    ]);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    const box = await within(dialog).findByDisplayValue('Felt easy.');

    await userEvent.clear(box);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save note' }));

    expect(journal.saveHabitNote).toHaveBeenCalledWith(habit.id, '2026-11-01', '');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    const shown = (await screen.findByRole('button', { name: 'Dismiss' })).closest('[data-tone]')!;
    expect(shown).toHaveTextContent('Note on Walk removed.');
  });
});

describe('NoteSheet while the private journal is locked', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe({ ...me, offerHabitNote: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  function open(afterCheckIn: boolean) {
    const onOpenChange = vi.fn();
    const onOfferOff = vi.fn();
    const journal = fakeJournal({ state: 'locked' });
    renderWithJournal(
      <NoteSheet
        habit={habit}
        date="2026-11-01"
        open
        onOpenChange={onOpenChange}
        afterCheckIn={afterCheckIn}
        onOfferOff={onOfferOff}
      />,
      journal,
    );
    return { onOpenChange, onOfferOff, journal };
  }

  it('still lets the post-check-in offer be turned off for the habit, without touching the journal', async () => {
    const { onOpenChange, onOfferOff, journal } = open(true);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(
      within(dialog).getByText(
        'Private mode is locked on this device, so notes stay hidden.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Not for this habit' }));
    const sent = await f.next('PATCH', `/api/habits/${uid(1)}`);
    expect(sent.body).toEqual({ offerNote: false });
    sent.respond(200, { ...habit, offerNote: false });

    await waitFor(() =>
      expect(onOfferOff).toHaveBeenCalledWith(
        expect.objectContaining({ id: uid(1), offerNote: false }),
      ),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(auth.me.get()?.offerHabitNote).toBe(true);
    expect(journal.habitNotes).not.toHaveBeenCalled();
  });

  it('stays open with a notice when turning the offer off fails', async () => {
    const { onOpenChange, onOfferOff } = open(true);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Not for this habit' }));
    (await f.next('PATCH', `/api/habits/${uid(1)}`)).fail();

    expect(await within(dialog).findByText('Note offers are still on')).toBeInTheDocument();
    expect(onOfferOff).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('closes with Not now without sending anything', async () => {
    const { onOpenChange } = open(true);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(f.all).toHaveLength(0);
  });

  it('offers no "Not for this habit" when opened by hand', async () => {
    open(false);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(within(dialog).queryByRole('button', { name: 'Not for this habit' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Not now' })).toBeInTheDocument();
  });
});
