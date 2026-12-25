import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * One of Ember's small drawings (moods, habit templates) on a 32 × 32 grid: a soft outline with flat fills in the
 * `--art-*` colours. Decorative: the word beside it carries the meaning.
 */
export function DrawnIcon({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="var(--art-line)"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('shrink-0', className)}
    >
      {children}
    </svg>
  );
}

/** `n` short rays around (`cx`, `cy`), from `from` degrees over `span` degrees. */
export function rays(cx: number, cy: number, inner: number, outer: number, n: number, from = 0, span = 360): string {
  const step = span / (span === 360 ? n : n - 1);
  return Array.from({ length: n }, (_, i) => {
    const angle = ((from + step * i) * Math.PI) / 180;
    const at = (r: number) => `${(cx + r * Math.cos(angle)).toFixed(1)} ${(cy + r * Math.sin(angle)).toFixed(1)}`;
    return `M${at(inner)}L${at(outer)}`;
  }).join('');
}
