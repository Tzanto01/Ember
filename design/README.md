# Ember design directions

Four drop-in themes for the React web app, plus the shared layout they all use. Nothing here is picked yet.

| File | What it is |
| --- | --- |
| `layout.md` | Layout and information architecture for every screen (team `react` builds this once) |
| `references.md` | Reference dossier (free sources, license notes) |
| `../web/src/themes/{hearthlight,fieldnotes,tidepool,marigold}.css` | One theme per direction, every token from `docs/contracts/design-tokens-v1.md` |
| `contrast.mjs` | Checks every theme in `web/src/themes/` (Hearth too): required tokens, every contrast pair in light and dark, reward keyword, no red or pink |
| `storyboard/index.html` | Self-contained storyboard, generated from the theme files by `storyboard/build.mjs` |
| `storyboard/app.css` | Storyboard-only CSS that illustrates `layout.md`; not the reference for behaviour (for example, when the reward plays is defined in `layout.md` section 7) |
| `storyboard/shots/*.png` | Headless exports, one per direction and screen (360 px and desktop, light and dark) |

## Directions

| Direction | Feel | Edges and depth | Day cells | Density | Reward | Fonts |
| --- | --- | --- | --- | --- | --- | --- |
| Hearthlight (Hearth evolved) | Campfire at dusk: warm paper by day, ink violet by night | no border, soft shadow, 16px radius | round | 4px | `glow`, 420 ms | Nunito |
| Fieldnotes | Pocket notebook: grounded, quiet, literary | 1px hairline, no shadow, 6px radius | square (3px) | 4px | `fill`, 440 ms | Fraunces + Atkinson Hyperlegible Next |
| Tidepool | Morning by the water: cool, airy, unhurried | 1px, faint shadow, 18px radius | squircle (14px) | 5px | `rise`, 480 ms | Lexend |
| Marigold | Sticker sheet: playful, confident, high contrast | 2px ink border, hard offset shadow, 12px radius | 6px corners | 4px | `fill`, 300 ms | Bricolage Grotesque + Figtree |

Neutral comparison (no recommendation):

| | Hearthlight | Fieldnotes | Tidepool | Marigold |
| --- | --- | --- | --- | --- |
| Closest to today's app | yes | no | no | no |
| Stimulation level | low-medium | lowest | low | highest |
| Brand warmth ("ember") | strongest | medium | weakest (flame and notices are the only warm colours) | medium |
| States readable at a glance | good | good | good | strongest (ink outlines) |
| Font weight to ship (Latin) | 38 KB | 69 KB | 39 KB | 60 KB |
| Main risk | least new | journal more than app | cool, more scrolling | busy for sensory-sensitive users |

The full annotations (mood, palette, type, motion, what it optimizes for, risks, token-driven differences) are in the storyboard.

## Fonts

All SIL OFL 1.1, self-hosted from Fontsource (CSP `default-src 'self'` holds), Latin subset in the storyboard. At pick time the department lead adds the package(s) to `web/package.json` and the import line(s) to `web/src/themes/index.ts`.

| Theme | Package (version used here) | Import for `web/src/themes/index.ts` |
| --- | --- | --- |
| hearthlight | `@fontsource-variable/nunito` 5.3.0 | `import '@fontsource-variable/nunito/wght.css';` |
| fieldnotes | `@fontsource-variable/fraunces` 5.3.0, `@fontsource-variable/atkinson-hyperlegible-next` 5.3.0 | `import '@fontsource-variable/fraunces/wght.css';` and `import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';` |
| tidepool | `@fontsource-variable/lexend` 5.3.0 | `import '@fontsource-variable/lexend/wght.css';` |
| marigold | `@fontsource-variable/bricolage-grotesque` 5.3.0, `@fontsource-variable/figtree` 5.3.0 | `import '@fontsource-variable/bricolage-grotesque/wght.css';` and `import '@fontsource-variable/figtree/wght.css';` |

The theme files name the families as Fontsource registers them (`'Nunito Variable'`, …) with system fallbacks last, so a theme still renders before its font package is added.

## Applying a pick (department lead)

1. `web/src/themes/index.css`: `@import './<id>.css';`. `web/src/themes/index.ts`: the font import(s) above.
2. Outside CSS (contract "How a theme plugs in"): `theme-color` metas, manifest `theme_color` / `background_color`, Android status bar and splash. Use the theme's `--background` (light and dark). Flame colours change in every direction, so re-render the flame icons from `--flame` / `--flame-core`.

