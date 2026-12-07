import { Flame } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TapLink } from '@/components/auth/busy-button';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * The "I need a moment" entry to `/moment`. `today`: a one-line pill at the top of Today; `hero`: the large
 * primary call on the landing page; `quiet`: a link-sized door for sign-in and `/local`.
 */
export function MomentDoor({ variant }: { variant: 'today' | 'hero' | 'quiet' }) {
  const { t } = useTranslation();
  const label = t('moment.door.label');

  if (variant === 'quiet') return <TapLink to="/moment">{label}</TapLink>;

  if (variant === 'hero') {
    return (
      <Link to="/moment" className={cn(buttonVariants(), 'isolate min-h-[56px] gap-3 px-6 text-[1.125rem]')}>
        <span aria-hidden className="relative inline-flex">
          <span data-calm-hide className="ember-halo absolute -inset-2 -z-10 rounded-full opacity-50" />
          <Flame className="ember-fire" />
        </span>
        {label}
      </Link>
    );
  }

  return (
    <Link
      to="/moment"
      data-guide="moment"
      className="group relative isolate inline-flex min-h-[44px] max-w-full items-center gap-[10px] self-start rounded-full border-[length:var(--border-width)] border-border bg-secondary py-[4px] ps-[6px] pe-[20px] font-semibold text-secondary-foreground no-underline transition-[color,background-color,scale] duration-[var(--ember-dur-fast)] ease-ember hover:bg-accent hover:text-accent-foreground active:scale-[0.98]"
    >
      <span aria-hidden className="ember-sheen" />
      <span
        aria-hidden
        className="relative inline-flex size-[32px] shrink-0 items-center justify-center rounded-full bg-card text-primary"
      >
        <span
          data-calm-hide
          className="ember-halo absolute -inset-1.5 -z-10 rounded-full opacity-75 transition-opacity duration-[var(--ember-dur)] group-hover:opacity-100"
        />
        <Flame className="ember-fire size-[18px] transition-transform duration-[var(--ember-dur)] ease-ember group-hover:-translate-y-px" />
      </span>
      <span className="min-w-0">{label}</span>
    </Link>
  );
}
