import { type RefObject, useEffect, useState } from 'react';
import type { DayPhase } from '@/components/scene/day-phase';
import { env } from '../env';
import { Store } from '../store';

/** The sky under the top edge of the window (the status bar in the Android app), or null while page content is there. */
export const topSky = new Store<DayPhase | null>(null);

/** Publishes {@link topSky} while `scene` reaches the top edge of the window. */
export function useTopSky(scene: RefObject<HTMLElement | null>, phase: DayPhase): void {
  useEffect(() => {
    const target = scene.current;
    if (!target || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => topSky.set(entries.at(-1)?.isIntersecting ? phase : null),
      { rootMargin: '0px 0px -99% 0px' },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
      topSky.set(null);
    };
  }, [scene, phase]);
}

/** Whether the shell's header lies over the page: only then is its status bar `strip` laid out (`app-shell.css`). */
export function useOverlaid(strip: RefObject<HTMLElement | null>): boolean {
  const [overlaid, setOverlaid] = useState(false);
  useEffect(() => {
    const target = strip.current;
    if (!target || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setOverlaid(target.offsetHeight > 0));
    observer.observe(target);
    return () => observer.disconnect();
  }, [strip]);
  return overlaid;
}

/** Android app only: light status bar icons over a dusk or night sky and in the dark scheme, dark ones otherwise. */
export function useStatusBarIcons(sky: DayPhase | null): void {
  useEffect(() => {
    if (!env.native) return;
    const sync = () => {
      const dark = sky ? sky === 'dusk' || sky === 'night' : document.documentElement.classList.contains('dark');
      void import('@capacitor/core')
        .then(({ SystemBars, SystemBarsStyle, SystemBarType }) =>
          SystemBars.setStyle({
            bar: SystemBarType.StatusBar,
            style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
          }),
        )
        .catch(() => undefined);
    };
    sync();
    const scheme = new MutationObserver(sync);
    scheme.observe(document.documentElement, { attributeFilter: ['class'] });
    return () => scheme.disconnect();
  }, [sky]);
}