## Run

```sh
cd design
bun install
node contrast.mjs            # add --readme to refresh the table below; extra CSS paths may be passed
bun storyboard/build.mjs     # writes storyboard/index.html (fails above 4 MB)
bun storyboard/shots.mjs     # needs Node 20+ or bun, and a cached Playwright Chromium (no download)
```

## Contrast

Every pair from the contract, light and dark, for every theme file in `web/src/themes/`.

<!-- contrast:start -->
| Theme | Pairs | Light min | Dark min | Result |
| --- | --- | --- | --- | --- |
| fieldnotes | 59 × 2 | 1.04× | 1.05× | pass |
| hearthlight | 59 × 2 | 1.02× | 1.08× | pass |
| marigold | 59 × 2 | 1.05× | 1.05× | pass |
| tidepool | 59 × 2 | 1.03× | 1.05× | pass |

"min" is the smallest ratio divided by its required minimum (1.00× = exactly at the bar).

### fieldnotes

| Pair | Kind | Light | Dark |
| --- | --- | --- | --- |
| foreground on background | text 4.5:1 | 14.37 | 14.53 |
| card-foreground on card | text 4.5:1 | 15.32 | 12.96 |
| popover-foreground on popover | text 4.5:1 | 15.32 | 12.20 |
| primary-foreground on primary | text 4.5:1 | 7.51 | 10.62 |
| primary on background | text 4.5:1 | 7.05 | 10.51 |
| primary on card | text 4.5:1 | 7.51 | 9.37 |
| primary on notice | text 4.5:1 | 6.68 | 8.32 |
| primary on muted | text 4.5:1 | 6.48 | 8.40 |
| primary on accent | text 4.5:1 | 6.32 | 7.94 |
| secondary-foreground on secondary | text 4.5:1 | 11.98 | 10.98 |
| muted-foreground on background | text 4.5:1 | 6.67 | 8.33 |
| muted-foreground on card | text 4.5:1 | 7.11 | 7.43 |
| muted-foreground on muted | text 4.5:1 | 6.13 | 6.66 |
| muted-foreground on accent | text 4.5:1 | 5.98 | 6.29 |
| muted-foreground on secondary | text 4.5:1 | 5.98 | 6.29 |
| accent-foreground on accent | text 4.5:1 | 12.88 | 10.98 |
| input on background | ui 3:1 | 4.17 | 4.55 |
| input on card | ui 3:1 | 4.45 | 4.06 |
| ring on background | ui 3:1 | 6.72 | 8.97 |
| ring on card | ui 3:1 | 7.16 | 8.00 |
| destructive on background | text 4.5:1 | 6.55 | 10.49 |
| destructive on card | text 4.5:1 | 6.99 | 9.35 |
| destructive-foreground on destructive | text 4.5:1 | 6.99 | 10.60 |
| notice-foreground on notice | text 4.5:1 | 7.69 | 9.20 |
| notice-border on notice | ui 3:1 | 3.41 | 3.56 |
| success-foreground on success | text 4.5:1 | 6.88 | 9.30 |
| success on background | ui 3:1 | 6.45 | 9.20 |
| done-foreground on done | text 4.5:1 | 5.61 | 8.10 |
| done on card | ui 3:1 | 5.53 | 7.15 |
| heat-1 on card | ui 3:1 | 3.13 | 3.15 |
| heat-2 on card | ui 3:1 | 4.18 | 4.83 |
| lowday-foreground on lowday | text 4.5:1 | 6.78 | 7.84 |
| paused on card | ui 3:1 | 4.10 | 4.04 |
| pending on card | ui 3:1 | 7.16 | 8.00 |
| empty on card | ui 3:1 | 3.77 | 4.06 |
| beforestart on card | text 4.5:1 | 5.74 | 5.55 |
| chart-1 on card | ui 3:1 | 5.53 | 7.15 |
| chart-2 on card | ui 3:1 | 5.71 | 7.21 |
| chart-3 on card | ui 3:1 | 4.20 | 8.44 |
| dawn-scene-ink on dawn-sky-1 | text 4.5:1 | 11.04 | 11.04 |
| dawn-scene-soft on dawn-sky-1 | text 4.5:1 | 7.99 | 7.99 |
| dawn-scene-ink on dawn-sky-2 | text 4.5:1 | 12.43 | 12.43 |
| dawn-scene-soft on dawn-sky-2 | text 4.5:1 | 9.00 | 9.00 |
| dawn-scene-ink on dawn-sky-3 | text 4.5:1 | 13.24 | 13.24 |
| dawn-scene-soft on dawn-sky-3 | text 4.5:1 | 9.59 | 9.59 |
| day-scene-ink on day-sky-1 | text 4.5:1 | 11.22 | 11.22 |
| day-scene-soft on day-sky-1 | text 4.5:1 | 8.08 | 8.08 |
| day-scene-ink on day-sky-2 | text 4.5:1 | 12.72 | 12.72 |
| day-scene-soft on day-sky-2 | text 4.5:1 | 9.16 | 9.16 |
| day-scene-ink on day-sky-3 | text 4.5:1 | 13.52 | 13.52 |
| day-scene-soft on day-sky-3 | text 4.5:1 | 9.74 | 9.74 |
| dusk-scene-ink on dusk-sky-1 | text 4.5:1 | 10.82 | 10.82 |
| dusk-scene-soft on dusk-sky-1 | text 4.5:1 | 9.89 | 9.89 |
| dusk-scene-ink on dusk-sky-2 | text 4.5:1 | 6.31 | 6.31 |
| dusk-scene-soft on dusk-sky-2 | text 4.5:1 | 5.77 | 5.77 |
| night-scene-ink on night-sky-1 | text 4.5:1 | 16.59 | 16.59 |
| night-scene-soft on night-sky-1 | text 4.5:1 | 11.74 | 11.74 |
| night-scene-ink on night-sky-2 | text 4.5:1 | 14.18 | 14.18 |
| night-scene-soft on night-sky-2 | text 4.5:1 | 10.03 | 10.03 |

