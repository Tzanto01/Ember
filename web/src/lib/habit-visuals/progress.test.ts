import { describe, expect, it } from 'vitest';
import { clampCount, holdChoices, nextCount, pillSlots, slotTap } from './progress';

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
        [0],
      ),
    ).toEqual([
      { index: 0, taken: true, label: { kind: 'time', time: '08:00' }, note: null },
      { index: 1, taken: false, label: { kind: 'time', time: '20:00' }, note: null },
    ]);
    expect(pillSlots({ timesPerDay: 3, pillSlots: [] }, []).map((slot) => slot.label)).toEqual([
      { kind: 'ordinal', position: 1 },
      { kind: 'ordinal', position: 2 },
      { kind: 'ordinal', position: 3 },
    ]);
  });

  it('labels a lone slot without a name or time as single, not as 1st', () => {
    expect(pillSlots({ timesPerDay: 1, pillSlots: [] }, []).map((slot) => slot.label)).toEqual([{ kind: 'single' }]);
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
        [],
      ).map((slot) => slot.label),
    ).toEqual([
      { kind: 'ordinal', position: 1 },
      { kind: 'time', time: '20:00' },
      { kind: 'ordinal', position: 3 },
    ]);
  });

  it('labels a named slot with its name and time before a time or ordinal alone and gives every slot its note', () => {
    const pillSlotsOf = [
      { name: 'Morning', note: 'Vitamin D, magnesium', time: '08:00' },
      { name: '', note: 'Iron', time: '13:00' },
      { name: '', note: '', time: '20:00' },
    ];
    expect(pillSlots({ timesPerDay: 3, pillSlots: pillSlotsOf }, [])).toEqual([
      {
        index: 0,
        taken: false,
        label: { kind: 'name', name: 'Morning', time: '08:00' },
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
        [0],
      ),
    ).toEqual([
      { index: 0, taken: true, label: { kind: 'ordinal', position: 1 }, note: null },
      {
        index: 1,
        taken: false,
        label: { kind: 'name', name: 'Bedtime', time: null },
        note: null,
      },
    ]);
  });

  it('shows the slots a day ticked, not the first ones', () => {
    expect(pillSlots({ timesPerDay: 3, pillSlots: [] }, [2]).map((slot) => slot.taken)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('keeps slots beyond times per day out of the pill box', () => {
    const slots = [
      { name: 'Morning', note: '' },
      { name: 'Noon', note: '' },
      { name: 'Bedtime', note: 'Zinc' },
    ];
    expect(
      pillSlots({ timesPerDay: 2, pillSlots: slots }, []).map((slot) => slot.label),
    ).toEqual([
      { kind: 'name', name: 'Morning', time: null },
      { kind: 'name', name: 'Noon', time: null },
    ]);
  });
});

describe('a tap on a pill slot', () => {
  it('takes only the next open slot', () => {
    expect(slotTap(0, [], 3)).toEqual({ kind: 'take', slots: [0] });
    expect(slotTap(1, [0], 3)).toEqual({ kind: 'take', slots: [0, 1] });
  });

  it('changes nothing on a later open slot, so Evening never ticks Morning', () => {
    expect(slotTap(2, [], 3)).toEqual({ kind: 'ahead', next: 0 });
    expect(slotTap(2, [0], 3)).toEqual({ kind: 'ahead', next: 1 });
  });

  it('takes back only the last taken slot and never clears the day from an earlier one', () => {
    expect(slotTap(1, [0, 1], 3)).toEqual({ kind: 'takeBack', slots: [0], slot: 1 });
    expect(slotTap(0, [0, 1], 3)).toEqual({ kind: 'earlier', last: 1 });
    expect(slotTap(2, [0, 1, 2], 3)).toEqual({ kind: 'takeBack', slots: [0, 1], slot: 2 });
  });

  it('takes the next open slot after the one that was ticked out of order by another app', () => {
    expect(slotTap(0, [1], 3)).toEqual({ kind: 'take', slots: [0, 1] });
    expect(slotTap(2, [1], 3)).toEqual({ kind: 'ahead', next: 0 });
  });
});
