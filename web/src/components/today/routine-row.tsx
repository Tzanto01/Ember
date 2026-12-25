import { Moon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DayCell } from '@/components/day-cell';
import { Card } from '@/components/ui/card';
import type { Habit, LocalDateString } from '@/lib/models';
import { reachedTarget } from '@/lib/device-store';
import { memberSettled, scheduledOn } from '@/lib/native/reminder-plan';
import { cn } from '@/lib/utils';
import { CardDisclosureChevron, CardDisclosureName, cardDisclosureClass } from './card-disclosure';
import { doneCardClass, rowNameClass } from './habit-row';

export interface RoutineRowProps {
  routineId: string;
  name: string;
  /** The members For today lists, in routine order. */
  habits: readonly Habit[];
  date: LocalDateString;
  lowDay: boolean;
  open: boolean;
  onToggle: () => void;
  /** The id of the list of members this row opens. */
  controls: string;
  /** The row's "⋯" menu. */
  menu: ReactNode;
}

/** The DOM id of a routine's heading on Today, which also names its region. */
export const routineHeadingId = (routineId: string) => `routine-${routineId}`;

/**
 * A low day hides whether a member was done (its state is the low day), so read the day itself: done, skipped or not
 * due that day.
 */
function memberSettledOnLowDay(habit: Habit, date: LocalDateString): boolean {
  if (habit.today.date !== date || habit.today.state !== 'lowday')
    return memberSettled(habit, date);
  return reachedTarget(habit) || habit.today.skipped || !scheduledOn(habit, date);
}

/**
 * A routine's row on Today: its name as a disclosure button over the whole card, the members settled out of those for
 * today (as `HabitRules.IsRoutineDone` counts them, so skipped and not due members count), Done today once all are, or
 * on a low day the moon with Resting until every member is done, skipped or not due, then Done today, with its menu.
 * The pips fill from the front, whichever members are settled.
 */
export function RoutineRow({
  routineId,
  name,
  habits,
  date,
  lowDay,
  open,
  onToggle,
  controls,
  menu,
}: RoutineRowProps) {
  const { t } = useTranslation();
  const settled = habits.filter((habit) => memberSettled(habit, date)).length;
  const total = habits.length;
  const done = lowDay
    ? habits.every((habit) => memberSettledOnLowDay(habit, date))
    : settled === total;
  const progressId = `routine-progress-${routineId}`;

  let meta: ReactNode;
  if (lowDay) {
    meta = (
      <span className="inline-flex items-start gap-1.5">
        <Moon aria-hidden className="mt-[3px] size-[14px] shrink-0" />
        {t(done ? 'today.doneToday' : 'today.lowDayRow')}
      </span>
    );
  } else if (done) {
    meta = <span>{t('today.doneToday')}</span>;
  } else {
    meta = (
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="inline-flex gap-1">
          {habits.map((habit, i) => (
            <DayCell key={habit.id} state={i < settled ? 'done' : 'notdone'} size="pip" />
          ))}
        </span>
        <span aria-hidden="true" className="font-medium text-foreground tabular-nums">
          {t('today.routine.progress', { done: settled, total })}
        </span>
        <span className="sr-only">
          {t('today.routine.progressSpoken', { done: settled, total })}
        </span>
      </span>
    );
  }

  return (
    <Card className={cn(cardDisclosureClass, done && doneCardClass)}>
      <h3 id={routineHeadingId(routineId)} className={rowNameClass}>
        <CardDisclosureName
          open={open}
          controls={controls}
          describedBy={progressId}
          onToggle={onToggle}
        >
          {name}
        </CardDisclosureName>
      </h3>
      <div className="relative z-10 col-start-2 row-span-2 row-start-1">{menu}</div>
      <p
        id={progressId}
        className="flex min-h-[24px] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.875rem] text-muted-foreground [overflow-wrap:anywhere]"
      >
        {meta}
      </p>
      <CardDisclosureChevron open={open} />
    </Card>
  );
}
