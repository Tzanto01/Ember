import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { auth } from '@/lib/services';
import { useStore } from '@/lib/store';

/** One line under a streak: how many days a week without a check-in the account's grace days keep going. Nothing with none. */
export function GraceNote({ className }: { className?: string }) {
  const { t } = useTranslation();
  const days = useStore(auth.me)?.graceDaysPerWeek ?? 0;
  if (days <= 0) return null;
  return (
    <p className={cn('text-[0.875rem] text-muted-foreground', className)}>
      {t('streaks.grace', { count: days })}
    </p>
  );
}
