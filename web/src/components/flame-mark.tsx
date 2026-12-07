import { flame } from '@/components/fire/art';
import { cn } from '@/lib/utils';

/** The Ember flame logo in `--flame` / `--flame-core`. Decorative; size it with `className` (28 px by default). */
export function FlameMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="12 2 40 54"
      aria-hidden="true"
      focusable="false"
      className={cn('inline-block size-[28px] shrink-0 overflow-visible', className)}
    >
      <g className="ember-fire ember-fire--mark">
        <path className="fill-flame" d={flame.outer} />
        <path className="ember-core ember-core--mark fill-flame-core" d={flame.core} />
      </g>
    </svg>
  );
}