### hearthlight

| Pair | Kind | Light | Dark |
| --- | --- | --- | --- |
| foreground on background | text 4.5:1 | 14.79 | 15.78 |
| card-foreground on card | text 4.5:1 | 15.67 | 13.90 |
| popover-foreground on popover | text 4.5:1 | 15.67 | 13.13 |
| primary-foreground on primary | text 4.5:1 | 5.22 | 9.29 |
| primary on background | text 4.5:1 | 5.01 | 9.29 |
| primary on card | text 4.5:1 | 5.31 | 8.19 |
| primary on notice | text 4.5:1 | 4.64 | 7.12 |
| primary on muted | text 4.5:1 | 4.64 | 7.26 |
| primary on accent | text 4.5:1 | 4.63 | 6.44 |
| secondary-foreground on secondary | text 4.5:1 | 11.90 | 11.51 |
| muted-foreground on background | text 4.5:1 | 6.71 | 8.87 |
| muted-foreground on card | text 4.5:1 | 7.11 | 7.82 |
| muted-foreground on muted | text 4.5:1 | 6.21 | 6.93 |
| muted-foreground on accent | text 4.5:1 | 6.20 | 6.14 |
| muted-foreground on secondary | text 4.5:1 | 6.21 | 6.47 |
| accent-foreground on accent | text 4.5:1 | 13.67 | 10.93 |
| input on background | ui 3:1 | 3.42 | 4.65 |
| input on card | ui 3:1 | 3.62 | 4.09 |
| ring on background | ui 3:1 | 14.79 | 15.78 |
| ring on card | ui 3:1 | 15.67 | 13.90 |
| destructive on background | text 4.5:1 | 6.85 | 10.87 |
| destructive on card | text 4.5:1 | 7.25 | 9.58 |
| destructive-foreground on destructive | text 4.5:1 | 7.13 | 10.87 |
| notice-foreground on notice | text 4.5:1 | 7.50 | 9.22 |
| notice-border on notice | ui 3:1 | 3.47 | 3.55 |
| success-foreground on success | text 4.5:1 | 6.13 | 9.57 |
| success on background | ui 3:1 | 5.89 | 9.57 |
| done-foreground on done | text 4.5:1 | 4.60 | 7.97 |
| done on card | ui 3:1 | 4.61 | 7.02 |
| heat-1 on card | ui 3:1 | 3.07 | 3.24 |
| heat-2 on card | ui 3:1 | 3.72 | 4.84 |
| lowday-foreground on lowday | text 4.5:1 | 7.78 | 7.74 |
| paused on card | ui 3:1 | 3.93 | 4.09 |
| pending on card | ui 3:1 | 4.61 | 8.19 |
| empty on card | ui 3:1 | 3.35 | 4.09 |
| beforestart on card | text 4.5:1 | 5.97 | 6.06 |
| chart-1 on card | ui 3:1 | 4.61 | 7.02 |
| chart-2 on card | ui 3:1 | 4.97 | 7.16 |
| chart-3 on card | ui 3:1 | 4.61 | 7.59 |
| dawn-scene-ink on dawn-sky-1 | text 4.5:1 | 10.15 | 10.15 |
| dawn-scene-soft on dawn-sky-1 | text 4.5:1 | 7.35 | 7.35 |
| dawn-scene-ink on dawn-sky-2 | text 4.5:1 | 11.52 | 11.52 |
| dawn-scene-soft on dawn-sky-2 | text 4.5:1 | 8.34 | 8.34 |
| dawn-scene-ink on dawn-sky-3 | text 4.5:1 | 12.89 | 12.89 |
| dawn-scene-soft on dawn-sky-3 | text 4.5:1 | 9.33 | 9.33 |
| day-scene-ink on day-sky-1 | text 4.5:1 | 10.58 | 10.58 |
| day-scene-soft on day-sky-1 | text 4.5:1 | 7.62 | 7.62 |
| day-scene-ink on day-sky-2 | text 4.5:1 | 12.74 | 12.74 |
| day-scene-soft on day-sky-2 | text 4.5:1 | 9.18 | 9.18 |
| day-scene-ink on day-sky-3 | text 4.5:1 | 13.60 | 13.60 |
| day-scene-soft on day-sky-3 | text 4.5:1 | 9.79 | 9.79 |
| dusk-scene-ink on dusk-sky-1 | text 4.5:1 | 11.19 | 11.19 |
| dusk-scene-soft on dusk-sky-1 | text 4.5:1 | 10.23 | 10.23 |
| dusk-scene-ink on dusk-sky-2 | text 4.5:1 | 6.10 | 6.10 |
| dusk-scene-soft on dusk-sky-2 | text 4.5:1 | 5.58 | 5.58 |
| night-scene-ink on night-sky-1 | text 4.5:1 | 17.04 | 17.04 |
| night-scene-soft on night-sky-1 | text 4.5:1 | 12.06 | 12.06 |
| night-scene-ink on night-sky-2 | text 4.5:1 | 14.48 | 14.48 |
| night-scene-soft on night-sky-2 | text 4.5:1 | 10.25 | 10.25 |

