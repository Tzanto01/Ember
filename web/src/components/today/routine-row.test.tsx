import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Habit } from '@/lib/models';
import { habit } from '@/test/test-support';
import { RoutineRow } from './routine-row';

const lowDay = (id: string, done: boolean): Habit => ({
  ...habit,
  id,
  today: { ...habit.today, state: 'lowday', completed: done ? true : null, count: done ? 1 : 0 },
});

function show(habits: Habit[]) {
  render(
    <MemoryRouter>
      <RoutineRow
        routineId="r1"
        name="Morning"
        title="Morning routine"
        habits={habits}
        date={habit.today.date}
        lowDay
        open={false}
        onToggle={() => {}}
        controls="routine-habits-r1"
        menu={null}
      />
    </MemoryRouter>,
  );
  return screen.getByRole('button', { name: 'Morning' });
}

describe('RoutineRow on a low day', () => {
  it('reads as done once every member is done', () => {
    expect(show([lowDay('a', true), lowDay('b', true)])).toHaveAccessibleDescription('Done today');
  });

  it('keeps resting while a member is still open', () => {
    expect(show([lowDay('a', true), lowDay('b', false)])).toHaveAccessibleDescription('Resting');
  });
});
