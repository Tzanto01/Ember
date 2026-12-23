import { describe, expect, it } from 'vitest';
import { dayPhase } from './day-phase';

describe('dayPhase', () => {
  it.each([
    [0, 'night'],
    [4, 'night'],
    [5, 'dawn'],
    [8, 'dawn'],
    [9, 'day'],
    [15, 'day'],
    [16, 'dusk'],
    [20, 'dusk'],
    [21, 'night'],
    [23, 'night'],
  ] as const)('shows hour %i as %s', (hour, phase) => {
    expect(dayPhase(hour)).toBe(phase);
  });
});
