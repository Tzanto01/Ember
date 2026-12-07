import { describe, expect, it } from 'vitest';
import { fireState, type FireState } from './fire-state';

describe('fireState', () => {
  const rows: [string, { count: number; lowDay: boolean; allDone: boolean }, FireState][] = [
    [
      'nothing checked in on an ordinary day',
      { count: 0, lowDay: false, allDone: false },
      'embers',
    ],
    ['nothing checked in on a low day', { count: 0, lowDay: true, allDone: false }, 'banked'],
    ['some checked in', { count: 2, lowDay: false, allDone: false }, 'kindled'],
    ['everything due is done', { count: 3, lowDay: false, allDone: true }, 'full'],
    ['some checked in on a low day', { count: 2, lowDay: true, allDone: false }, 'kindled'],
    ['everything done on a low day', { count: 2, lowDay: true, allDone: true }, 'full'],
  ];

  it.each(rows)('shows %s as %s', (_name, input, expected) => {
    expect(fireState(input)).toBe(expected);
  });
});
