import { expect, test, type Page } from '@playwright/test';
import { createHabit, createWebUser, setAccountLanguage } from './support/accounts';
import { languages, translator } from './support/locales';

const sizes = [
  { width: 412, height: 915, padding: 24 },
  { width: 1280, height: 800, padding: 40 },
];

/** Bottom edges in px from the top of the document: the page wrapper (`#main`'s last child), `#main` and the document. */
function ends(page: Page) {
  return page.evaluate(() => {
    const main = document.getElementById('main') as HTMLElement;
    const wrapper = main.lastElementChild as HTMLElement;
    const bottom = (element: Element) => element.getBoundingClientRect().bottom + window.scrollY;
    return {
      wrapper: bottom(wrapper),
      main: bottom(main),
      document: document.documentElement.scrollHeight,
    };
  });
}

async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

for (const { code, locale, strings } of languages) {
  const tr = translator(strings);

  test.describe(`start screen ${code}`, () => {
    test.use({ locale, viewport: { width: 390, height: 844 } });

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('ember.language', value), code);
    });

    test('shows I need a moment without scrolling, after the three ways in, and starts without an account', async ({
      page,
    }) => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', code);
      const moment = page.getByRole('link', { name: tr('moment.door.label') });
      await expect(moment).toBeInViewport({ ratio: 1 });
      const order = await page.evaluate(
        ([names, last]) => {
          const links = [...document.querySelectorAll('a')];
          const at = (name: string) => links.findIndex((link) => link.textContent?.trim() === name);
          return names.map((name) => at(name) >= 0 && at(name) < at(last));
        },
        [
          [tr('landing.cta.local'), tr('landing.cta.signup'), tr('landing.cta.login')],
          tr('moment.door.label'),
        ] as const,
      );
      expect(order).toEqual([true, true, true]);

      await page.getByRole('link', { name: tr('landing.cta.local') }).click();
      await expect(page).toHaveURL(/\/local$/);
      await page.getByRole('button', { name: tr('local.start.button') }).click();
      await expect(page).toHaveURL(/\/today$/);
    });
  });

  test.describe(`end of a signed-in page ${code}`, () => {
    test('stays clear of the offline note, and is unchanged without it', async ({ page }) => {
      test.setTimeout(240_000);
      await createWebUser(page);
      for (const name of ['Water', 'Stretch', 'Walk', 'Read', 'Journal', 'Tidy up'])
        await createHabit(page, name);
      await setAccountLanguage(page, code);
      const offline = page
        .getByRole('status')
        .filter({ has: page.getByText(tr('update.unreachable'), { exact: true }) });
      const gaps: string[] = [];
      test.info().annotations.push({ type: 'gaps', description: '' });
      const record = (line: string) => {
        gaps.push(line);
        test.info().annotations.at(-1)!.description = gaps.join('; ');
      };

      for (const { width, height, padding } of sizes) {
        const at = `${width}x${height}`;
        await page.setViewportSize({ width, height });
        await page.goto('/today');
        await expect(
          page.getByRole('heading', { name: tr('today.title'), exact: true }),
        ).toBeVisible();
        await scrollToEnd(page);
        let end = await ends(page);
        record(
          `${at} no toast: wrapper ${end.main - end.wrapper}px above #main, ${end.document - end.wrapper}px above the end`,
        );
        expect.soft(end.main - end.wrapper).toBeCloseTo(padding, 0);
        if (width < 768) expect.soft(end.document - end.wrapper).toBeCloseTo(padding + 64, 0);
        else expect.soft(end.document - end.main).toBeCloseTo(0, 0);

        await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
        const nav = page.getByRole('navigation', { name: tr('nav.main') });
        await nav.getByRole('link', { name: tr('nav.history') }).click();
        await expect(
          page.getByRole('heading', { level: 1, name: tr('history.title'), exact: true }),
        ).toBeVisible();
        await nav.getByRole('link', { name: tr('nav.today') }).click();
        await expect(
          page.getByRole('heading', { level: 1, name: tr('today.title'), exact: true }),
        ).toBeVisible();
        await expect(offline).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight),
        ).toBe(true);
        await scrollToEnd(page);
        const wrapper = await page.evaluate(
          () =>
            (
              (document.getElementById('main') as HTMLElement).lastElementChild as HTMLElement
            ).getBoundingClientRect().bottom,
        );
        const toast = (await offline.boundingBox())!;
        record(`${at} offline note: ${toast.y - wrapper}px between the wrapper and the note`);
        expect.soft(toast.y - wrapper).toBeGreaterThanOrEqual(16);

        await page.evaluate(() => window.scrollTo(0, 0));
        await page.locator('#main').focus();
        const covered: string[] = [];
        for (let step = 0; step < 100; step++) {
          await page.keyboard.press('Tab');
          const focus = await page.evaluate(() => {
            const element = document.activeElement as HTMLElement | null;
            if (!element || !document.getElementById('main')!.contains(element)) return null;
            const name = element.getAttribute('aria-label') || element.textContent || element.tagName;
            const box = element.getBoundingClientRect();
            const field = element.matches('textarea, input');
            return { name: name.trim().slice(0, 40), bottom: field ? Math.min(box.bottom, box.top + 32) : box.bottom };
          });
          if (!focus) break;
          if (focus.bottom > toast.y + 0.5)
            covered.push(`"${focus.name}" ends ${Math.round(focus.bottom - toast.y)}px under the note`);
        }
        record(`${at} Tab: ${covered.length ? covered.join(', ') : 'every focused control above the note'}`);
        expect.soft(covered).toEqual([]);

        await offline.getByRole('button', { name: tr('update.dismiss') }).click();
        await expect(offline).toBeHidden();
        await scrollToEnd(page);
        end = await ends(page);
        record(`${at} dismissed: wrapper ${end.main - end.wrapper}px above #main`);
        expect.soft(end.main - end.wrapper).toBeCloseTo(padding, 0);
        await page.unroute('**/api/**');
      }
    });
  });
}
