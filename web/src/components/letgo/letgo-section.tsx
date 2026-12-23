import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Feather, Pause, Pencil } from 'lucide-react';
import { type HTMLAttributes, type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  CardDisclosureChevron,
  CardDisclosureName,
  cardDisclosureClass,
} from '@/components/today/card-disclosure';
import { doneCardClass, NoteMark } from '@/components/today/habit-row';
import { SectionToggle } from '@/components/today/section-toggle';
import { formatDate } from '@/lib/local-date';
import type { LetGoHabit } from '@/lib/models';
import { habitQueryKey, historyKey, type TodayData, todayKey } from '@/lib/query-keys';
import { foldedLetGo, letGoOpen, rememberLetGoFolded, rememberLetGoOpen } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { daysFreeText } from './letgo-text';
import { MadeItButton, MadeItFeedback, useMadeIt } from './made-it';
import { SlipSheet } from './slip-sheet';
import { TryInstead } from './try-instead';

const shortDate: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };

/** Puts a let-go habit the server returned into Today's data and refreshes the History caches. */
export function useLetGoUpdate(): (habit: LetGoHabit) => void {
  const queryClient = useQueryClient();
  return (habit) => {
    queryClient.setQueryData<TodayData>(todayKey, (data) =>
      data && { ...data, letGo: data.letGo.map((h) => (h.id === habit.id ? habit : h)) },
    );
    void queryClient.invalidateQueries({ queryKey: historyKey });
    void queryClient.invalidateQueries({ queryKey: habitQueryKey(habit.id) });
  };
}

/** What Today adds to each let-go row: its order key, the lifted look, the "⋯" menu, and whether today has a note. */
export interface LetGoRowExtras {
  reorderKey: string;
  className?: string;
  menu: ReactNode;
  noted?: boolean;
}

function LetGoRow({ habit, extras }: { habit: LetGoHabit; extras?: LetGoRowExtras }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => !foldedLetGo().has(habit.id));
  const [slipOpen, setSlipOpen] = useState(false);
  const [session, setSession] = useState(0);
  const update = useLetGoUpdate();
  const madeIt = useMadeIt(habit, update);
  const free = habit.today.state === 'free';
  const paused = habit.today.state === 'paused';
  const notStarted = habit.today.state === 'beforestart';
  const foldable = !paused && !notStarted;
  const done = free && habit.today.madeIt;
  const statusId = `letgo-status-${habit.id}`;
  const actionsId = `letgo-actions-${habit.id}`;

  return (
    <li data-reorder-key={extras?.reorderKey} className={extras?.className}>
      <Card className={cn(cardDisclosureClass, done && doneCardClass)}>
        <div className="col-span-full flex items-center gap-2">
          <h3 className="min-w-0 flex-1 text-[1.125rem] leading-[1.2] break-words">
            {foldable ? (
              <CardDisclosureName
                open={open}
                controls={actionsId}
                describedBy={statusId}
                onToggle={() => {
                  rememberLetGoFolded(habit.id, open);
                  setOpen(!open);
                }}
              >
                {habit.name}
              </CardDisclosureName>
            ) : (
              habit.name
            )}
          </h3>
          <div className="relative z-10 flex shrink-0">
            <Button asChild variant="ghost" size="icon" className="text-muted-foreground">
              <Link
                to={`/habits/${habit.id}/edit`}
                aria-label={t('today.edit', { name: habit.name })}
              >
                <Pencil aria-hidden />
              </Link>
            </Button>
            {extras?.menu}
          </div>
        </div>
        <p
          id={statusId}
          className={cn(
            'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.875rem] text-muted-foreground [overflow-wrap:anywhere]',
            !foldable && 'col-span-full',
          )}
        >
          {paused ? (
            <span className="inline-flex items-start gap-1.5">
              <Pause aria-hidden className="mt-[3px] size-[14px] shrink-0" />
              {habit.pausedUntil
                ? t('today.pausedUntil', { date: formatDate(habit.pausedUntil, shortDate) })
                : t('today.paused')}
            </span>
          ) : notStarted ? (
            <span>{t('today.starts', { date: formatDate(habit.startDate, shortDate) })}</span>
          ) : (
            <span>{daysFreeText(habit.stats.daysFree)}</span>
          )}
          {done && (
            <span className="font-medium text-foreground">
              <span className="sr-only">,</span> {t('letgo.legend.madeIt')}
            </span>
          )}
          {extras?.noted && <NoteMark />}
        </p>
        {foldable && (
          <>
            <CardDisclosureChevron open={open} />
            <div
              id={actionsId}
              hidden={!open}
              className="relative z-10 col-span-full mt-2 flex flex-wrap gap-2 whitespace-nowrap"
            >
              {free && <MadeItButton habit={habit} state={madeIt} />}
              <Button
                variant="outline"
                aria-label={t('letgo.slippedName', { name: habit.name })}
                onClick={() => {
                  setSession((n) => n + 1);
                  setSlipOpen(true);
                }}
              >
                <Feather aria-hidden />
                {t('letgo.slipped')}
              </Button>
            </div>
          </>
        )}
        <div className="relative z-10 col-span-full">
          <MadeItFeedback habit={habit} state={madeIt} />
        </div>
      </Card>
      <SlipSheet
        key={session}
        habit={habit}
        open={slipOpen}
        onOpenChange={setSlipOpen}
        onChange={update}
      />
    </li>
  );
}

/**
 * Today's "Letting go" section: one row per let-go habit (in the given order) with its days free, "Made it today" on a free day and "I slipped".
 * Its heading folds the rows and "Try instead"; this device remembers a fold. Renders nothing without any. `listProps`
 * and `extras` let Today rearrange the rows.
 */
export function LetGoSection({
  habits,
  listProps,
  extras,
}: {
  habits: LetGoHabit[];
  listProps?: HTMLAttributes<HTMLUListElement>;
  extras?: (habit: LetGoHabit) => LetGoRowExtras;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(letGoOpen);
  const [ideasOpen, setIdeasOpen] = useState(false);
  if (!habits.length) return null;
  return (
    <section aria-labelledby="letgo-heading" className="flex flex-col gap-3">
      <h2 id="letgo-heading" className="text-[1.25rem]">
        <SectionToggle
          open={open}
          controls="letgo-body"
          onToggle={() => {
            rememberLetGoOpen(!open);
            setOpen(!open);
          }}
        >
          {t('letgo.section.heading')}
        </SectionToggle>
      </h2>
      <div id="letgo-body" hidden={!open} className="flex flex-col gap-3">
        <ul role="list" className="flex flex-col gap-3" {...listProps}>
          {habits.map((habit) => (
            <LetGoRow key={habit.id} habit={habit} extras={extras?.(habit)} />
          ))}
        </ul>
        <div className="flex flex-col gap-2">
          <Button
            variant="link"
            className="self-start px-0"
            aria-expanded={ideasOpen}
            aria-controls="try-instead-list"
            onClick={() => setIdeasOpen(!ideasOpen)}
          >
            {t('letgo.tryInstead.heading')}
            <ChevronDown aria-hidden className={ideasOpen ? 'rotate-180' : undefined} />
          </Button>
          <div id="try-instead-list" hidden={!ideasOpen}>
            {ideasOpen && <TryInstead heading={false} />}
          </div>
        </div>
      </div>
    </section>
  );
}
