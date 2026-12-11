import { loadFreshMe } from '@/components/today/fresh-me';
import type { AnyHabit } from '@/lib/models';
import { historyKey } from '@/lib/query-keys';
import { api } from '@/lib/services';

/** Query key of the habits History and the PDF export pick from. */
export const habitsKey = [...historyKey, 'habits'] as const;

/** Every habit, after refreshing `me` so the local day is today's. */
export async function loadHabits(): Promise<AnyHabit[]> {
  await loadFreshMe().catch(() => null);
  return api.listHabits();
}
