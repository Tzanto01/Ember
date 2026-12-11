import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DayCell } from '@/components/day-cell';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { SheetClose, SheetContent } from '@/components/ui/sheet';
import { buildMonth, type CalendarDay } from '@/lib/calendar';
import { formatDate, fromParts, monthLabel, startOfMonth, toParts } from '@/lib/local-date';
import type { LocalDateString } from '@/lib/models';
import { historyKey } from '@/lib/query-keys';
import { asApiError, problemToMessage } from '@/lib/problem';
import { api } from '@/lib/services';
import { cn } from '@/lib/utils';

export interface MonthPickerProps {
  /** The shown month's title, for example "December 2026": the trigger's text. */
  title: string;
  /** Any date in the shown month. */
  month: LocalDateString;
  habit: { id: string; startDate: LocalDateString };
  today: LocalDateString;
  /** Let-go habits have no check-in states: the cards show their day numbers only. */
  numbersOnly?: boolean;
  /** Called with the first day of the month a card opened. */
  onPick: (month: LocalDateString) => void;
}

const months = Array.from({ length: 12 }, (_, i) => i + 1);

const monthOf = (year: number, month: number) => fromParts(year, month, 1);

/** The days of `year` that can hold data: from the habit's start to today. Null when none can. */
function yearRange(year: number, startDate: LocalDateString, today: LocalDateString) {
  const from = `${year}-01-01` > startDate ? (`${year}-01-01` as LocalDateString) : startDate;
  const to = `${year}-12-31` < today ? (`${year}-12-31` as LocalDateString) : today;
  return from <= to ? { from, to } : null;
}

const columns = () => (window.matchMedia?.('(min-width: 640px)').matches ? 3 : 2);

/**
 * The month title as a button that opens a sheet with a year pager and twelve mini month cards in the calendar's own
 * states. A card opens its month; months before the habit's start and after today are dimmed and stay shut.
 */
export function MonthPicker({ title, ...props }: MonthPickerProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          data-guide="month-picker"
          aria-label={t('monthPicker.open', { month: title })}
          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-full px-3 font-[inherit] text-[inherit] text-foreground hover:bg-accent hover:text-accent-foreground"
        >
          {title}
          <ChevronDown aria-hidden className="size-[18px] text-muted-foreground" />
        </button>
      </Dialog.Trigger>
      <SheetContent
        className="gap-0 overflow-hidden p-0 sm:w-[36rem] sm:p-0"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <PickerBody
          {...props}
          onPick={(month) => {
            setOpen(false);
            props.onPick(month);
          }}
        />
      </SheetContent>
    </Dialog.Root>
  );
}

