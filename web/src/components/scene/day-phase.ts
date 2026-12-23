import { useEffect, useState } from 'react';

/** The scene's four times of day. */
export type DayPhase = 'dawn' | 'day' | 'dusk' | 'night';

/** The time of day at `hour` (0 to 23): dawn from 5, day from 9, dusk from 16, night from 21. */
export function dayPhase(hour: number): DayPhase {
  if (hour < 5 || hour >= 21) return 'night';
  if (hour < 9) return 'dawn';
  return hour < 16 ? 'day' : 'dusk';
}

const now = () => dayPhase(new Date().getHours());

/** The device's current time of day, checked each minute and when the page is shown again. */
export function useDayPhase(): DayPhase {
  const [phase, setPhase] = useState(now);
  useEffect(() => {
    const sync = () => setPhase(now());
    const timer = setInterval(sync, 60_000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);
  return phase;
}