### marigold

| Pair | Kind | Light | Dark |
| --- | --- | --- | --- |
| foreground on background | text 4.5:1 | 16.03 | 16.01 |
| card-foreground on card | text 4.5:1 | 17.09 | 14.28 |
| popover-foreground on popover | text 4.5:1 | 17.09 | 13.49 |
| primary-foreground on primary | text 4.5:1 | 14.32 | 11.62 |
| primary on background | text 4.5:1 | 14.82 | 11.62 |
| primary on card | text 4.5:1 | 15.80 | 10.36 |
| primary on notice | text 4.5:1 | 13.03 | 8.61 |
| primary on muted | text 4.5:1 | 13.68 | 9.19 |
| primary on accent | text 4.5:1 | 12.28 | 8.00 |
| secondary-foreground on secondary | text 4.5:1 | 11.67 | 10.23 |
| muted-foreground on background | text 4.5:1 | 7.86 | 9.25 |
| muted-foreground on card | text 4.5:1 | 8.38 | 8.24 |
| muted-foreground on muted | text 4.5:1 | 7.25 | 7.32 |
| muted-foreground on accent | text 4.5:1 | 6.51 | 6.37 |
| muted-foreground on secondary | text 4.5:1 | 5.72 | 5.91 |
| accent-foreground on accent | text 4.5:1 | 13.29 | 11.03 |
| input on background | ui 3:1 | 14.82 | 6.92 |
| input on card | ui 3:1 | 15.80 | 6.17 |
| ring on background | ui 3:1 | 6.24 | 8.53 |
| ring on card | ui 3:1 | 6.65 | 7.61 |
| destructive on background | text 4.5:1 | 6.78 | 11.23 |
| destructive on card | text 4.5:1 | 7.23 | 10.02 |
| destructive-foreground on destructive | text 4.5:1 | 6.94 | 11.23 |
| notice-foreground on notice | text 4.5:1 | 8.33 | 9.52 |
| notice-border on notice | ui 3:1 | 8.33 | 5.09 |
| success-foreground on success | text 4.5:1 | 6.76 | 9.58 |
| success on background | ui 3:1 | 6.61 | 9.58 |
| done-foreground on done | text 4.5:1 | 10.15 | 11.23 |
| done on card | ui 3:1 | 14.89 | 10.02 |
| heat-1 on card | ui 3:1 | 3.14 | 3.16 |
| heat-2 on card | ui 3:1 | 7.07 | 5.91 |
| lowday-foreground on lowday | text 4.5:1 | 8.69 | 7.75 |
| paused on card | ui 3:1 | 7.36 | 5.09 |
| pending on card | ui 3:1 | 15.80 | 10.36 |
| empty on card | ui 3:1 | 5.93 | 4.52 |
| beforestart on card | text 4.5:1 | 6.75 | 6.65 |
| chart-1 on card | ui 3:1 | 14.89 | 10.02 |
| chart-2 on card | ui 3:1 | 7.63 | 7.28 |
| chart-3 on card | ui 3:1 | 4.00 | 8.08 |
| dawn-scene-ink on dawn-sky-1 | text 4.5:1 | 10.46 | 10.46 |
| dawn-scene-soft on dawn-sky-1 | text 4.5:1 | 7.57 | 7.57 |
| dawn-scene-ink on dawn-sky-2 | text 4.5:1 | 11.91 | 11.91 |
| dawn-scene-soft on dawn-sky-2 | text 4.5:1 | 8.62 | 8.62 |
| dawn-scene-ink on dawn-sky-3 | text 4.5:1 | 12.61 | 12.61 |
| dawn-scene-soft on dawn-sky-3 | text 4.5:1 | 9.13 | 9.13 |
| day-scene-ink on day-sky-1 | text 4.5:1 | 10.01 | 10.01 |
| day-scene-soft on day-sky-1 | text 4.5:1 | 7.21 | 7.21 |
| day-scene-ink on day-sky-2 | text 4.5:1 | 12.47 | 12.47 |
| day-scene-soft on day-sky-2 | text 4.5:1 | 8.98 | 8.98 |
| day-scene-ink on day-sky-3 | text 4.5:1 | 12.93 | 12.93 |
| day-scene-soft on day-sky-3 | text 4.5:1 | 9.31 | 9.31 |
| dusk-scene-ink on dusk-sky-1 | text 4.5:1 | 12.13 | 12.13 |
| dusk-scene-soft on dusk-sky-1 | text 4.5:1 | 11.09 | 11.09 |
| dusk-scene-ink on dusk-sky-2 | text 4.5:1 | 6.67 | 6.67 |
| dusk-scene-soft on dusk-sky-2 | text 4.5:1 | 6.10 | 6.10 |
| night-scene-ink on night-sky-1 | text 4.5:1 | 17.34 | 17.34 |
| night-scene-soft on night-sky-1 | text 4.5:1 | 12.27 | 12.27 |
| night-scene-ink on night-sky-2 | text 4.5:1 | 14.91 | 14.91 |
| night-scene-soft on night-sky-2 | text 4.5:1 | 10.55 | 10.55 |

