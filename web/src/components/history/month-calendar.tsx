import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { DayCell, joinsRun } from '@/components/day-cell';
import { MonthPicker, type MonthPickerProps } from '@/components/history/month-picker';
import type { RewardKeyword } from '@/components/today/reward';
import { Button } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import type { CalendarDay } from '@/lib/calendar';
import { weekdayLabels } from '@/lib/local-date';
import type { LocalDateString } from '@/lib/models';
import { cn } from '@/lib/utils';

export interface MonthCalendarProps {
  title: string;
  weeks: CalendarDay[][];
  loading: boolean;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  openDate: LocalDateString | null;
  onSelect: (date: LocalDateString) => void;
  /** A day just marked done from the day panel, with the theme's reward keyword. */
  reward: { date: LocalDateString; keyword: RewardKeyword } | null;
  onRewardEnd: () => void;
  /** Replaces the grid, for example the "These days didn't load" notice. */
  problem?: ReactNode;
  /** The habit's check-ins a day; partly done days show "2 of 3" when above 1. */
  timesPerDay?: number;
  /** Draws each in-month day instead of the check-in {@link DayCell} (let-go habits). */
  renderDay?: (day: CalendarDay) => ReactNode;
  /** Makes the title a button that opens the month picker sheet. */
  picker: Omit<MonthPickerProps, 'title'>;
}

/**
 * The History month: pager with an `h2` holding the month picker button, then a Monday-first table where
 * only editable in-month days are `button#day-{date}` cells; other in-month days are spans and other months' days stay empty.
 */
export function MonthCalendar({
  title,
  weeks,
  loading,
  canPrevious,
  canNext,
  onPrevious,
  onNext,
  openDate,
  onSelect,
  reward,
  onRewardEnd,
  problem,
  timesPerDay = 1,
  renderDay,
  picker,
}: MonthCalendarProps) {
  const { t, i18n } = useTranslation();
  const [shortDays, longDays] = useMemo(
    () => [weekdayLabels(i18n.language, 'short'), weekdayLabels(i18n.language, 'long')],
    [i18n.language],
  );
  return (
    <section aria-label={title} data-guide="calendar" className={cn(cardVariants(), 'px-0 md:px-5')}>
      <div className="flex items-center justify-between gap-2 px-2 md:px-0">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('calendar.previousMonth')}
          aria-disabled={!canPrevious || undefined}
          onClick={onPrevious}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <h2 className="text-[1.375rem]">
          <MonthPicker title={title} {...picker} />
        </h2>
        <span aria-live="polite" className="sr-only">
          {title}
        </span>
        <Button variant="ghost" size="icon" aria-label={t('calendar.nextMonth')} aria-disabled={!canNext || undefined} onClick={onNext}>
          <ChevronRight aria-hidden />
        </Button>
      </div>
      {problem ?? (
        <table
          aria-label={title}
          aria-busy={loading || undefined}
          className="isolate w-full max-w-[424px] table-fixed sm:mx-auto [border-collapse:separate] [border-spacing:4px] [--day-gap:4px] aria-busy:opacity-60 min-[360px]:max-[379px]:[border-spacing:3px] min-[360px]:max-[379px]:[--day-gap:3px] max-[359px]:[border-spacing:2px] max-[359px]:[--day-gap:2px] md:mx-auto md:w-auto 2xl:max-w-none 2xl:[&_td>*]:size-[70px] 2xl:[&_td>*]:max-w-none 2xl:[&_td>*]:text-[17px]"
        >
          <thead>
            <tr>
              {shortDays.map((short, i) => (
                <th key={short + String(i)} scope="col" className="pb-1 text-[14px] font-medium text-muted-foreground md:w-[56px] 2xl:w-[70px]">
                  <span aria-hidden="true">{short}</span>
                  <span className="sr-only">{longDays[i]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week[0].date}>
                {week.map((day, i) => {
                  const next = week.at(i + 1);
                  const keyword = reward?.date === day.date ? reward.keyword : null;
                  return (
                    <td
                      key={day.date}
                      className="p-0 text-center"
                      onAnimationEnd={keyword ? onRewardEnd : undefined}
                    >
                      {day.inMonth && renderDay?.(day)}
                      {day.inMonth && !renderDay && (
                        <DayCell
                          state={day.state}
                          date={day.date}
                          isToday={day.isToday}
                          onSelect={day.editable ? () => onSelect(day.date) : undefined}
                          expanded={openDate === day.date}
                          runToNext={next?.inMonth === true && joinsRun(day.state, next.state)}
                          progress={{ count: day.count, target: timesPerDay }}
                          className={cn('align-middle', keyword && `ember-cell-reward-${keyword}`)}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
