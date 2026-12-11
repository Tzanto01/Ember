import { describe, expect, it } from 'vitest';
import type { Habit } from '@/lib/models';
import { habit } from '@/test/test-support';
import { habitPatch, habitToForm } from './habit-fields';

const sealed = { v: 1, iv: 'aXY=', ct: 'Y3Q=' } as unknown as NonNullable<Habit['pillSlotText']>;

const pills: Habit = {
  ...habit,
  picture: 'pills',
  timesPerDay: 2,
  reminderTimes: ['08:00', '20:00'],
  pillSlotText: sealed,
  pillSlots: [
    { name: 'Morning', note: 'With food', time: '08:00' },
    { name: '', note: '', time: '20:00' },
  ],
};

describe('habitPatch with sealed pill slot text', () => {
  it('removes the sealed text only when text this device could read is emptied', () => {
    const form = habitToForm(pills);
    const emptied = {
      ...form,
      pillSlots: form.pillSlots.map((slot) => ({ ...slot, name: '', note: '' })),
    };

    expect(habitPatch(pills, emptied, 'metric').pillSlotText).toBeNull();
  });

  it('leaves the sealed text alone when the slots were locked and blank and only a time changed', () => {
    const locked: Habit = {
      ...pills,
      pillSlots: pills.pillSlots!.map((slot) => ({ ...slot, name: '', note: '' })),
    };
    const form = habitToForm(locked);
    const retimed = {
      ...form,
      pillSlots: form.pillSlots.map((slot, i) => (i === 0 ? { ...slot, time: '09:00' } : slot)),
    };

    const patch = habitPatch(locked, retimed, 'metric');

    expect(patch.pillSlots).toBeDefined();
    expect('pillSlotText' in patch).toBe(false);
  });

  it('sends no removal for a partial edit that still holds text', () => {
    const form = habitToForm(pills);
    const renamed = {
      ...form,
      pillSlots: form.pillSlots.map((slot, i) => (i === 0 ? { ...slot, name: 'Breakfast' } : slot)),
    };

    const patch = habitPatch(pills, renamed, 'metric');

    expect(patch.pillSlots?.[0]?.name).toBe('Breakfast');
    expect('pillSlotText' in patch).toBe(false);
  });
});
