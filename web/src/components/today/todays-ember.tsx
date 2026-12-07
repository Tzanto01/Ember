import { Moon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Campfire, type Flare } from '@/components/fire/campfire';
import { fireState } from '@/components/fire/fire-state';
import { useReduceMotion } from '@/components/moment/use-reduce-motion';
import { cn } from '@/lib/utils';

export interface TodaysEmberProps {
  /** Habits checked in today. */
  count: number;
  lowDay: boolean;
  /** Every habit due today is checked in. */
  allDone?: boolean;
  /** True while a check-in reward plays; only then does the fire flare. */
  stepping: boolean;
  className?: string;
}

const line = 'relative top-[5.5px] text-[0.875rem] leading-snug';

interface Seen {
  count: number;
  allDone: boolean;
  flare?: Flare;
}

/**
 * The Today's ember summary: the campfire in the state Today's numbers give (embers, kindled, full, or banked on a quiet
 * low day; see `fireState`) and a plain line of text: "{n} checked in today" (plus "That's everything for today." once
 * all are done), "Resting today" on a quiet low day, "Nothing checked in yet today" at zero otherwise.
 * While `stepping`, each rise of `count` and the day turning all done flares the fire once, a quick second check-in
 * too; a tap that changes neither (2 of 3 on a habit already counted) doesn't. No flare under reduced motion or calm.
 */
export function TodaysEmber({ count, lowDay, allDone = false, stepping, className }: TodaysEmberProps) {
  const { t } = useTranslation();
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
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <Campfire state={state} flare={seen.flare} className="size-[64px] shrink-0" />
      {count > 0 ? (
        <p className={line}>
          {t('today.ember.count', { n: count })}
          {allDone && (
            <>
              <br />
              {t('today.ember.allDone')}
            </>
          )}
        </p>
      ) : lowDay ? (
        <p className={cn('flex items-center gap-1.5', line)}>
          <Moon aria-hidden className="size-[16px] shrink-0" />
          {t('today.ember.resting')}
        </p>
      ) : (
        <p className={line}>{t('today.ember.none')}</p>
      )}
    </div>
  );
}
