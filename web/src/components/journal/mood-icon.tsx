import type { ReactNode } from 'react';
import { DrawnIcon, rays } from '@/components/drawn-icon';
import type { BuiltinMood } from '@/lib/models';

const cloud = 'M8.5 22a5 5 0 0 1-.6-9.96A7 7 0 0 1 21.4 11 5.6 5.6 0 0 1 22.6 22Z';
const smallCloud = 'M11.5 25a4.4 4.4 0 0 1-.4-8.78 6.2 6.2 0 0 1 11.9-.9A4.9 4.9 0 0 1 24 25Z';

const art: Record<BuiltinMood, ReactNode> = {
  low: (
    <>
      <path d={cloud} fill="var(--art-dusk)" transform="translate(0 -3)" />
      <path d="M11 22.5l-1.4 4M16 22.5l-1.4 4M21 22.5l-1.4 4" stroke="var(--art-rain)" />
    </>
  ),
  meh: (
    <>
      <path d={smallCloud} fill="var(--art-mist)" transform="translate(5 -6)" opacity="0.7" stroke="none" />
      <path d={cloud} fill="var(--art-mist)" transform="translate(-1 2)" />
    </>
  ),
  okay: (
    <>
      <circle cx="20" cy="11.5" r="5.5" fill="var(--flame)" />
      <path d={cloud} fill="var(--art-pale)" transform="translate(-1 4)" />
    </>
  ),
  good: (
    <>
      <path d={rays(17, 13.5, 9.5, 12, 7, 170, 200)} stroke="var(--flame)" />
      <circle cx="17" cy="13.5" r="6.8" fill="var(--flame)" />
      <path d={smallCloud} fill="var(--art-pale)" transform="translate(-7 3) scale(0.96)" />
    </>
  ),
  great: (
    <>
      <path d={rays(16, 16, 10.6, 13.6, 8, 22.5)} stroke="var(--flame)" />
      <circle cx="16" cy="16" r="7.4" fill="var(--flame)" />
      <circle cx="16" cy="16" r="3.8" fill="var(--flame-core)" stroke="none" />
    </>
  ),
};

/** The drawing of a built-in mood: rain, clouds, a sun behind a cloud, up to a clear sun. */
export function MoodIcon({ mood }: { mood: BuiltinMood }) {
  return <DrawnIcon className="size-[26px]">{art[mood]}</DrawnIcon>;
}
