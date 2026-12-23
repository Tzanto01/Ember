import type { ReactNode, Ref } from 'react';
import { cn } from '@/lib/utils';
import type { DayPhase } from './day-phase';
import './scene.css';

const far =
  'M-1200 170C-1080 140 -980 150 -860 168C-720 190 -620 138 -480 142C-330 146 -110 238 0 196C120 150 210 168 320 176C450 186 540 122 680 128C800 134 860 176 960 166C1060 156 1110 132 1200 146V300H-1200Z';
const middle =
  'M-1200 214C-1040 196 -900 216 -760 222C-560 230 -420 196 -260 206C-160 212 -90 248 0 226C150 190 260 220 400 212C560 202 640 186 780 196C930 206 1040 196 1200 220V300H-1200Z';
const near =
  'M-1200 256C-980 240 -780 258 -560 250C-360 243 -140 282 0 262C180 236 330 262 520 252C720 242 880 236 1200 250V300H-1200Z';

const pine = ([x, y, h]: readonly [number, number, number]) =>
  `M${x} ${y}l${h * 0.3} ${-h * 0.38}h${-h * 0.12}l${h * 0.24} ${-h * 0.32}h${-h * 0.1}l${h * 0.2} ${-h * 0.3}l${h * 0.2} ${h * 0.3}h${-h * 0.1}l${h * 0.24} ${h * 0.32}h${-h * 0.12}l${h * 0.3} ${h * 0.38}Z`;

const wood = (trees: readonly (readonly [number, number, number])[]) => trees.map(pine).join('');
const pines = wood([
  [-1010, 214, 40], [-986, 214, 54], [-956, 216, 36], [-420, 211, 46], [-392, 209, 34], [-366, 208, 52],
  [380, 214, 34], [402, 212, 48], [428, 210, 38], [452, 208, 56], [484, 205, 40], [510, 203, 30],
  [1040, 206, 44], [1066, 208, 58], [1098, 210, 42], [1124, 213, 52], [1156, 216, 38],
]);
/** Where Today's words stand. */
const wordPines = wood([[724, 196, 32], [744, 196, 46], [772, 197, 36]]);

const stars = [
  [-1120, 48, 1.4], [-1010, 92, 1], [-890, 34, 1.6], [-770, 70, 1.1], [-640, 28, 1.3], [-520, 84, 1], [-400, 44, 1.5],
  [-280, 78, 1.1], [-150, 30, 1.2], [-40, 66, 1.4], [60, 40, 1.4], [150, 86, 1], [236, 30, 1.6], [330, 64, 1.1],
  [420, 26, 1.3], [520, 74, 1], [610, 36, 1.7], [700, 82, 1.1], [790, 28, 1.2], [905, 60, 1.5], [1010, 24, 1.1],
  [1130, 70, 1.3],
] as const;

const view = { viewBox: '-1200 0 2400 300', preserveAspectRatio: 'xMaxYMax slice', focusable: false } as const;

export interface DaySceneProps {
  /** Which sky and light it shows. */
  phase: DayPhase;
  /**
   * `today`: Today's header, full-bleed on phones and a wide card from `md`. `panel`: the brand panel beside sign-in.
   * `page`: behind the whole start screen. `moment`: behind "I need a moment", its fire in the middle.
   */
  variant: 'today' | 'panel' | 'page' | 'moment';
  /** What stands on the ground, sized by the scene: the campfire. */
  fire?: ReactNode;
  as?: 'div' | 'header';
  ref?: Ref<HTMLElement>;
  /** Hides `children` from assistive technology too. */
  decorative?: boolean;
  className?: string;
  /** Text and controls on the sky, in the phase's own text colours (`--scene-ink`, `--scene-soft`). */
  children?: ReactNode;
}

/**
 * Ember's one place at four times of day: sky, hills, pines and the ground the campfire stands on, in the theme's
 * `--{phase}-sky-*` and `--{phase}-land-*` colours. Everything but `children` and the fire is decorative, and nothing
 * in it moves by itself. Calm mode keeps the landscape in softer colours; forced colours hide it.
 */
export function DayScene({ phase, variant, fire, as: Root = 'div', ref, decorative, className, children }: DaySceneProps) {
  return (
    <Root
      ref={ref as Ref<HTMLDivElement>}
      aria-hidden={decorative || undefined}
      className={cn('day-scene', className)}
      data-variant={variant}
      data-phase={phase}
    >
      <div aria-hidden="true" className="scene-backdrop">
        <i className="scene-orb" />
        <svg {...view} className="scene-land scene-stars">
          {stars.map(([x, y, r]) => (
            <circle key={x} cx={x} cy={y} r={r} />
          ))}
        </svg>
        <svg {...view} className="scene-land">
          <path className="scene-far" d={far} />
          <g className="scene-middle">
            <path d={middle} />
            <path d={pines} />
            <path className="scene-word-pines" d={wordPines} />
          </g>
          <path className="scene-near" d={near} />
        </svg>
      </div>
      {fire && <div data-calm-hide className="scene-fire">{fire}</div>}
      {children && <div className="scene-content">{children}</div>}
    </Root>
  );
}
