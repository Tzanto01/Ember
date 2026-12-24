import { Wind } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TapLink } from '@/components/auth/busy-button';

/**
 * The "I need a moment" entry to `/moment`. `today`: a one-line pill at the top of Today and on the start screen;
 * `quiet`: a link-sized door for sign-in and `/local`.
 */
export function MomentDoor({ variant }: { variant: 'today' | 'quiet' }) {
  const { t } = useTranslation();
  const label = t('moment.door.label');

  if (variant === 'quiet') return <TapLink to="/moment">{label}</TapLink>;

  return (
    <Link
      to="/moment"
      data-guide="moment"
      className="group relative isolate inline-flex min-h-[44px] max-w-full items-center gap-[10px] self-start rounded-full bg-lowday py-[4px] ps-[6px] pe-[20px] font-semibold text-lowday-foreground no-underline transition-[color,background-color,scale] duration-[var(--ember-dur-fast)] ease-ember hover:bg-[color-mix(in_oklab,var(--lowday-foreground)_12%,var(--lowday))] active:scale-[0.98]"
    >
      <span
        aria-hidden
        className="relative inline-flex size-[32px] shrink-0 items-center justify-center rounded-full bg-lowday-foreground text-lowday"
      >
        <Wind className="size-[18px] transition-transform duration-[var(--ember-dur)] ease-ember group-hover:-translate-y-px" />
      </span>
      <span className="min-w-0">{label}</span>
    </Link>
  );
}
