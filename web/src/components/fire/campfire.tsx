import { useAnimate } from 'motion/react';
import { useEffect } from 'react';
import { useSvgId } from '@/components/habit-visuals/pictures/shared';
import { themeSeconds } from '@/components/today/reward';
import { cn } from '@/lib/utils';
import { ash, bed, coal, flame, log, stone } from './art';
import type { FireState } from './fire-state';
import './fire.css';

/**
 * One flare of the flame. A new value plays it once: `n` counts flares, `burst` sends three sparks from the tip (only
 * when the fire enters `full`), `grow` raises the flame from its base (when it had no flame before). It starts after
 * `delayMs`, so it can wait for what lights it.
 */
export interface Flare {
  n: number;
  burst: boolean;
  grow: boolean;
  delayMs?: number;
}

const forcedColors = () => window.matchMedia?.('(forced-colors: active)').matches;

/** How long `flare` takes from the moment it is asked for, its burst included; 0 in forced colours, where it never plays. */
export function flareMs({ burst: sparks, delayMs = 0 }: Flare): number {
  if (forcedColors()) return 0;
  const duration = themeSeconds('--ember-dur-slow', 0.42);
  return delayMs + 1000 * (sparks ? duration * 2.8 + 0.14 : duration);
}

const burst: readonly (readonly [x: number, y: number])[] = [
  [-6, -16],
  [1, -21],
  [6, -15],
];

export interface CampfireProps {
  state: FireState;
  flare?: Flare;
  /** A soft radial light behind the fire; off where the page draws its own (the moment). */
  glow?: boolean;
  /** `small` drops the char bands, grain and moonlit rims and keeps three front stones, for drawings near 96 px. */
  detail?: 'full' | 'small';
  /** Sizes the square drawing, for example `size-[64px]`. */
  className?: string;
}

const smallStones = bed.frontStones.filter((_, i) => i % 2 === 0);

function Stone({ transform }: { transform: string }) {
  return (
    <g className="fire-stone" transform={transform}>
      <path className="fire-body" d={stone.body} />
      <path className="fire-shade" d={stone.shade} />
      <path className="fire-rim" d={stone.rim} />
    </g>
  );
}

function Log({ transform, teepee = false }: { transform: string; teepee?: boolean }) {
  return (
    <g transform={transform} className={teepee ? 'fire-teepee' : undefined}>
      <g className="fire-bark">
        <path className="fire-body" d={log.body} />
        <path className="fire-shade" d={log.shade} />
        <path className="fire-grain" d={log.grain} />
      </g>
      <g className="fire-wood">
        <path className="fire-lit" d={log.end} />
        <path className="fire-grain" d={log.ring} />
      </g>
      <path className="fire-char" d={log.char} />
      <path className="fire-crack" d={log.crack} />
    </g>
  );
}

/**
 * The app's campfire, the marketing site's fire drawn as one square SVG: a stone ring with teepee and lying logs over a
 * coal bed, and flame tongues by `state` (none for `embers` and `banked`, three for `kindled`, five and sparks for `full`).
 * Decorative and hidden in calm mode. The root is the `<svg>` itself, so a parent can size it as its direct child.
 * Without a reduced-motion request the tongues and sparks lick for about 20 s and settle on their resting shape, while
 * the coals' glow and, on an `embers` or `banked` day, the fire's light keep breathing on slow CSS loops; each new
 * `flare` value plays one flare of the flame from its base. Nothing moves in forced colours.
 */
export function Campfire({ state, flare, glow = true, detail = 'full', className }: CampfireProps) {
  const glowId = useSvgId();
  const small = detail === 'small';
  const [scope, animate] = useAnimate<SVGSVGElement>();
  useEffect(() => {
    if (!flare || forcedColors()) return;
    const duration = themeSeconds('--ember-dur-slow', 0.42);
    const delay = (flare.delayMs ?? 0) / 1000;
    void animate(
      '.fire-flame',
      { scale: [flare.grow ? 0 : 1, 1.1, 1] },
      { duration, delay, ease: 'easeOut' },
    );
    if (!flare.burst) return;
    burst.forEach(([x, y], i) => {
      void animate(
        `.fire-burst circle:nth-child(${String(i + 1)})`,
        { opacity: [1, 1, 0], x: [0, x], y: [0, y] },
        { duration: duration * 2.4, delay: delay + duration * 0.4 + i * 0.07, ease: 'easeOut' },
      );
    });
  }, [flare, animate]);
  return (
    <svg
      ref={scope}
      viewBox="-43 -77 86 86"
      aria-hidden="true"
      focusable="false"
      data-calm-hide
      data-fire-state={state}
      data-fire-detail={detail}
      className={cn('fire overflow-visible', className)}
    >
      {glow && (
        <>
          <defs>
            <radialGradient id={glowId}>
              <stop offset="0" className="fire-glow-in" />
              <stop offset="0.45" className="fire-glow-mid" />
              <stop offset="1" className="fire-glow-out" />
            </radialGradient>
          </defs>
          <circle className="fire-glow" cx="0" cy="-18" r="42" fill={`url(#${glowId})`} />
        </>
      )}
      <path className="fire-ash" d={ash} />
      {!small && bed.backStones.map((t) => <Stone key={t} transform={t} />)}
      {bed.backTeepee.map((t) => (
        <Log key={t} transform={t} teepee />
      ))}
      <path className="fire-coal" d={coal} />
      {bed.lyingLogs.map((t) => (
        <Log key={t} transform={t} />
      ))}
      {bed.frontTeepee.map((t) => (
        <Log key={t} transform={t} teepee />
      ))}
      {(small ? smallStones : bed.frontStones).map((t) => (
        <Stone key={t} transform={t} />
      ))}
      {glow && (
        <ellipse className="fire-pool" cx="0" cy="-4" rx="44" ry="16" fill={`url(#${glowId})`} />
      )}
      <g className="fire-flame">
        <g className="fire-size">
          <g transform="translate(-32 -60)">
            <path className="fire-back" d={flame.back} />
            <g transform="translate(-5 2)">
              <path className="fire-side fire-side--left" d={flame.sideLeft} />
            </g>
            <g transform="translate(5 2)">
              <path className="fire-side fire-side--right" d={flame.sideRight} />
            </g>
            <path className="fire-outer" d={flame.outer} />
            <path className="fire-core" d={flame.core} />
          </g>
        </g>
      </g>
      <g className="fire-sparks">
        <circle className="fire-spark" cx="-1.5" cy="-55" r="1.1" />
        <circle className="fire-spark fire-spark--late" cx="1.5" cy="-53" r="0.9" />
      </g>
      <g className="fire-burst">
        {burst.map(([x]) => (
          <circle key={x} cx="0" cy="-55" r="1.2" />
        ))}
      </g>
    </svg>
  );
}
