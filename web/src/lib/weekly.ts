import { t } from './i18n';
import type { WeeklyStats } from './models';

/** The weekly card's first line: the count without a grade when some but not all check-ins happened. */
export function weeklyHeadline(weekly: WeeklyStats): string {
  if (weekly.totalDone === 0 || weekly.totalDone >= weekly.totalPossible) return weekly.headline;
  return t('weekly.partial', { count: weekly.totalDone });
}

/** Whether the card shows the footer under its first line: only under the server's own headline (a quiet or a full week). */
export function weeklyFooterShown(weekly: WeeklyStats): boolean {
  return !!weekly.footer && weeklyHeadline(weekly) === weekly.headline;
}

/** The weekly card's text as one block, its lines joined by a line break: the weekly cheer's notification body. */
export function weeklyCardText(weekly: WeeklyStats): string {
  const headline = weeklyHeadline(weekly);
  return weeklyFooterShown(weekly) ? `${headline}\n${weekly.footer}` : headline;
}
