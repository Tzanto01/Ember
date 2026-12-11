import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/lib/services';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import { type FetchMock, habit, me, mockFetch, uid } from '@/test/test-support';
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
        'Your private journal is locked on this device, so notes stay hidden.',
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
