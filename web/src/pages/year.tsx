import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { type ChangeEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TapLink } from '@/components/auth/busy-button';
import { EmptyState } from '@/components/empty-state';
import { NotebookIllustration } from '@/components/history/illustrations';
import { HistoryViewSwitch } from '@/components/history/view-switch';
import { useJournal } from '@/components/journal/journal-context';
import { PageHeader } from '@/components/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/spinner';
import {
  daysFromEntries,
  daysFromStats,
  showedUpPerYear,
  showedUpRecently,
  yearStart,
} from '@/components/year/year-data';
import { YearHeatmap, YearLegend } from '@/components/year/year-heatmap';
import { dayWords } from '@/lib/calendar';
import { formatDate } from '@/lib/local-date';
import { buildHabits, type DayEntry, type DayStat, type Habit, type LocalDateString } from '@/lib/models';
import { journalKey, yearKey } from '@/lib/query-keys';
import { asApiError, problemToMessage } from '@/lib/problem';
import { loadFreshMe } from '@/components/today/fresh-me';
import { api, auth } from '@/lib/services';
import { useStore } from '@/lib/store';

const longDate: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };

async function loadHabits(): Promise<Habit[]> {
  await loadFreshMe().catch(() => null);
  return buildHabits(await api.listHabits());
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * `/history/year` (`/year` redirects here): the last 12 months as a calendar heatmap, across all habits or for one,
 * with moods when readable.
 */
export default function YearPage() {
  const { t } = useTranslation();
  const journal = useJournal();
  const queryClient = useQueryClient();
  const journalState = useStore(journal.state);
  const changed = useStore(journal.changed);
  const today = useStore(auth.me)?.localToday ?? null;
  const detailId = useId();
  const showMoods = journalState !== 'locked';

  const habitsQuery = useQuery({ queryKey: [...yearKey, 'habits'], queryFn: loadHabits });
  const habits = habitsQuery.data;
  const [habitId, setHabitId] = useState<string | null>(null);
  const habit = habitId === null ? null : (habits?.find((h) => h.id === habitId) ?? null);

  const start = today ? yearStart(today) : null;
  const first = habit && start && habit.startDate > start ? habit.startDate : start;
  const ready = !!habits?.length && !!today && !!start && !!first;

  const daysQuery = useQuery({
    queryKey: [...yearKey, 'days', habit?.id ?? 'all', first, today],
    queryFn: async (): Promise<{ stats: DayStat[] | null; entries: DayEntry[] }> => {
      if (!habit) return { stats: await api.dayStats(first!, today!), entries: [] };
      return { stats: null, entries: first! > today! ? [] : await api.getDays(habit.id, first!, today!) };
    },
    enabled: ready,
  });

  const moodsQuery = useQuery({
    queryKey: [...journalKey, 'year', start, today],
    queryFn: async () => {
      const [{ notes }, moods] = await Promise.all([journal.notes(start!, today!), journal.moods()]);
      return { notes, moods };
    },
    enabled: ready && showMoods,
  });

  const seenChange = useRef(changed);
  useEffect(() => {
    if (seenChange.current === changed) return;
    seenChange.current = changed;
    void queryClient.invalidateQueries({ queryKey: journalKey });
  }, [changed, queryClient]);

  const [selected, setSelected] = useState<LocalDateString | null>(null);
  const [cursor, setCursor] = useState<LocalDateString | null>(null);

  const startedOnSelected = selected ? (habits ?? []).filter((h) => h.startDate <= selected) : [];
  const dayHabitsQuery = useQuery({
    queryKey: [...yearKey, 'day', selected, startedOnSelected.map((h) => h.id)],
    queryFn: () =>
      Promise.all(
        startedOnSelected.map(async (h) => ({ habit: h, entry: (await api.getDays(h.id, selected!, selected!))[0] ?? null })),
      ),
    enabled: !habit && !!selected && startedOnSelected.length > 0,
  });

  function closeDay() {
    const date = selected;
    flushSync(() => setSelected(null));
    if (date) document.querySelector<HTMLElement>(`[data-date="${date}"]`)?.focus();
  }

  function choose(event: ChangeEvent<HTMLSelectElement>) {
    setHabitId(event.target.value === 'all' ? null : event.target.value);
    setSelected(null);
  }

  let content: ReactNode;
  if (!habits || !today) {
    const listError = habitsQuery.isError && !habitsQuery.isFetching ? asApiError(habitsQuery.error) : null;
    content = listError ? (
      !listError.handled && (
        <Notice tone="notice" heading={t('history.habitsError')}>
          <p>{problemToMessage(listError).message}</p>
          <Button variant="secondary" onClick={() => void habitsQuery.refetch()}>
            {t('history.tryAgain')}
          </Button>
        </Notice>
      )
    ) : (
      <Loading />
    );
  } else if (habits.length === 0) {
    content = (
      <Card className="items-center">
        <EmptyState
          illustration={<NotebookIllustration />}
          title={t('history.empty.title')}
          action={
            <Button asChild>
              <Link to="/habits/new">{t('history.empty.create')}</Link>
            </Button>
          }
        >
          <p>{t('year.empty.body')}</p>
        </EmptyState>
      </Card>
    );
  } else {
    const notes = showMoods ? (moodsQuery.data?.notes ?? []) : [];
    const own = showMoods ? (moodsQuery.data?.moods ?? []) : [];
    const data = daysQuery.data;
    const days = data
      ? data.stats
        ? daysFromStats(data.stats, notes, own)
        : daysFromEntries(data.entries, notes, own)
      : null;
    const earliest = habit
      ? habit.startDate
      : habits.reduce((min, h) => (h.startDate < min ? h.startDate : min), habits[0].startDate);
    const pickFrom = first! > today ? today : first!;
    const recent = days ? showedUpRecently(days, today, earliest) : null;
    const perYear = days ? showedUpPerYear(days) : [];
    const openDay = selected ? days?.get(selected) : undefined;
    const daysError = daysQuery.isError && !daysQuery.isFetching ? asApiError(daysQuery.error) : null;

    content = (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2 2xl:max-w-[40rem]">
          <Label htmlFor="year-habit">{t('year.show')}</Label>
          <NativeSelect id="year-habit" value={habit?.id ?? 'all'} onChange={choose}>
            <option value="all">{t('year.allHabits')}</option>
            {habits.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        {daysError ? (
          <Notice tone="notice" heading={t('year.error')}>
            {!daysError.handled && <p>{problemToMessage(daysError).message}</p>}
            <Button variant="secondary" onClick={() => void daysQuery.refetch()}>
              {t('history.tryAgain')}
            </Button>
          </Notice>
        ) : !days || !recent ? (
          <Loading />
        ) : (
          <>
            <Card>
              <p className="text-[1.375rem] font-semibold text-foreground">
                {recent.of === 0
                  ? t('year.startsHere')
                  : t('year.showedUp', { showed: recent.showed, count: recent.of })}
              </p>
              {perYear.length > 0 && (
                <ul className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground">
                  {perYear.map((y) => (
                    <li key={y.year}>
                      {t('year.perYear', { year: y.year, count: y.days })}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card aria-busy={daysQuery.isFetching || undefined}>
              <YearHeatmap
                start={start!}
                today={today}
                first={pickFrom}
                days={days}
                showMoods={showMoods}
                selected={selected}
                cursor={cursor && cursor >= pickFrom && cursor <= today ? cursor : today}
                onCursor={setCursor}
                onSelect={(date) => setSelected((open) => (open === date ? null : date))}
                detailId={detailId}
              />
              <YearLegend habit={!!habit} showMoods={showMoods} />
              {!showMoods && (
                <p className="text-[0.875rem] text-muted-foreground">
                  {t('year.moodsHidden')}{' '}
                  <TapLink to="/settings#journal">{t('journal.unlockInSettings')}</TapLink>
                </p>
              )}
            </Card>
            {selected && (
              <Card
                id={detailId}
                role="region"
                aria-labelledby={`${detailId}-heading`}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') closeDay();
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <h2 id={`${detailId}-heading`}>
                    {habit && (
                      <>
                        <span className="block text-[0.875rem] font-medium leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                          {habit.name}
                          <span className="sr-only">,</span>
                        </span>{' '}
                      </>
                    )}
                    <span className="block text-[1.375rem] leading-snug">{formatDate(selected, longDate)}</span>
                  </h2>
                  <Button variant="ghost" size="icon" aria-label={t('year.closeDay')} onClick={closeDay}>
                    <X aria-hidden />
                  </Button>
                </div>
                <p>{t('year.dayWords', { words: capitalize(openDay?.words ?? t('year.nothingRecorded')) })}</p>
                {!habit && <DayHabits query={dayHabitsQuery} />}
                {showMoods && openDay?.mood && (
                  <p className="flex items-center gap-2">
                    <span className="text-muted-foreground">{t('year.mood')}</span>
                    {openDay.mood.emoji && <span aria-hidden="true">{openDay.mood.emoji}</span>}
                    {openDay.mood.label}
                  </p>
                )}
                <TapLink to={habit ? `/history/${habit.id}` : '/history'} className="self-start">
                  {t('year.openInHistory')}
                </TapLink>
              </Card>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('year.title')} lede={t('year.lede')} />
      <HistoryViewSwitch view="year" />
      {content}
    </div>
  );
}

/** The open day's habits, each with its own state, under the all-habits summary. */
function DayHabits({ query }: { query: UseQueryResult<{ habit: Habit; entry: DayEntry | null }[]> }) {
  const { t } = useTranslation();
  if (query.isError && !query.isFetching) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
        <p>{t('year.dayHabitsError')}</p>
        <Button variant="secondary" onClick={() => void query.refetch()}>
          {t('history.tryAgain')}
        </Button>
      </div>
    );
  }
  if (!query.data) {
    return query.isFetching ? (
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        {t('year.dayHabitsLoading')}
      </p>
    ) : null;
  }
  return (
    <ul aria-label={t('year.dayHabits')} className="flex flex-col gap-1">
      {query.data.map(({ habit, entry }) => (
        <li key={habit.id} className="[overflow-wrap:anywhere]">
          {t('year.dayHabit', {
            name: habit.name,
            words: entry ? dayWords(entry, habit.timesPerDay) : t('year.nothingRecorded'),
          })}
        </li>
      ))}
    </ul>
  );
}

function Loading() {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" className="flex flex-col gap-6">
      <span role="status" className="sr-only">
        {t('year.loading')}
      </span>
      <Skeleton className="h-[96px] rounded-xl" />
      <Skeleton className="h-[12rem] rounded-xl" />
    </div>
  );
}
