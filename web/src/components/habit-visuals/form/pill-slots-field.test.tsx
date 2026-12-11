import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import type { JournalState } from '@/lib/journal/types';
import { PillSlotsField } from './pill-slots-field';
import { plainPicture, type PictureFieldState } from './picture-form';

const state: PictureFieldState = {
  ...plainPicture,
  frequency: 'daily',
  timesPerDay: 2,
  reminderTimes: [],
  pillSlots: [
    { name: 'Morning', note: 'with food', time: null },
    { name: '', note: '', time: null },
  ],
};

function show(journalState: JournalState) {
  renderWithJournal(
    <PillSlotsField value={state} onChange={() => undefined} />,
    fakeJournal({ state: journalState }),
  );
}

describe('PillSlotsField with Private mode', () => {
  it('locks the name and note inputs while Private mode is locked, and leaves the times editable', () => {
    show('locked');

    expect(screen.getByLabelText('Name for 1st slot')).toBeDisabled();
    expect(screen.getByLabelText('Note for 2nd slot')).toBeDisabled();
    expect(screen.getByLabelText('Time for 1st slot')).toBeEnabled();
    expect(screen.getByRole('group', { name: /Slots/ })).toHaveAccessibleDescription(
      /Private mode is locked on this device/,
    );
  });

  it('keeps names and notes editable while unlocked, and says they stay encrypted', () => {
    show('unlocked');

    expect(screen.getByLabelText('Name for 1st slot')).toBeEnabled();
    expect(screen.getByLabelText('Note for 1st slot')).toBeEnabled();
    expect(screen.getByRole('group', { name: /Slots/ })).toHaveAccessibleDescription(
      /Private mode keeps names and notes encrypted/,
    );
  });

  it('shows no Private mode hint and keeps the inputs open when it is off', () => {
    show('off');

    expect(screen.getByLabelText('Name for 1st slot')).toBeEnabled();
    expect(screen.getByRole('group', { name: /Slots/ })).not.toHaveAccessibleDescription(
      /Private mode/,
    );
  });
});