### tidepool

| Pair | Kind | Light | Dark |
| --- | --- | --- | --- |
| foreground on background | text 4.5:1 | 13.70 | 15.34 |
| card-foreground on card | text 4.5:1 | 14.80 | 13.78 |
| popover-foreground on popover | text 4.5:1 | 14.80 | 13.01 |
| primary-foreground on primary | text 4.5:1 | 6.67 | 10.80 |
| primary on background | text 4.5:1 | 6.26 | 10.80 |
| primary on card | text 4.5:1 | 6.77 | 9.70 |
| primary on notice | text 4.5:1 | 5.92 | 8.37 |
| primary on muted | text 4.5:1 | 5.77 | 8.60 |
| primary on accent | text 4.5:1 | 5.62 | 7.97 |
| secondary-foreground on secondary | text 4.5:1 | 11.42 | 11.32 |
| muted-foreground on background | text 4.5:1 | 6.19 | 8.86 |
| muted-foreground on card | text 4.5:1 | 6.69 | 7.96 |
| muted-foreground on muted | text 4.5:1 | 5.70 | 7.06 |
| muted-foreground on accent | text 4.5:1 | 5.56 | 6.54 |
| muted-foreground on secondary | text 4.5:1 | 5.56 | 6.54 |
| accent-foreground on accent | text 4.5:1 | 12.30 | 11.32 |
| input on background | ui 3:1 | 3.58 | 4.67 |
| input on card | ui 3:1 | 3.86 | 4.19 |
| ring on background | ui 3:1 | 13.70 | 15.34 |
| ring on card | ui 3:1 | 14.80 | 13.78 |
| destructive on background | text 4.5:1 | 6.40 | 10.72 |
| destructive on card | text 4.5:1 | 6.91 | 9.63 |
| destructive-foreground on destructive | text 4.5:1 | 6.81 | 10.72 |
| notice-foreground on notice | text 4.5:1 | 7.49 | 9.20 |
| notice-border on notice | ui 3:1 | 3.47 | 3.55 |
| success-foreground on success | text 4.5:1 | 6.39 | 9.43 |
| success on background | ui 3:1 | 6.00 | 9.43 |
| done-foreground on done | text 4.5:1 | 5.45 | 8.53 |
| done on card | ui 3:1 | 5.45 | 7.67 |
| heat-1 on card | ui 3:1 | 3.09 | 3.15 |
| heat-2 on card | ui 3:1 | 4.12 | 5.02 |
| lowday-foreground on lowday | text 4.5:1 | 6.46 | 7.52 |
| paused on card | ui 3:1 | 3.87 | 4.19 |
| pending on card | ui 3:1 | 5.45 | 9.70 |
| empty on card | ui 3:1 | 3.57 | 4.19 |
| beforestart on card | text 4.5:1 | 5.64 | 5.95 |
| chart-1 on card | ui 3:1 | 5.45 | 7.67 |
| chart-2 on card | ui 3:1 | 4.92 | 7.25 |
| chart-3 on card | ui 3:1 | 4.01 | 8.64 |
| dawn-scene-ink on dawn-sky-1 | text 4.5:1 | 10.32 | 10.32 |
| dawn-scene-soft on dawn-sky-1 | text 4.5:1 | 7.47 | 7.47 |
| dawn-scene-ink on dawn-sky-2 | text 4.5:1 | 11.82 | 11.82 |
| dawn-scene-soft on dawn-sky-2 | text 4.5:1 | 8.56 | 8.56 |
| dawn-scene-ink on dawn-sky-3 | text 4.5:1 | 13.23 | 13.23 |
| dawn-scene-soft on dawn-sky-3 | text 4.5:1 | 9.58 | 9.58 |
| day-scene-ink on day-sky-1 | text 4.5:1 | 10.29 | 10.29 |
| day-scene-soft on day-sky-1 | text 4.5:1 | 7.41 | 7.41 |
| day-scene-ink on day-sky-2 | text 4.5:1 | 12.38 | 12.38 |
| day-scene-soft on day-sky-2 | text 4.5:1 | 8.91 | 8.91 |
| day-scene-ink on day-sky-3 | text 4.5:1 | 13.71 | 13.71 |
| day-scene-soft on day-sky-3 | text 4.5:1 | 9.87 | 9.87 |
| dusk-scene-ink on dusk-sky-1 | text 4.5:1 | 11.77 | 11.77 |
| dusk-scene-soft on dusk-sky-1 | text 4.5:1 | 10.76 | 10.76 |
| dusk-scene-ink on dusk-sky-2 | text 4.5:1 | 6.64 | 6.64 |
| dusk-scene-soft on dusk-sky-2 | text 4.5:1 | 6.07 | 6.07 |
| night-scene-ink on night-sky-1 | text 4.5:1 | 17.23 | 17.23 |
| night-scene-soft on night-sky-1 | text 4.5:1 | 12.19 | 12.19 |
| night-scene-ink on night-sky-2 | text 4.5:1 | 14.59 | 14.59 |
| night-scene-soft on night-sky-2 | text 4.5:1 | 10.33 | 10.33 |
<!-- contrast:end -->
