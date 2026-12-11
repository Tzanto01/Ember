import { describe, expect, it } from 'vitest';
import fixture from '../../../docs/contracts/fixtures/day-slots-v1.json';
import { resizeSlots, slotsOf, validSlots } from './day-slots';

describe('client slot rules match the shared day slots fixture', () => {
  it.each(fixture.resizeCases.map((c) => [c.name, c] as const))('resize: %s', (_name, c) => {
    expect(resizeSlots(c.slots, c.count, c.timesPerDay)).toEqual(c.expected);
  });

  it.each(fixture.readCases.map((c) => [c.name, c] as const))('read: %s', (_name, c) => {
    expect(slotsOf({ count: c.count, slots: c.slots })).toEqual(c.expected);
  });

  it.each(fixture.validCases.map((c) => [c.name, c] as const))('valid: %s', (_name, c) => {
    expect(validSlots(c.slots, c.timesPerDay)).toBe(c.valid);
  });
});
