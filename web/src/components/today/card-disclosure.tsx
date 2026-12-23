import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The classes a Today card needs to fold: a positioned grid (the name over its status line, the card's menu, then the 56 px
 * chevron column aligned with habit cards' check button) for the name button's whole-card overlay, and a hover tint while that overlay is
 * hovered. Pair with `CardDisclosureName` and `CardDisclosureChevron`.
 */
export const cardDisclosureClass = cn(
  'relative isolate grid grid-cols-[minmax(0,1fr)_auto_56px] items-center gap-x-1 gap-y-0.5 py-2.5 ps-4 pe-3 md:py-2.5 md:ps-5 md:pe-4',
  '[@media(hover:hover)]:has-[h3>[aria-controls]:hover]:bg-[color-mix(in_oklch,var(--accent)_45%,var(--card))]',
);

/**
 * A card's name as its disclosure button. Its overlay covers the whole card, so a tap anywhere on it toggles; put the
 * card's other controls in a `relative z-10` box to keep them above it, and keep the heading and anything between the
 * card and this button unpositioned so the overlay stays the card's size.
 */
export function CardDisclosureName({
  open,
  controls,
  describedBy,
  onToggle,
  children,
}: {
  open: boolean;
  /** The id of the region this button shows and hides. */
  controls: string;
  /** The id of the card's status line. */
  describedBy: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-describedby={describedBy}
      onClick={onToggle}
      className="block w-full cursor-pointer text-left [overflow-wrap:anywhere] focus-visible:outline-none before:absolute before:inset-0 before:z-[1] before:rounded-xl focus-visible:before:[outline:3px_solid_var(--ring)] focus-visible:before:[outline-offset:2px]"
    >
      {children}
    </button>
  );
}

/** The decorative chevron in the card's last column, turned up while the card is open. */
export function CardDisclosureChevron({ open }: { open: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none col-start-3 row-span-2 row-start-1 flex size-[56px] items-center justify-center text-muted-foreground"
    >
      <ChevronDown
        className={cn(
          'size-[24px] motion-safe:transition-transform motion-safe:ease-ember',
          open && 'rotate-180',
        )}
      />
    </span>
  );
}
