import type { ComponentType } from 'react';
import { useReduceMotion } from '@/components/moment/use-reduce-motion';
import { slotsOf } from '@/lib/day-slots';
import { clampCount } from '@/lib/habit-visuals/progress';
import type { Habit, HabitPicture } from '@/lib/models';
import { cn } from '@/lib/utils';
import { Bottle } from './bottle';
import { Kindling } from './kindling';
import { Pills } from './pills';
import type { PictureProps, PillChange } from './shared';
import { Shelf } from './shelf';
import { Trail } from './trail';

const pictures: Record<HabitPicture, ComponentType<PictureProps>> = {
  bottle: Bottle,
  pills: Pills,
  kindling: Kindling,
  shelf: Shelf,
  trail: Trail,
};

/** Whether Today shows the habit's picture: it has one, and it is neither paused nor before its start. */
export function showsPicture(habit: Habit): boolean {
  const state = habit.today.state;
  return !!habit.picture && !habit.pausedToday && state !== 'paused' && state !== 'beforestart';
}

/**
 * A habit's picture on its Today row, or nothing when {@link showsPicture} says no. It sits under the row and, from
 * `sm`, before its menu unless the row also has a timer or it is the pill box, which always takes the full row
 * width. Taps ask `onSetCount` for an absolute count.
 */
export function HabitPictureControl({
  habit,
  busy,
  onSetCount,
  onSetSlots,
}: {
  habit: Habit;
  busy: boolean;
  onSetCount: (count: number) => void;
  /** Saves exactly these slots; without it a slot change saves the count it implies. */
  onSetSlots?: (slots: number[], change: PillChange) => void;
}) {
  const animate = !useReduceMotion();
  const Picture = habit.picture && pictures[habit.picture];
  if (!showsPicture(habit) || !Picture) return null;
  const beside = habit.timerMinutes == null && habit.picture !== 'pills';
  const small = habit.picture === 'bottle' || habit.picture === 'kindling' || habit.timesPerDay <= 2;
  const count =
    habit.today.state === 'done'
      ? habit.timesPerDay
      : clampCount(habit.today.count, habit.timesPerDay);
  return (
    <div
      data-picture={habit.picture}
      data-picture-beside={beside ? (small ? 'small' : '') : undefined}
      className={cn(
        'col-span-full flex min-w-0 pt-2',
        beside &&
          'sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:max-w-[18rem] sm:justify-end sm:pt-0',
      )}
    >
      <Picture
        habit={habit}
        count={count}
        slots={slotsOf({ count, slots: habit.today.slots })}
        busy={busy}
        onSetCount={onSetCount}
        onSetSlots={onSetSlots ?? ((slots) => onSetCount(slots.length))}
        animate={animate}
      />
    </div>
  );
}
