import { Moon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Campfire } from '@/components/fire/campfire';
import { fireState } from '@/components/fire/fire-state';
import { cn } from '@/lib/utils';

export interface TodaysEmberProps {
  /** Habits checked in today. */
  count: number;
  lowDay: boolean;
  /** Every habit due today is checked in. */
  allDone?: boolean;
  /** True while a check-in reward plays; only then does the flame animate its step. */
  stepping: boolean;
  className?: string;
}

/**
 * The Today's ember summary: the campfire in the state Today's numbers give (embers, kindled, full, or banked on a quiet
 * low day; see `fireState`) and a plain line of text: "{n} checked in today" (plus "That's everything for today." once
 * all are done), "Resting today" on a quiet low day, "Nothing checked in yet today" at zero otherwise.
 */
export function TodaysEmber({ count, lowDay, allDone = false, className }: TodaysEmberProps) {
  const { t } = useTranslation();
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <Campfire state={fireState({ count, lowDay, allDone })} className="size-[64px] shrink-0" />
      {count > 0 ? (
        <p className="text-[0.875rem] leading-snug">
          {t('today.ember.count', { n: count })}
          {allDone && (
            <>
              <br />
              {t('today.ember.allDone')}
            </>
          )}
        </p>
      ) : lowDay ? (
        <p className="flex items-center gap-1.5 text-[0.875rem] leading-snug">
          <Moon aria-hidden className="size-[16px] shrink-0" />
          {t('today.ember.resting')}
        </p>
      ) : (
        <p className="text-[0.875rem] leading-snug">{t('today.ember.none')}</p>
      )}
    </div>
  );
}
