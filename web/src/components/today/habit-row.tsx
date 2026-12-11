import {
  CalendarCheck,
  Flame,
  GripVertical,
  Leaf,
  Minus,
  Moon,
  NotebookPen,
  Pause,
  Pencil,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DayCell } from '@/components/day-cell';
import { HabitPictureControl } from '@/components/habit-visuals/pictures/habit-picture';
import type { PillChange } from '@/components/habit-visuals/pictures/shared';
import { habitCadence } from '@/components/habits/habit-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { reachedTarget } from '@/lib/device-store';
import { highlightRing } from '@/lib/guide/highlight';
import { formatDate } from '@/lib/local-date';
import type { Habit, LocalDateString } from '@/lib/models';
import { currentPeriod, isEveryWeek, periodWeeksOf } from '@/lib/periods';
import type { NotTodayReason } from '@/lib/today-plan';
import { cn } from '@/lib/utils';
import { TimerControl } from './timer-control';
import { CheckButton, checkButtonId } from './check-button';
import type { RewardKeyword } from './reward';
import { RollingNumber } from './rolling-number';

const shortDate: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };

export interface HabitRowProps {
  habit: Habit;
  busy: boolean;
  reward: RewardKeyword | null;
  onToggle: () => void;
  onRewardEnd: () => void;
  /** Takes one check-in off a multi-count habit; the row offers it once today has any. */
  onUndoOne?: () => void;
  /** Saves today's count from a tap on the habit's picture; without it the row shows no picture. */
  onSetCount?: (count: number) => void;
  /** Saves exactly the slots a pill box tap leaves ticked; without it the row saves the count they imply. */
  onSetSlots?: (slots: number[], change: PillChange) => void;
  /** `h4` when the row sits under a routine heading. */
  headingLevel?: 'h2' | 'h3' | 'h4';
  /** The account's `showStreaks`: false leaves the streak chip out. */
  showStreaks: boolean;
  /** Rings the card briefly, after a reminder tap opened Today on this habit. */
  highlight?: boolean;
  /** The row's "⋯" menu, next to Edit. */
  menu?: ReactNode;
  /** Today has a note on this habit: a small note mark ends the meta line. */
  noted?: boolean;
  /** Under Not for today: why the habit is there, which the meta line says whatever the day's state. */
  notToday?: NotTodayReason;
  /** With `doneForPeriod`: the first day of the next period, which an every-few-weeks or monthly habit names. */
  backOn?: LocalDateString;
  /** Shows the grip while a row of its list is being moved. */
  grip?: boolean;
  /** Under Not for today: a paused habit still gets its check button (keeping the paused line). */
  checkInPaused?: boolean;
  /** Says what a tap on the row's timer did, for the page's live region. */
  onAnnounce?: (message: string) => void;
  /** Its Today order key, for hold-and-drag (`useReorder`). */
  reorderKey?: string;
  /** Class for the `<li>`, for example the lifted look while it is moved. */
  className?: string;
}

/** The DOM id of a habit's Today row. */
export const habitRowId = (habitId: string) => `habit-row-${habitId}`;

/**
 * The look of a done Today card (habit or routine): a faint done tint and a straight accent bar on its leading edge, kept
 * clear of the rounded corners. The card does not clip, so the check button's glow reward can reach past it.
 */
export const doneCardClass =
  'bg-[color-mix(in_oklch,var(--done)_8%,var(--card))] after:pointer-events-none after:absolute after:top-[var(--radius-xl)] after:bottom-[var(--radius-xl)] after:left-0 after:w-[3px] after:rounded-e-full after:bg-done';

/** The small note icon on a Today card whose habit has a note today, named for screen readers. */
export function NoteMark() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center">
      <NotebookPen aria-hidden className="size-[14px] shrink-0" />
      <span className="sr-only">{t('today.noted')}</span>
    </span>
  );
}

function Progress({
  habit,
  roll,
  showStreaks,
}: {
  habit: Habit;
  roll: boolean;
  showStreaks: boolean;
}) {
  const { t } = useTranslation();
  const period = currentPeriod(habit);
  if (period) {
    const weeks = periodWeeksOf(habit);
    return (
      <span className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="inline-flex gap-1">
          {Array.from({ length: period.target }, (_, i) => (
            <DayCell key={i} state={i < period.done ? 'done' : 'notdone'} size="pip" />
          ))}
        </span>
        <span>
          <Trans
            t={t}
            i18nKey={
              habit.frequency === 'monthly'
                ? 'today.monthDone'
                : weeks
                  ? 'today.weeksDone'
                  : 'today.weekDone'
            }
            values={{ done: period.done, target: period.target, weeks }}
            components={{ num: <RollingNumber value={period.done} roll={roll} /> }}
          />
        </span>
      </span>
    );
  }
  const streak = showStreaks ? (habit.stats.streak ?? 0) : 0;
  if (streak === 0) return <span>{habitCadence(habit)}</span>;
  return (
    <Badge>
      <Flame aria-hidden />
      <span className="inline-flex">
        <Trans
          t={t}
          i18nKey="today.streak"
          count={streak}
          components={{ num: <RollingNumber value={streak} roll={roll} /> }}
        />
      </span>
    </Badge>
  );
}

/**
 * One Today habit card in two rows: the name with the Edit icon link and menu across the top, then the meta line beside
 * the CheckButton (or a static day slot when not checkable), with the {@link TimerControl} and the habit's
 * {@link HabitPictureControl} under them or, from `sm`, between the meta line and the check button. Multi-count habits
 * show "2 of 3 today" and a "take one off" button once started (its slot is kept before that); a rest day and a today
 * the user marked not done say so, a low day reads "Resting" with a moon until the habit is done, and a Not for today
 * row always says why it is there. A note mark ends the meta line when today has a note.
 */
