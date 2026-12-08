import { afterEach, describe, expect, test, vi } from 'vitest';
import { openRoutines, rememberRoutineOpen } from './theme';

afterEach(() => localStorage.clear());

describe('routines open on Today', () => {
  test('remembers and forgets each routine on its own, and drops the key once none is open', () => {
    rememberRoutineOpen('a', true);
    rememberRoutineOpen('b', true);
    rememberRoutineOpen('a', false);
    expect(openRoutines()).toEqual(new Set(['b']));

    rememberRoutineOpen('b', false);
    expect(localStorage.getItem('ember.openRoutines')).toBeNull();
  });

  test('reads a stored list with stray commas as its ids', () => {
    localStorage.setItem('ember.openRoutines', ',a,,b,');
    expect(openRoutines()).toEqual(new Set(['a', 'b']));
  });

  test('reads as none open when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(openRoutines()).toEqual(new Set());
  });
});
