import { describe, expect, it } from 'vitest';
import { clampCount, holdChoices, nextCount, pillSlots, slotTapCount } from './progress';

describe('picture taps', () => {
  it('adds one check-in per tap and does nothing once full', () => {
    expect(nextCount(4, 8)).toBe(5);
    expect(nextCount(8, 8)).toBeNull();
  });

  it('clamps a stale count to the times per day before it is sent', () => {
    expect(clampCount(5, 3)).toBe(3);
    expect(clampCount(-1, 3)).toBe(0);
    expect(nextCount(9, 3)).toBeNull();
  });

  it('offers only the hold choices that fit what is left', () => {
    expect(holdChoices(6, 8)).toEqual([1, 2]);
    expect(holdChoices(8, 8)).toEqual([]);
  });
});

describe('pill box', () => {
  it('labels each slot with its own time, else with its ordinal', () => {
    expect(
      pillSlots(
        {
          timesPerDay: 2,
          pillSlots: [
            { name: '', note: '', time: '08:00' },
            { name: '', note: '', time: '20:00' },
          ],
        },
        1,
      ),
    ).toEqual([
      { index: 0, taken: true, label: { kind: 'time', time: '08:00' }, note: null },
      { index: 1, taken: false, label: { kind: 'time', time: '20:00' }, note: null },
    ]);
    expect(pillSlots({ timesPerDay: 3, pillSlots: [] }, 0).map((slot) => slot.label)).toEqual([
      { kind: 'ordinal', position: 1 },
      { kind: 'ordinal', position: 2 },
      { kind: 'ordinal', position: 3 },
    ]);
  });

  it('labels three slots with one time on the 2nd by ordinal, then that time, then ordinal', () => {
    expect(
      pillSlots(
        {
          timesPerDay: 3,
          pillSlots: [
            { name: '', note: '', time: null },
            { name: '', note: '', time: '20:00' },
          ],
        },
        0,
      ).map((slot) => slot.label),
    ).toEqual([
      { kind: 'ordinal', position: 1 },
      { kind: 'time', time: '20:00' },
      { kind: 'ordinal', position: 3 },
    ]);
  });

  it('labels a named slot with its name before its time or ordinal and gives every slot its note', () => {
    const pillSlotsOf = [
      { name: 'Morning', note: 'Vitamin D, magnesium', time: '08:00' },
      { name: '', note: 'Iron', time: '13:00' },
      { name: '', note: '', time: '20:00' },
    ];
    expect(pillSlots({ timesPerDay: 3, pillSlots: pillSlotsOf }, 0)).toEqual([
      {
        index: 0,
        taken: false,
        label: { kind: 'name', name: 'Morning' },
        note: 'Vitamin D, magnesium',
      },
      { index: 1, taken: false, label: { kind: 'time', time: '13:00' }, note: 'Iron' },
      { index: 2, taken: false, label: { kind: 'time', time: '20:00' }, note: null },
    ]);
    expect(
      pillSlots(
        {
          timesPerDay: 2,
          pillSlots: [
            { name: '', note: '' },
            { name: 'Bedtime', note: '' },
          ],
        },
        1,
      ),
    ).toEqual([
      { index: 0, taken: true, label: { kind: 'ordinal', position: 1 }, note: null },
      { index: 1, taken: false, label: { kind: 'name', name: 'Bedtime' }, note: null },
    ]);
  });

  it('keeps slots beyond times per day out of the pill box', () => {
    const slots = [
      { name: 'Morning', note: '' },
      { name: 'Noon', note: '' },
      { name: 'Bedtime', note: 'Zinc' },
    ];
    expect(
      pillSlots({ timesPerDay: 2, pillSlots: slots }, 0).map(
        (slot) => slot.label,
      ),
    ).toEqual([
      { kind: 'name', name: 'Morning' },
      { kind: 'name', name: 'Noon' },
    ]);
  });

  it('fills the next open slot on an open slot and undoes back to a taken slot', () => {
    expect(slotTapCount(2, 1, 3)).toBe(2);
    expect(slotTapCount(0, 2, 3)).toBe(0);
    expect(slotTapCount(1, 2, 3)).toBe(1);
  });
});
