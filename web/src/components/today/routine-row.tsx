import { Moon, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DayCell } from '@/components/day-cell';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import type { Habit, LocalDateString } from '@/lib/models';
import { reachedTarget } from '@/lib/device-store';
import { memberSettled, scheduledOn } from '@/lib/native/reminder-plan';
import { cn } from '@/lib/utils';
import { CardDisclosureChevron, CardDisclosureName, cardDisclosureClass } from './card-disclosure';
import { doneCardClass } from './habit-row';

export interface RoutineRowProps {
  routineId: string;
  name: string;
  /** "{name} routine", for the Edit link's label. */
  title: string;
  /** The members For today lists, in routine order. */
  habits: readonly Habit[];
  date: LocalDateString;
  lowDay: boolean;
  open: boolean;
  onToggle: () => void;
  /** The id of the list of members this row opens. */
  controls: string;
  /** The row's "⋯" menu, next to Edit. */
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
 * on a low day the moon with Resting until every member is done, skipped or not due, then Done today, with Edit and the
 * menu.
 */
export function RoutineRow({
  routineId,
  name,
  title,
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
          {habits.map((habit) => (
            <DayCell
              key={habit.id}
              state={memberSettled(habit, date) ? 'done' : 'notdone'}
              size="pip"
            />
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
      <div className="col-span-full flex items-center gap-2">
        <h3
          id={routineHeadingId(routineId)}
          className="min-w-0 flex-1 text-[1.125rem] leading-[1.2] break-words"
        >
          <CardDisclosureName
            open={open}
            controls={controls}
            describedBy={progressId}
            onToggle={onToggle}
          >
            {name}
          </CardDisclosureName>
        </h3>
        <div className="relative z-10 flex shrink-0">
          <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
            <Link
              to={`/routines/${routineId}/edit`}
              aria-label={t('today.edit', { name: title })}
            >
              <Pencil aria-hidden />
            </Link>
          </Button>
          {menu}
        </div>
      </div>
      <p
        id={progressId}
        className="flex min-h-[26px] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.875rem] text-muted-foreground [overflow-wrap:anywhere]"
      >
        {meta}
      </p>
      <CardDisclosureChevron open={open} />
    </Card>
  );
}
