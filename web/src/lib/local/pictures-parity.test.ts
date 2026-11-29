import { describe, expect, it } from 'vitest';
import fixture from '../../../../docs/contracts/fixtures/pictures-v1.json';
import type { HabitKind } from '../models';
import { defaultPortions, normalizePillSlots, pictureError, pillSlotsError } from './picture-rules';

describe('client picture rules match the shared pictures fixture', () => {
  it('gives each picture the shared default portion', () => {
    expect(defaultPortions).toEqual(fixture.defaults);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const error = pictureError(c.kind as HabitKind, c.picture, c.portionAmount, c.portionUnit);

    expect(error).toEqual(c.valid ? null : { field: c.field, message: c.message });
  });
});

describe('client pill slot rules match the shared pictures fixture', () => {
  it.each(fixture.pillSlotCases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const stored = normalizePillSlots(c.pillSlots);

    expect(stored).not.toBeNull();
    expect(pillSlotsError(c.picture, stored!)).toEqual(
      c.valid ? null : { field: c.field, message: c.message },
    );
    if (c.valid) expect(stored).toEqual(c.stored);
  });

  it('rejects a value that is not a list of slot objects with text fields', () => {
    for (const value of [
      'Morning',
      ['Morning'],
      [{ name: 3, note: '' }],
      [[]],
      { name: 'Morning' },
    ])
      expect(normalizePillSlots(value)).toBeNull();
  });
});
