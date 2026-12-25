import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayPhase, useDayPhase } from './day-phase';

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

describe('useDayPhase', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('turns every scene on the page at once, also one that came later', () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 10, 15, 58, 30) });
    const header = renderHook(() => useDayPhase());
    act(() => void vi.advanceTimersByTime(40_000));
    const page = renderHook(() => useDayPhase());
    expect(header.result.current).toBe('day');

    for (let step = 0; step < 8; step++) {
      act(() => void vi.advanceTimersByTime(10_000));
      header.rerender();
      expect(page.result.current).toBe(header.result.current);
    }
    expect(page.result.current).toBe('dusk');
  });
});