function PickerBody({
  month,
  habit,
  today,
  numbersOnly = false,
  onPick,
}: Omit<MonthPickerProps, 'title'>) {
  const { t } = useTranslation();
  const shown = toParts(month);
  const firstYear = toParts(habit.startDate).year;
  const lastYear = toParts(today).year;
  const [year, setYear] = useState(shown.year);
  const [focused, setFocused] = useState(shown.month - 1);
  const cards = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const card = cards.current[shown.month - 1];
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: 'center' });
  }, [shown.month]);

  const range = numbersOnly ? null : yearRange(year, habit.startDate, today);
  const query = useQuery({
    queryKey: [...historyKey, 'year', habit.id, range?.from, range?.to],
    queryFn: async () => {
      if (!range) return { days: [], lowDays: [] };
      const [days, lowDays] = await Promise.all([
        api.getDays(habit.id, range.from, range.to),
        api.listLowDays(range.from, range.to),
      ]);
      return { days, lowDays };
    },
    enabled: !numbersOnly,
  });
  const loading = !numbersOnly && query.isPending;
  const error = query.isError && !query.data && !query.isFetching ? asApiError(query.error) : null;
  const plain = numbersOnly || loading || !!error;
  const showedUp = (query.data?.days ?? []).filter(
    (d) => d.state === 'done' || d.state === 'partial',
  ).length;

  const startMonth = startOfMonth(habit.startDate);
  const thisMonth = startOfMonth(today);

  function moveTo(next: number) {
    if (next < 0 || next > 11) return;
    setFocused(next);
    cards.current[next]?.focus();
  }

  function shiftYear(step: 1 | -1) {
    const next = year + step;
    if (next >= firstYear && next <= lastYear) setYear(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step: Record<string, () => void> = {
      ArrowLeft: () => moveTo(focused - 1),
      ArrowRight: () => moveTo(focused + 1),
      ArrowUp: () => moveTo(focused - columns()),
      ArrowDown: () => moveTo(focused + columns()),
      Home: () => moveTo(0),
      End: () => moveTo(11),
      PageUp: () => shiftYear(-1),
      PageDown: () => shiftYear(1),
    };
    const run = step[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  }

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 px-5 pt-5 pb-3 sm:px-6 sm:pt-6">
        <div className="flex items-start justify-between gap-3 pr-2">
          <Dialog.Title className="text-[1.375rem]">{t('monthPicker.title')}</Dialog.Title>
          <SheetClose label={t('monthPicker.close')} />
        </div>
        <div className="flex items-center justify-between gap-2">
          {firstYear < lastYear ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('monthPicker.previousYear')}
              aria-disabled={year <= firstYear || undefined}
              onClick={() => shiftYear(-1)}
            >
              <ChevronLeft aria-hidden />
            </Button>
          ) : (
            <span className="size-[44px]" />
          )}
          <p aria-live="polite" className="text-[1.375rem] font-semibold">
            {year}
          </p>
          {firstYear < lastYear ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('monthPicker.nextYear')}
              aria-disabled={year >= lastYear || undefined}
              onClick={() => shiftYear(1)}
            >
              <ChevronRight aria-hidden />
            </Button>
          ) : (
            <span className="size-[44px]" />
          )}
        </div>
        <Dialog.Description className="text-center text-muted-foreground">
          {numbersOnly
            ? t('monthPicker.pickOne')
            : loading
              ? t('monthPicker.loading')
              : error
                ? t('monthPicker.error')
                : showedUp > 0
                  ? t('monthPicker.showedUp', { count: showedUp })
                  : t('monthPicker.nothingThisYear')}
        </Dialog.Description>
        {error && (
          <Notice tone="notice">
            {!error.handled && <p>{problemToMessage(error).message}</p>}
            <Button variant="secondary" onClick={() => void query.refetch()}>
              {t('history.tryAgain')}
            </Button>
          </Notice>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pt-1.5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-6">
        <div
          role="group"
          aria-label={t('monthPicker.months', { year })}
          aria-busy={loading || undefined}
          onKeyDown={onKeyDown}
          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          {months.map((m) => {
            const first = monthOf(year, m);
            const available = first >= startMonth && first <= thisMonth;
            const weeks = buildMonth(
              first,
              query.data?.days ?? [],
              query.data?.lowDays ?? [],
              habit.startDate,
              today,
            );
            const inMonth = weeks.flat().filter((d) => d.inMonth);
            const done = inMonth.filter((d) => d.state === 'done' || d.state === 'partial').length;
            const words = !available
              ? first > thisMonth
                ? t('calendar.notYet')
                : t('calendar.state.beforestart')
              : plain
                ? null
                : done > 0
                  ? t('monthPicker.cardShowedUp', { count: done })
                  : t('monthPicker.nothingRecorded');
            const name = monthLabel(first);
            return (
              <button
                key={m}
                ref={(node) => {
                  cards.current[m - 1] = node;
                }}
                type="button"
                tabIndex={m - 1 === focused ? 0 : -1}
                aria-current={first === startOfMonth(month) ? 'true' : undefined}
                aria-disabled={!available || undefined}
                onFocus={() => setFocused(m - 1)}
                onClick={() => available && onPick(first)}
                className={cn(
                  'flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-xl border border-border bg-card p-2 text-left text-card-foreground hover:bg-accent',
                  'aria-current:border-2 aria-current:border-primary aria-current:bg-[color-mix(in_oklch,var(--primary)_8%,var(--card))]',
                  !available && 'cursor-default hover:bg-card',
                )}
              >
                <span className="sr-only">
                  {words ? t('monthPicker.card', { month: name, words }) : name}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'text-[0.875rem] font-medium',
                    !available && 'text-muted-foreground',
                  )}
                >
                  {formatDate(first, { month: 'long' })}
                </span>
                <span
                  aria-hidden="true"
                  className={cn('grid grid-cols-7 gap-px', !available && 'opacity-45')}
                >
                  {weeks.flat().map((day) => (
                    <MiniDay key={day.date} day={day} numbersOnly={plain} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

function MiniDay({ day, numbersOnly }: { day: CalendarDay; numbersOnly: boolean }) {
  if (!day.inMonth) return <span />;
  if (numbersOnly) {
    return (
      <span className="aspect-square text-center text-[10px] leading-[1.6] text-muted-foreground">
        {Number(day.date.slice(8))}
      </span>
    );
  }
  return (
    <DayCell
      size="mini"
      state={day.state}
      date={day.date}
      className="data-[state=notdone]:border-[1px] data-[state=pending]:border-[1.5px]"
    />
  );
}
