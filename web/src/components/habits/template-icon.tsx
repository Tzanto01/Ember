import type { ReactNode } from 'react';
import { DrawnIcon, rays } from '@/components/drawn-icon';

const art: Record<string, ReactNode> = {
  morning_routine: (
    <>
      <path d={rays(16, 20, 10, 13, 5, 200, 140)} stroke="var(--flame)" />
      <path d="M9 21a7 7 0 0 1 14 0Z" fill="var(--flame)" />
      <path d="M4 21h24M9 25.5h14" />
    </>
  ),
  medication: (
    <g transform="rotate(-40 16 16)">
      <rect x="4" y="10.5" width="24" height="11" rx="5.5" fill="var(--art-pale)" />
      <path d="M16 10.5h6.5a5.5 5.5 0 0 1 0 11H16Z" fill="var(--flame)" />
      <path d="M8.5 14h3.5" />
    </g>
  ),
  hydration: (
    <>
      <path d="M16 4c4.5 5.5 8 9.5 8 14.500a8 8 0 0 1-16 0C8 13.5 11.5 9.5 16 4Z" fill="var(--art-water)" />
      <path d="M12 19a4 4 0 0 0 3 3.7" stroke="var(--art-pale)" />
    </>
  ),
  exercise: (
    <>
      <path d="M4.5 22v-9.500c2.2 1.7 4.8 1.4 6.5-.8l5.2 5.400c2 1.9 4.7 1.9 7.3 2.6 2.3.6 4 1.9 4 4.300Z" fill="var(--flame)" />
      <path d="M4.5 22v3.200h23V24" fill="var(--art-pale)" />
      <path d="M13 16.700l2-1.700M15.5 18.900l1.9-1.6" />
    </>
  ),
  sleep: (
    <>
      <path d="M20.5 21.500A10 10 0 0 1 13 5a11 11 0 1 0 14 14 10 10 0 0 1-6.5 2.500Z" fill="var(--art-dusk)" />
      <path d="M20 7h5.500L20 13h5.5" />
    </>
  ),
  journaling: (
    <>
      <rect x="6.5" y="5" width="17" height="22" rx="2.5" fill="var(--art-pale)" />
      <path d="M11 5v22" />
      <path d="M14.5 11h5M14.5 15h3" />
      <path d="M27.5 13.500l-7.5 8.5-.8 3.3 3.1-1.3 7.2-8.300Z" fill="var(--flame)" />
    </>
  ),
  reading: (
    <>
      <path d="M16 9c-3-2.2-7-2.8-12-2.300v17c5-.5 9 .1 12 2.3 3-2.2 7-2.8 12-2.300v-17C23 6.2 19 6.8 16 9Z" fill="var(--art-pale)" />
      <path d="M16 9v17" />
      <path d="M7.5 11.500c2-.1 3.7.1 5 .7M7.5 15.500c2-.1 3.7.1 5 .7M19.5 12.200c1.3-.6 3-.8 5-.7M19.5 16.200c1.3-.6 3-.8 5-.7" />
    </>
  ),
  outside: (
    <>
      <circle cx="23.5" cy="9" r="4" fill="var(--flame)" />
      <path d="M12.5 23.500V28" />
      <path d="M12.5 4l5 7h-2.500l4.5 6.300h-2.700l4.2 6.200H4l4.2-6.200H5.500L10 11H7.500Z" fill="var(--art-leaf)" />
      <path d="M4 28h24" />
    </>
  ),
  deep_work: (
    <>
      <circle cx="16" cy="16" r="11.5" fill="var(--art-pale)" />
      <circle cx="16" cy="16" r="7" fill="var(--art-dusk)" />
      <circle cx="16" cy="16" r="2.8" fill="var(--flame)" />
    </>
  ),
};

/** Whether a habit template has its own drawing; a template this build does not know keeps its name's emoji. */
export const hasTemplateIcon = (key: string): boolean => Object.hasOwn(art, key);

/** The drawing of a habit template, by its `key`. */
export function TemplateIcon({ templateKey }: { templateKey: string }) {
  return <DrawnIcon className="size-[32px]">{art[templateKey]}</DrawnIcon>;
}
