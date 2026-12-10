import { describe, expect, it } from 'vitest';
import {
  choosePicture,
  fitPillSlotTimes,
  type PictureFieldState,
  pillSlotsToSend,
  plainPicture,
} from './picture-form';

const form = (change: Partial<PictureFieldState> = {}): PictureFieldState => ({
  ...plainPicture,
  frequency: 'daily',
  timesPerDay: 3,
  reminderTimes: [''],
  ...change,
});

describe('pill box slot times on the form', () => {
  it('keeps both times of a slot gap when check-ins go down, moving them up as the server does', () => {
    const fitted = fitPillSlotTimes(
      form({
        timesPerDay: 2,
        pillSlots: [
          { name: 'Wake', note: '', time: null },
          { name: '', note: '', time: '08:00' },
          { name: 'Bedtime', note: '', time: '20:00' },
        ],
      }),
    );

    expect(fitted.pillSlots).toEqual([
      { name: 'Wake', note: '', time: '08:00' },
      { name: '', note: '', time: '20:00' },
      { name: 'Bedtime', note: '' },
    ]);
  });

  it('sends every check-in row with a time key and drops empty rows past them', () => {
    expect(
      pillSlotsToSend(
        form({
          timesPerDay: 2,
          pillSlots: [
            { name: ' Morning ', note: '', time: '08:00' },
            { name: '', note: '', time: null },
            { name: 'Bedtime', note: '' },
            { name: '', note: '' },
          ],
        }),
      ),
    ).toEqual([
      { name: 'Morning', note: '', time: '08:00' },
      { name: '', note: '', time: null },
      { name: 'Bedtime', note: '', time: null },
    ]);
  });

  it('leaves one empty reminder row when a pill box without times is switched off', () => {
    const off = choosePicture(
      form({ picture: 'pills', pillSlots: [{ name: 'Morning', note: '', time: null }] }),
      null,
      'metric',
    );

    expect(off.reminderTimes).toEqual(['']);
    expect(off.pillSlots).toEqual([{ name: 'Morning', note: '', time: null }]);
  });
});
