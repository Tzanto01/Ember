/**
 * Renders the Discord bot's pictures into `src/Ember.Bot/Discord/Art`: the campfire's four states from the app's own
 * <Campfire>, the day marks the bot uploads as its application's emoji, and the circle of the app's breathing player at
 * the pace of its slow breathing. All use Hearthlight's dark tokens, because Discord is dark for most people and the
 * rings still read on its light theme. Run `bun run bot:art` after changing one of them.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { GIFEncoder } from 'gifenc';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FireState } from '@/components/fire/fire-state';
import practices from '@/content/practices.en.json';

// <Campfire>'s imports read the page and its device settings while loading, so give them an empty page first.
const { window } = new JSDOM('', { url: 'http://localhost' });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage });
const { Campfire } = await import('@/components/fire/campfire');

const out = fileURLToPath(new URL('../../src/Ember.Bot/Discord/Art/', import.meta.url));
const css = ['../src/themes/hearthlight.css', '../src/components/fire/fire.css']
  .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
  .join('\n');

const ring = (color: string, dash?: string) => (
  <circle cx="12" cy="12" r="9.5" fill="none" stroke={color} strokeWidth="2" strokeDasharray={dash} />
);
const quiet = 'var(--beforestart)';

const marks: Record<string, ReactElement> = {
  done: (
    <>
      <circle cx="12" cy="12" r="10.5" fill="var(--done)" />
      <path
        d="M7.2 12.4l3.2 3.2 6.4-7"
        fill="none"
        stroke="var(--done-foreground)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  ),
  partly: (
    <>
      {ring('var(--done)')}
      <path d="M12 2.5a9.5 9.5 0 0 1 0 19Z" fill="var(--done)" />
    </>
  ),
  open: ring(quiet),
  low: (
    <>
      <circle cx="12" cy="12" r="10.5" fill="var(--lowday)" />
      <path d="M15.5 15.6A6.2 6.2 0 0 1 10 6.6a6.2 6.2 0 1 0 5.5 9Z" fill="var(--lowday-foreground)" />
    </>
  ),
  rest: <circle cx="12" cy="12" r="2.8" fill={quiet} />,
  paused: (
    <>
      {ring(quiet, '3.5 3')}
      <path d="M10 9v6M14 9v6" stroke={quiet} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  without: (
    <>
      <path d="M5 19C4 10 10 4 20 4C20 14 14 20 5 19Z" fill="var(--success)" />
      <path d="M5 20L13 11" stroke="var(--success-foreground)" strokeWidth="1.8" strokeLinecap="round" />
    </>
  ),
};
const fires: FireState[] = ['embers', 'kindled', 'full', 'banked'];

const browser = await chromium.launch();
const page = await browser.newPage({ reducedMotion: 'reduce' });

/** Draws `content` in a square picture, `inset` pixels from its edges for art that reaches past its view box. */
async function render(file: string, size: number, content: ReactElement, inset = 0) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html class="dark" data-theme="hearthlight"><style>${css}
      html, body { margin: 0; background: transparent }
      body { padding: ${String(inset)}px }
      svg { display: block; overflow: visible; width: ${String(size - 2 * inset)}px; height: ${String(size - 2 * inset)}px }
    </style><body>${renderToStaticMarkup(content)}</body></html>`,
  );
  writeFileSync(out + file, await page.screenshot({ omitBackground: true }));
}

/** A design token as the browser's red, green and blue. */
const rgb = (token: string) =>
  page.evaluate((name) => {
    const context = document.createElement('canvas').getContext('2d')!;
    context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name);
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
  }, token);

/** The breathing circle as a loop: a frame every 80 ms, coloured by each pixel's distance from the circle's edge. */
async function breathing(file: string) {
  const { inhale = 0, exhale = 0 } = practices
    .find((practice) => practice.id === 'paced-breathing')!
    .steps.find((step) => step.kind === 'breath')!;
  const [width, height, radius, line, frameMs, shades] = [360, 200, 88, 3, 80, 8];
  const back = await rgb('--card');
  const edge = await rgb('--primary');
  const mix = (share: number) => back.map((part, i) => Math.round(part + (edge[i]! - part) * share));
  // Shades of the edge over the background, then over the inside, which is the app's 22% tint.
  const palette = [0, 0.22].flatMap((from) =>
    Array.from({ length: shades + 1 }, (_, i) => mix(from + ((1 - from) * i) / shades)),
  );
  const cover = (distance: number) => Math.round(Math.min(1, Math.max(0, distance + 0.5)) * shades);
  const gif = GIFEncoder();
  const frames = ((inhale + exhale) * 1000) / frameMs;
  for (let frame = 0; frame < frames; frame++) {
    const second = (frame * frameMs) / 1000;
    const phase = second < inhale ? second / inhale : 1 - (second - inhale) / exhale;
    const r = radius * (0.6 + 0.4 * (0.5 - Math.cos(Math.PI * phase) / 2));
    const pixels = Uint8Array.from({ length: width * height }, (_, i) => {
      const distance = Math.hypot((i % width) - (width - 1) / 2, Math.floor(i / width) - (height - 1) / 2);
      return distance > r - line / 2 ? cover(r - distance) : shades + 1 + cover(distance - (r - line));
    });
    gif.writeFrame(pixels, width, height, { palette: frame === 0 ? palette : undefined, delay: frameMs });
  }
  gif.finish();
  writeFileSync(out + file, gif.bytes());
}

mkdirSync(out, { recursive: true });
for (const state of fires) await render(`fire-${state}.png`, 256, <Campfire state={state} />, 32);
for (const [name, mark] of Object.entries(marks))
  await render(`ember_${name}.png`, 128, <svg viewBox="0 0 24 24">{mark}</svg>);
await breathing('breathing.gif');
await browser.close();
process.stdout.write(`Rendered ${String(fires.length)} fires, ${String(Object.keys(marks).length)} day marks and the breathing circle into ${out}\n`);
