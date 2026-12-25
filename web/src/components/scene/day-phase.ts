import { useSyncExternalStore } from 'react';

/** The scene's four times of day. */
export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

/** The time of day at `hour` (0 to 23): dawn from 5, day from 9, dusk from 16, night from 21. */
export function dayPhase(hour: number): DayPhase {
  if (hour < 5 || hour >= 21) return 'night';
  if (hour < 9) return 'dawn';
  return hour < 16 ? 'day' : 'dusk';
}

const now = () => dayPhase(new Date().getHours());

const watchers = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let shown: DayPhase | undefined;
const notify = () => {
  shown = now();
  for (const watcher of [...watchers]) watcher();
};

/** One clock for every scene on the page, so they all change together. */
function watchPhase(watcher: () => void): () => void {
  if (watchers.size === 0) {
    shown = now();
    timer = setInterval(notify, 60_000);
    document.addEventListener('visibilitychange', notify);
  }
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
    if (watchers.size > 0) return;
    shown = undefined;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', notify);
  };
}

/** The device's current time of day, checked each minute and when the page is shown again. */
export const useDayPhase = (): DayPhase => useSyncExternalStore(watchPhase, () => shown ?? now());
