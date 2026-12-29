import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pillSlotText } from '@/components/habit-visuals/pictures/pill-slot-text';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { slotsOf } from '@/lib/day-slots';
import { pillSlots } from '@/lib/habit-visuals/progress';
import type { AnyHabit, DayEntry, Habit, LocalDateString, Routine } from '@/lib/models';
import { hideYesterday, yesterdayHidden } from '@/lib/theme';
import { openYesterday } from '@/lib/today-plan';
import { CheckButton } from './check-button';
import { rowNameClass } from './habit-row';
import { SectionToggle } from './section-toggle';

/** Up to this many habits show at once; a longer list starts folded, so yesterday never pushes today off the screen. */
const shownUnfolded = 3;

function YesterdayRow({
  habit,
  day,
  busy,
  onSetCount,
}: {
  habit: Habit;
  day: DayEntry;
  busy: boolean;
  onSetCount: (count: number) => void;
}) {
  const { t } = useTranslation();
  const target = habit.timesPerDay;
  const count = Math.min(day.count, target);
  const done = count >= target;
  const nextPill =
    habit.picture === 'pills' && target > 1
      ? pillSlots(habit, slotsOf(day)).find((slot) => !slot.taken)
      : undefined;
  return (
    <li className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className={rowNameClass}>{habit.name}</h3>
        {nextPill && (
          <p className="text-[0.875rem] text-muted-foreground [overflow-wrap:anywhere]">
            {t('habitVisuals.today.pills.progressNext', { slot: pillSlotText(nextPill.label) })}
          </p>
        )}
      </div>
      <CheckButton
        habitName={habit.name}
        day="yesterday"
        pressed={done}
        busy={busy}
        reward={null}
        onRewardEnd={() => undefined}
        onToggle={() => onSetCount(done ? target - 1 : count + 1)}
        count={count}
        target={target}
      />
    </li>
  );
}

/**
 * Today's "Still open from yesterday": the habits that were due on `date` and still wait for a check-in, each with its
 * own check button for that day. Pressing a done one takes back its last check-in. A habit checked in here stays until
 * Today is opened again; "Hide until tomorrow" puts the card away on this device. Renders nothing when nothing is open.
 */
export function YesterdayOpen({
  date,
  habits,
  routines,
  order,
  busy,
  onSetCount,
  onHidden,
}: {
  date: LocalDateString;
  habits: readonly AnyHabit[];
  routines: readonly Routine[] | null;
  order: readonly string[] | null;
  busy: ReadonlySet<string>;
  onSetCount: (habit: Habit, count: number) => void;
  onHidden: () => void;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const headingId = useId();
  const [hidden, setHidden] = useState(() => yesterdayHidden(date));
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<boolean | null>(null);
  const listed = hidden ? [] : openYesterday(habits, routines, order, date, touched);
  if (!listed.length) return null;
  const open = folded === null ? listed.length <= shownUnfolded : !folded;
  return (
    <section aria-labelledby={headingId}>
      <Card className="gap-3 py-3 md:py-3">
        <h2 id={headingId} className="text-[1.0625rem]">
          <SectionToggle open={open} controls={listId} onToggle={() => setFolded(open)}>
            {t('today.yesterday.heading')}
          </SectionToggle>
        </h2>
        <div id={listId} hidden={!open} className={open ? 'flex flex-col gap-3' : undefined}>
          <p className="text-[0.875rem] text-muted-foreground">{t('today.yesterday.body')}</p>
          <ul role="list" className="flex flex-col gap-3">
            {listed.map((habit) => (
              <YesterdayRow
                key={habit.id}
                habit={habit}
                day={habit.yesterday!}
                busy={busy.has(habit.id)}
                onSetCount={(count) => {
                  setTouched((ids) => new Set(ids).add(habit.id));
                  onSetCount(habit, count);
                }}
              />
            ))}
          </ul>
          <Button
            variant="ghost"
            className="self-start text-muted-foreground"
            onClick={() => {
              hideYesterday(date);
              setHidden(true);
              onHidden();
            }}
          >
            {t('today.yesterday.hide')}
          </Button>
        </div>
      </Card>
    </section>
  );
}
