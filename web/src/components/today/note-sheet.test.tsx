import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/lib/services';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import { type FetchMock, habit, me, mockFetch } from '@/test/test-support';
import { NoteSheet } from './note-sheet';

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
    const onOffersOff = vi.fn();
    const journal = fakeJournal({ state: 'locked' });
    renderWithJournal(
      <NoteSheet
        habit={habit}
        date="2026-11-01"
        open
        onOpenChange={onOpenChange}
        afterCheckIn={afterCheckIn}
        onOffersOff={onOffersOff}
      />,
      journal,
    );
    return { onOpenChange, onOffersOff, journal };
  }

  it('still lets the post-check-in offer be turned off, without touching the journal', async () => {
    const { onOpenChange, onOffersOff, journal } = open(true);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(
      within(dialog).getByText(
        'Your private journal is locked on this device, so notes stay hidden.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('textbox')).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: "Don't ask again" }));
    const sent = await f.next('PATCH', '/api/me');
    expect(sent.body).toEqual({ offerHabitNote: false });
    sent.respond(200, { ...me, offerHabitNote: false });

    await waitFor(() => expect(onOffersOff).toHaveBeenCalledTimes(1));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(auth.me.get()?.offerHabitNote).toBe(false);
    expect(journal.habitNotes).not.toHaveBeenCalled();
  });

  it('closes with Not now, and offers no "Don\'t ask again" when opened by hand', async () => {
    const { onOpenChange } = open(false);
    const dialog = await screen.findByRole('dialog', { name: 'Walk' });
    expect(within(dialog).queryByRole('button', { name: "Don't ask again" })).toBeNull();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Not now' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