export function HabitRow({
  habit,
  busy,
  reward,
  onToggle,
  onRewardEnd,
  onUndoOne,
  onSetCount,
  onSetSlots,
  headingLevel: Heading = 'h2',
  showStreaks,
  highlight = false,
  menu,
  noted = false,
  notToday,
  backOn,
  grip = false,
  onAnnounce,
  reorderKey,
  className,
  checkInPaused = false,
}: HabitRowProps) {
  const { t } = useTranslation();
  const state = habit.today.state;
  const paused = state === 'paused' || habit.pausedToday;
  const notStarted = !paused && state === 'beforestart';
  const checkable = (!paused || checkInPaused) && !notStarted;
  const done = checkable && reachedTarget(habit);
  const roll = reward !== null;
  const target = habit.timesPerDay;
  const count = Math.min(habit.today.count, target);
  const multi = checkable && target > 1;

  let meta: ReactNode;
  if (notToday === 'paused' || (!notToday && paused)) {
    meta = (
      <span className="inline-flex items-start gap-1.5">
        <Pause aria-hidden className="mt-[3px] size-[14px] shrink-0" />
        {habit.pausedUntil
          ? t('today.pausedUntil', { date: formatDate(habit.pausedUntil, shortDate) })
          : t('today.paused')}
      </span>
    );
  } else if (notToday === 'notStarted' || (!notToday && notStarted)) {
    meta = <span>{t('today.starts', { date: formatDate(habit.startDate, shortDate) })}</span>;
  } else if (notToday === 'doneForPeriod') {
    meta = (
      <span className="inline-flex items-start gap-1.5">
        <CalendarCheck aria-hidden className="mt-[3px] size-[14px] shrink-0" />
        {backOn && !isEveryWeek(habit)
          ? t('today.doneForPeriod', { date: formatDate(backOn, shortDate) })
          : t('today.doneForWeek')}
      </span>
    );
  } else if (notToday === 'restDay' || state === 'offday') {
    meta = (
      <span className="inline-flex items-start gap-1.5">
        <Leaf aria-hidden className="mt-[3px] size-[14px] shrink-0" />
        {t(
          notToday === 'restDay' && habit.today.count > 0
            ? 'today.restDayCheckedIn'
            : 'today.restDay',
        )}
      </span>
    );
  } else if (state === 'lowday') {
    meta = (
      <span className="inline-flex items-start gap-1.5">
        <Moon aria-hidden className="mt-[3px] size-[14px] shrink-0" />
        {t(done ? 'today.doneToday' : 'today.lowDayRow')}
      </span>
    );
  } else {
    meta = (
      <>
        {done ? (
          <span>{t('today.doneToday')}</span>
        ) : habit.today.skipped ? (
          <span>{t('today.markedNotDone')}</span>
        ) : (
          multi &&
          count > 0 && (
            <span className="font-medium text-foreground">
              {t('today.countToday', { n: count, target })}
            </span>
          )
        )}
        <Progress habit={habit} roll={roll} showStreaks={showStreaks} />
      </>
    );
  }

  return (
    <li id={habitRowId(habit.id)} data-reorder-key={reorderKey} className={className}>
      <Card
        className={cn(
          'relative isolate grid grid-cols-[minmax(0,1fr)_56px] items-center gap-x-3 gap-y-0 py-3 sm:has-[[data-timer]]:grid-cols-[minmax(0,1fr)_auto_56px] sm:has-[[data-picture-beside]]:grid-cols-[minmax(0,1fr)_auto_56px] md:py-3',
          done && doneCardClass,
          reward === 'fill' && 'ember-row-fill',
          highlight && highlightRing,
          'motion-safe:transition-shadow motion-safe:duration-300',
        )}
      >
        {grip && (
          <GripVertical
            aria-hidden
            className="absolute top-1/2 left-1 size-[16px] -translate-y-1/2 text-muted-foreground"
          />
        )}
        <div className="col-span-full flex items-center gap-2">
          <Heading className="min-w-0 flex-1 text-[1.125rem] leading-[1.2] break-words">
            {habit.name}
          </Heading>
          <div className="flex shrink-0">
            {multi &&
              onUndoOne &&
              (count > 0 ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground"
                  aria-label={t('today.undoOne', { name: habit.name })}
                  aria-disabled={busy || undefined}
                  onClick={onUndoOne}
                >
                  <Minus aria-hidden />
                </Button>
              ) : (
                <span aria-hidden="true" className="size-[44px]" />
              ))}
            <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
              <Link
                to={`/habits/${habit.id}/edit`}
                aria-label={t('today.edit', { name: habit.name })}
              >
                <Pencil aria-hidden />
              </Link>
            </Button>
            {menu}
          </div>
        </div>
        <p className="flex min-h-[26px] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.875rem] text-muted-foreground [overflow-wrap:anywhere]">
          {meta}
          {noted && <NoteMark />}
        </p>
        {checkable ? (
          <CheckButton
            id={checkButtonId(habit.id)}
            habitName={habit.name}
            pressed={done}
            busy={busy}
            reward={reward}
            onToggle={onToggle}
            onRewardEnd={onRewardEnd}
            count={count}
            target={multi ? target : 1}
          />
        ) : (
          <DayCell state={paused ? 'paused' : 'beforestart'} size="slot" />
        )}
        <TimerControl habit={habit} startable={!paused && !notStarted} onAnnounce={onAnnounce} />
        {onSetCount && (
          <HabitPictureControl
            habit={habit}
            busy={busy}
            onSetCount={onSetCount}
            onSetSlots={onSetSlots}
          />
        )}
      </Card>
    </li>
  );
}
