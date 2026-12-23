/**
 * Renders the Discord bot's pictures into `src/Ember.Bot/Discord/Art`: the campfire's four states from the app's own
 * <Campfire>, and the day marks the bot uploads as its application's emoji. Both use Hearthlight's dark tokens, because
 * Discord is dark for most people and the rings still read on its light theme. Run `bun run bot:art` after changing either.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { JSDOM } from 'jsdom';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FireState } from '@/components/fire/fire-state';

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

mkdirSync(out, { recursive: true });
for (const state of fires) await render(`fire-${state}.png`, 256, <Campfire state={state} />, 32);
for (const [name, mark] of Object.entries(marks))
  await render(`ember_${name}.png`, 128, <svg viewBox="0 0 24 24">{mark}</svg>);
await browser.close();
process.stdout.write(`Rendered ${String(fires.length)} fires and ${String(Object.keys(marks).length)} day marks into ${out}\n`);
