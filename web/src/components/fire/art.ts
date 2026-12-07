/**
 * The campfire's path data, copied from the marketing site's sprites (`ember-site`, `src/components/CampSprites.astro`:
 * `s-stone`, `s-log`, `s-fire`, `f-back`, `f-main`, `f-side`). Carry a change to those symbols over by hand.
 * Bed parts are drawn around the fire's centre on the ground (0, 0); flame parts keep the site's 64-unit flame box.
 */

/** `s-stone`: body, shadow side and moonlit rim. */
export const stone = {
  body: 'M-8 0C-9-5-5-9 0-9C6-9 9-5 8-1C7 1-7 1-8 0Z',
  shade: 'M8-1C7 1-7 1-8 0C-3-1 4-2 7-5C8-4 8-2 8-1Z',
  rim: 'M-6-5C-5-7-2-8 1-8C-1-7-4-6-5-4Z',
} as const;

/** `s-log`: bark body, shadow side and grain, the lit end grain with its ring, the charred tip and its glowing crack. */
export const log = {
  body: 'M4-5.5H66a5.5 5.5 0 0 1 0 11H4Z',
  shade: 'M4 1.5H71.3A5.5 5.5 0 0 1 66 5.5H4Z',
  grain: 'M18-2h12M38 2.5h14M50-3h8M26 3h6',
  end: 'M66-5.5a3.4 5.5 0 0 1 0 11a3.4 5.5 0 0 1 0-11Z',
  ring: 'M66-2.6a1.6 2.6 0 1 1 0 5.2a1.6 2.6 0 1 1 0-5.2',
  char: 'M0-5.5H11L8.6-2L11 1L7.6 5.5H0a5.5 5.5 0 0 1 0-11Z',
  crack: 'M3-1.5h5M5 2h4',
} as const;

/** `s-fire`'s ash bed under the stones. */
export const ash = 'M-46 0C-40-9 40-9 46 0C40 8-40 8-46 0Z';

/** `s-fire`'s glowing coal bed between the back and front logs. */
export const coal = 'M-26-3C-20-10 20-10 26-3C18 2-18 2-26-3Z';

/** `s-fire`'s placements, in its paint order around the coal bed: back stones and back teepee logs, then the lying logs, the front teepee logs and the front stones. */
export const bed = {
  backStones: [
    'translate(-36 -7) scale(.8)',
    'translate(-14 -10) scale(.75)',
    'translate(12 -10) scale(.8)',
    'translate(35 -7) scale(.75)',
  ],
  backTeepee: [
    'translate(0 -34) scale(-.5 .5) rotate(74)',
    'translate(0 -34) scale(.48) rotate(102)',
  ],
  lyingLogs: ['translate(-6 -3) scale(-.66 .66) rotate(5)', 'translate(6 -2) scale(.66) rotate(3)'],
  frontTeepee: [
    'translate(0 -34) scale(-.63 .63) rotate(47)',
    'translate(0 -34) scale(.63) rotate(47)',
  ],
  frontStones: [
    'translate(-42 1) scale(.8 .75)',
    'translate(-22 5) scale(.9 .8)',
    'translate(1 7) scale(.85 .75)',
    'translate(23 5) scale(.95 .8)',
    'translate(42 1) scale(.75 .7)',
  ],
} as const;

/**
 * The flame tongues in the site's flame box (x 16 to 48, tip at y 2, base at y 54, centred on x = 32): `f-back`, the
 * logo's `f-main` (outer and core), and `f-side` split into its left and right tongue so each can move from its own base.
 */
export const flame = {
  back: 'M32 2C38 14 43 26 41 38C39 46 25 46 23 38C21 27 27 14 32 2Z',
  outer:
    'M32 4C36 14 48 22 48 38A16 16 0 0 1 16 38C16 29 21 23 25 18C26 23 28 26 30.5 27C30 19 30.5 11 32 4Z',
  core: 'M32 30C35.5 34.5 40 37.5 40 43.5A8 8 0 0 1 24 43.5C24 38.5 28 35 32 30Z',
  sideLeft: 'M20 46C15 39 16 31 20 25C21 32 23 36 26 41Z',
  sideRight: 'M44 46C49 39 48 32 44 26C43 33 41 37 38 42Z',
} as const;
