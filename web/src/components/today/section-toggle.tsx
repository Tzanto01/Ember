import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A Today section's heading text as its full-width disclosure button, with the chevron on the right. Put it inside the
 * section's `h2`; `className` adds the text color.
 */
export function SectionToggle({
  open,
  controls,
  onToggle,
  className,
  children,
}: {
  open: boolean;
  /** The id of the region this button shows and hides. */
  controls: string;
  onToggle: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        'flex min-h-[48px] w-full items-center justify-between gap-2 rounded-md text-left hover:bg-accent hover:text-accent-foreground hover:shadow-[-0.5rem_0_var(--color-accent),0.5rem_0_var(--color-accent)]',
        className,
      )}
    >
      {children}
      <ChevronDown
        aria-hidden
        className={cn(
          'size-[20px] shrink-0 motion-safe:transition-transform',
          open && 'rotate-180',
        )}
      />
    </button>
  );
}
