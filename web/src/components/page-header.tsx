import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  /** The screen's single `h1` (28 px, 36 px from `md`); the router focuses it after navigation. */
  title: ReactNode;
  lede?: ReactNode;
  /** A control at the end of the heading's row, under it where both don't fit (History's PDF button); the lede runs below. */
  aside?: ReactNode;
  className?: string;
}

/** Page heading block: `h1`, optional muted lede, optional aside beside them. */
export function PageHeader({ title, lede, aside, className }: PageHeaderProps) {
  return (
    <header className={cn('page-header flex flex-col gap-2', className)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1
          tabIndex={-1}
          className="min-w-0 text-[1.75rem] [overflow-wrap:anywhere] focus:outline-none md:text-[2.25rem]"
        >
          {title}
        </h1>
        {aside}
      </div>
      {lede && (
        <p className="max-w-[38rem] text-muted-foreground [overflow-wrap:anywhere]">{lede}</p>
      )}
    </header>
  );
}
