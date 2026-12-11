import { Minus, Moon, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { type Ref, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useReduceMotion } from '@/components/moment/use-reduce-motion';
import { Spinner } from '@/components/spinner';
import { themeSeconds } from '@/components/today/reward';
import { Button } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { type CalendarDay, dayLabel } from '@/lib/calendar';
import { formatDate } from '@/lib/local-date';
import type { LocalDateString } from '@/lib/models';
import { cn } from '@/lib/utils';

/** What the day panel can do with the open day. */
export type DayAction = 'done' | 'notdone' | 'clear';

export interface DayPanelProps {
  day: CalendarDay;
  /** The habit the day belongs to, named above the date. */
  habitName: string;
  busy: boolean;
  problem: string | null;
  onEdit: (action: DayAction) => void;
  /** The habit's check-ins a day; above 1 the panel adds a stepper that calls `onSetCount`. */
  timesPerDay?: number;
  onSetCount?: (count: number) => void;
  onToggleLowDay: () => void;
  onClose: () => void;
  className?: string;
}

const longDate: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' };

/** `h3#day-panel-heading` of a History day panel: the habit's name over the long date, read as "Walk, Wednesday 4 November". */
export function DayPanelHeading({
  ref,
  habitName,
  date,
}: {
  ref: Ref<HTMLHeadingElement>;
  habitName: string;
  date: LocalDateString;
}) {
  return (
    <h3 id="day-panel-heading" ref={ref} tabIndex={-1} className="focus:outline-none">
      <span className="block text-[0.875rem] font-medium leading-snug text-muted-foreground [overflow-wrap:anywhere]">
        {habitName}
        <span className="sr-only">,</span>
      </span>{' '}
      <span className="block text-[1.125rem] leading-snug">{formatDate(date, longDate)}</span>
    </h3>
  );
}

/**
 * `section#day-panel` for the open History day: the habit's name and the long date as heading (focused on open), state
 * text, a check-in stepper for multi-count habits, Done / Not done / Clear (pressed for what the day holds), the
 * low-day switch, busy and error states, and Close. Not done on a day with check-ins asks first, since it clears them;
 * Escape there keeps them, anywhere else it closes the panel.
 */
export function DayPanel({
  day,
  habitName,
  busy,
  problem,
  onEdit,
  timesPerDay = 1,
  onSetCount,
  onToggleLowDay,
  onClose,
  className,
}: DayPanelProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const notDone = useRef<HTMLButtonElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const reduce = useReduceMotion();
  const [askingFor, setAskingFor] = useState<string | null>(null);
  if (askingFor !== null && askingFor !== day.date) setAskingFor(null);
  const asking = askingFor === day.date && day.count > 0;
  const text = dayLabel(day, timesPerDay);
  const count = Math.min(day.count, timesPerDay);
  const nothingRecorded = day.completed === null && !day.skipped && day.count === 0;
  const step = (next: number) => {
    if (!busy && next >= 0 && next <= timesPerDay) onSetCount?.(next);
  };

  useEffect(() => {
    heading.current?.focus();
  }, [day.date]);

  function edit(action: DayAction) {
    setAskingFor(null);
    onEdit(action);
  }

  function markNotDone() {
    if (busy) return;
    if (asking) keep.current?.focus();
    else if (day.count > 0) {
      flushSync(() => setAskingFor(day.date));
      keep.current?.focus();
    } else edit('notdone');
  }

  function keepCheckIns() {
    flushSync(() => setAskingFor(null));
    notDone.current?.focus();
  }

  function confirmNotDone() {
    if (busy) return;
    keepCheckIns();
    onEdit('notdone');
  }

  return (
    <motion.section
      id="day-panel"
      aria-labelledby="day-panel-heading"
      className={cn(cardVariants(), className)}
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduce ? 0 : themeSeconds('--ember-dur', 0.22) }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div className="flex flex-col gap-1">
        <DayPanelHeading ref={heading} habitName={habitName} date={day.date} />
        <p className="text-muted-foreground">{text.charAt(0).toUpperCase() + text.slice(1)}</p>
      </div>
      {timesPerDay > 1 && onSetCount && (
        <div className="flex flex-col gap-2">
          <p id="day-count-label" className="font-medium">
            {t('day.checkIns')}
          </p>
          <div role="group" aria-labelledby="day-count-label" className="flex items-center gap-3">
            <Button
              variant="secondary"
              size="icon"
              aria-label={t('day.fewer')}
              aria-disabled={busy || count <= 0 || undefined}
              onClick={() => step(count - 1)}
            >
              <Minus aria-hidden />
            </Button>
            <span className="min-w-[4.5rem] text-center text-[1.125rem] font-semibold tabular-nums">
              {t('day.count', { count, total: timesPerDay })}
            </span>
            <Button
              variant="secondary"
              size="icon"
              aria-label={t('day.more')}
              aria-disabled={busy || count >= timesPerDay || undefined}
              onClick={() => step(count + 1)}
            >
              <Plus aria-hidden />
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            aria-pressed={day.completed === true}
            aria-disabled={busy || undefined}
            onClick={() => edit('done')}
          >
            {t('day.done')}
          </Button>
          <Button
            ref={notDone}
            variant="secondary"
            aria-pressed={day.skipped || day.completed === false}
            aria-disabled={busy || undefined}
            aria-describedby="day-panel-choices"
            onClick={markNotDone}
          >
            {t('day.notDone')}
          </Button>
          <Button
            variant="secondary"
            aria-pressed={nothingRecorded}
            aria-disabled={busy || undefined}
            aria-describedby="day-panel-choices"
            onClick={() => edit('clear')}
          >
            {t('day.clear')}
          </Button>
        </div>
        {asking && (
          <div
            role="group"
            aria-labelledby="day-confirm-question"
            aria-describedby="day-confirm-text"
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              keepCheckIns();
            }}
            className="flex flex-col gap-3 rounded-lg border border-border p-4"
          >
            <p id="day-confirm-question" className="font-semibold">
              {t('day.confirmQuestion')}
            </p>
            <p id="day-confirm-text">{t('day.confirmText', { count: day.count })}</p>
            <div className="flex flex-wrap gap-3">
              <Button ref={keep} type="button" onClick={keepCheckIns}>
                {t('day.confirmKeep', { count: day.count })}
              </Button>
              <Button type="button" variant="secondary" aria-disabled={busy || undefined} onClick={confirmNotDone}>
                {t('day.confirmProceed')}
              </Button>
            </div>
          </div>
        )}
        <p id="day-panel-choices" className="text-[0.875rem] text-muted-foreground">
          {t('day.choices')}
        </p>
      </div>
      <div className="flex flex-col items-start gap-1">
        <Button variant="ghost" aria-disabled={busy || undefined} onClick={onToggleLowDay}>
          <Moon aria-hidden />
          {day.lowDay ? t('day.lowDayOff') : t('day.lowDayOn')}
        </Button>
        <p className="text-[0.875rem] text-muted-foreground">{t('day.lowDayAll')}</p>
      </div>
      {busy && (
        <p className="flex items-center gap-2 text-[0.875rem] text-muted-foreground">
          <Spinner />
          {t('day.saving')}
        </p>
      )}
      {problem && <Notice tone="notice">{problem}</Notice>}
      <div>
        <Button variant="ghost" onClick={onClose}>
          {t('day.close')}
        </Button>
      </div>
    </motion.section>
  );
}
