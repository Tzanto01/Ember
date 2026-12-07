import { Moon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Campfire, type Flare } from '@/components/fire/campfire';
import { type FireState, fireState } from '@/components/fire/fire-state';
import { useReduceMotion } from '@/components/moment/use-reduce-motion';
import { cn } from '@/lib/utils';

export interface EmberLineProps {
  /** Habits checked in today. */
  count: number;
  lowDay: boolean;
  /** Every habit due today is checked in. */
  allDone?: boolean;
}

export interface EmberFireProps extends EmberLineProps {
  /** True while a check-in reward plays; only then does the fire flare. */
  stepping: boolean;
}

export interface TodaysEmberProps extends EmberFireProps {
  className?: string;
}

const line = 'relative top-[5.5px] text-[0.875rem] leading-snug';

interface Seen {
  count: number;
  allDone: boolean;
  flare?: Flare;
}

/**
 * The campfire state Today's numbers give (embers, kindled, full, or banked on a quiet low day; see `fireState`) and its
 * flare: while `stepping`, each rise of `count` and the day turning all done flares the fire once, a quick second
 * check-in too; a tap that changes neither (2 of 3 on a habit already counted) doesn't. No flare under reduced motion or
 * calm. Each caller tracks its own flare.
 */
export function useEmberFire({ count, lowDay, allDone = false, stepping }: EmberFireProps): {
  state: FireState;
  flare?: Flare;
} {
  const reduce = useReduceMotion();
  const state = fireState({ count, lowDay, allDone });
  const [seen, setSeen] = useState<Seen>({ count, allDone });
  if (seen.count !== count || seen.allDone !== allDone) {
    const rose = count > seen.count || (allDone && !seen.allDone);
    const was = fireState({ count: seen.count, lowDay, allDone: seen.allDone });
    setSeen({
      count,
      allDone,
      flare:
        stepping && !reduce && rose
          ? { n: (seen.flare?.n ?? 0) + 1, burst: state === 'full' && was !== 'full', grow: seen.count === 0 }
          : seen.flare,
    });
  }
  return { state, flare: seen.flare };
}

/**
 * The ember's words as block lines for a `<p>`: "{n} checked in today" (plus "That's everything for today." once all
 * are done), "Resting today" with a moon on a quiet low day, "Nothing checked in yet today" at zero otherwise.
 */
export function EmberLine({ count, lowDay, allDone = false }: EmberLineProps) {
  const { t } = useTranslation();
  if (count > 0)
    return (
      <>
        <span className="block">{t('today.ember.count', { n: count })}</span>
        {allDone && <span className="block">{t('today.ember.allDone')}</span>}
      </>
    );
  if (lowDay)
    return (
      <span className="flex items-center gap-1.5">
        <Moon aria-hidden className="size-[16px] shrink-0" />
        {t('today.ember.resting')}
      </span>
    );
  return <span className="block">{t('today.ember.none')}</span>;
}

/** The Today's ember summary: the campfire from {@link useEmberFire} beside the {@link EmberLine}. */
export function TodaysEmber({ count, lowDay, allDone = false, stepping, className }: TodaysEmberProps) {
  const { state, flare } = useEmberFire({ count, lowDay, allDone, stepping });
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <Campfire state={state} flare={flare} className="size-[64px] shrink-0" />
      <p className={line}>
        <EmberLine count={count} lowDay={lowDay} allDone={allDone} />
      </p>
    </div>
  );
}
