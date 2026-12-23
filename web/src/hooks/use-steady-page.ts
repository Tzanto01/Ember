import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Store } from '@/lib/store';

/**
 * Keeps the control in use, or else what is in the middle of the window, where it is when a change of `store` moves
 * the page by adding or removing something above it. Only at the very top of the page: further down the browser does
 * that itself.
 */
export function useSteadyPage(store: Store<number>, shown: boolean): void {
  const held = useRef<{ element: Element; top: number } | null>(null);
  useEffect(
    () =>
      store.subscribe(() => {
        const element = document.activeElement?.matches('main *')
          ? document.activeElement
          : document.elementFromPoint?.(window.innerWidth / 2, window.innerHeight / 2);
        held.current = element && window.scrollY === 0 ? { element, top: element.getBoundingClientRect().top } : null;
      }),
    [store],
  );
  useLayoutEffect(() => {
    const before = held.current;
    held.current = null;
    if (!before?.element.isConnected) return;
    const moved = before.element.getBoundingClientRect().top - before.top;
    if (moved > 0) window.scrollBy({ top: moved, behavior: 'instant' });
  }, [shown]);
}
