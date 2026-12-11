import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearRoutineDraft,
  habitReturnPath,
  isRoutineFormPath,
  readRoutineDraft,
  routineFormReturn,
  saveRoutineDraft,
} from './routine-draft';

const id = '0192f3a4-5b6c-7d8e-9f01-23456789abcd';
const draft = { name: 'Morning', habitIds: [id], reminderTime: '07:30' };

describe('routine draft', () => {
  beforeEach(() => sessionStorage.clear());

  it('goes back only to the routine form', () => {
    expect(isRoutineFormPath('/routines/new')).toBe(true);
    expect(isRoutineFormPath(`/routines/${id}/edit`)).toBe(true);
    expect(isRoutineFormPath('/routines')).toBe(false);
    expect(isRoutineFormPath('/routines/7/edit')).toBe(false);
    expect(isRoutineFormPath(`/routines/${id}/edit/x`)).toBe(false);
    expect(isRoutineFormPath('//evil.example')).toBe(false);
    expect(habitReturnPath({ returnTo: 'https://evil.example/routines/new' })).toBeNull();
    expect(habitReturnPath({ returnTo: '/routines/new' })).toBe('/routines/new');
    expect(habitReturnPath(null)).toBeNull();
  });

  it('keeps a habit id from the router state only when it is a record id', () => {
    expect(routineFormReturn({ fromHabitForm: true, addedHabitId: id })).toEqual({
      fromHabitForm: true,
      addedHabitId: id,
    });
    expect(routineFormReturn({ fromHabitForm: true, addedHabitId: '<img>' })).toEqual({
      fromHabitForm: true,
    });
    expect(routineFormReturn({ addedHabitId: id })).toBeNull();
  });

  it('is read only by the form it was kept for, and only until cleared', () => {
    saveRoutineDraft('/routines/new', draft);

    expect(readRoutineDraft(`/routines/${id}/edit`)).toBeNull();
    expect(readRoutineDraft('/routines/new')).toEqual(draft);
    clearRoutineDraft();
    expect(readRoutineDraft('/routines/new')).toBeNull();
  });

  it('ignores a stored draft that is not shaped like one', () => {
    sessionStorage.setItem(
      'ember.routineDraft',
      JSON.stringify({ path: '/routines/new', name: 'x', habitIds: ['1'], reminderTime: '' }),
    );
    expect(readRoutineDraft('/routines/new')).toBeNull();
    sessionStorage.setItem('ember.routineDraft', '{');
    expect(readRoutineDraft('/routines/new')).toBeNull();
  });
});
