import { expect, type Page, test } from '@playwright/test';
import { createHabit, createWebUser } from './support/accounts';
import { localData, seedLocalMode, settled, visualNow } from './support/visual';

declare global {
  interface Window {
    printedTitles: string[];
  }
}

const genericTitle = 'Ember export 2026-10-20 to 2026-11-18';

/** Replaces `window.print` with a recorder of the document title it was called under. */
async function recordPrints(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.printedTitles = [];
    window.print = () => void window.printedTitles.push(document.title);
  });
}

/** The PDF's Info Title, which Chromium writes as a plain or a UTF-16 hex string. */
function pdfTitle(pdf: Buffer): string | null {
  const text = pdf.toString('latin1');
  const hex = /\/Title\s*<([0-9A-Fa-f]+)>/.exec(text)?.[1];
  if (hex) return Buffer.from(hex, 'hex').swap16().subarray(2).toString('utf16le');
  return /\/Title\s*\(([^)]*)\)/.exec(text)?.[1] ?? null;
}

test.describe('Export as PDF without an account', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(visualNow);
    await seedLocalMode(page);
  });

  test('counts the days on the device, prints a white page without the app around it, and sends nothing', async ({
    page,
  }) => {
    const apiRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api'))
        apiRequests.push(`${request.method()} ${request.url()}`);
    });
    await recordPrints(page);
    await page.goto('/history');
    await page.getByRole('link', { name: 'Export as PDF' }).click();
    await expect(page.getByRole('heading', { name: 'Export as PDF', level: 1 })).toBeVisible();
    await page.getByRole('radio', { name: 'Summary and day-by-day table' }).check();

    await page.getByRole('button', { name: 'Show preview' }).click();

    const report = page.getByRole('article');
    await expect(report.getByRole('heading', { name: 'Morning walk' })).toBeVisible();
    await expect(report.getByText('Done on 24 of 29 planned days')).toBeVisible();
    await expect(report.getByText('Done on 19 of 29 planned days')).toBeVisible();
    await expect(report.getByText('Done on 8 of 8 planned days')).toBeVisible();
    await expect(report.getByRole('table', { name: 'Morning walk, day by day' })).toBeVisible();
    await settled(page);

    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ media: 'print', colorScheme });
      await expect(report.getByRole('heading', { name: 'Habit summary' })).toBeVisible();
      await expect(report.getByText('Self-reported in Ember. Not a medical record.')).toBeVisible();
      await expect(page.getByRole('banner')).toBeHidden();
      await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
      await expect(page.getByRole('link', { name: 'Skip to content' })).toBeHidden();
      await expect(page.getByRole('heading', { name: 'Export as PDF', level: 1 })).toBeHidden();
      await expect(page.getByRole('button', { name: 'Save as PDF' })).toBeHidden();
      await expect(page.locator('.ember-scene')).toBeHidden();
      await expect(report).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      expect(await page.evaluate(() => getComputedStyle(document.body).minHeight)).toBe('0px');
    }
    await page.emulateMedia({ media: 'screen' });

    await page.getByRole('button', { name: 'Save as PDF' }).click();
    const printed = await page.evaluate(() => window.printedTitles);
    expect(printed).toEqual([genericTitle]);

    await page.evaluate((title) => (document.title = title), genericTitle);
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ tagged: true });
    expect(pdfTitle(pdf)).toBe(genericTitle);
    expect(apiRequests).toEqual([]);
    expect(new URL(page.url()).search).toBe('');
  });

  test('keeps notes out of the page until they are turned on', async ({ page }) => {
    const data = { ...localData(), habitNotes: [{ habitId: 1, date: '2026-11-10', text: 'A synthetic note' }] };
    await seedLocalMode(page, data);
    await page.goto('/history/export');
    await page.getByRole('button', { name: 'Show preview' }).click();
    await expect(page.getByRole('article')).toBeVisible();
    await expect(page.getByText('A synthetic note')).toHaveCount(0);

    await page.getByRole('switch', { name: 'Include my habit notes' }).click();
    await page.getByRole('button', { name: 'Show preview' }).click();

    await expect(page.getByRole('article').getByText('A synthetic note')).toBeVisible();
  });

  test('reads in German', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('ember.language', 'de'));
    await page.goto('/history/export');
    await expect(
      page.getByRole('heading', { name: 'Als PDF exportieren', level: 1 }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Vorschau zeigen' }).click();

    const report = page.getByRole('article');
    await expect(report.getByText('Erledigt an 24 von 29 geplanten Tagen')).toBeVisible();
    await expect(report.getByText('Selbst erfasst in Ember. Keine Krankenakte.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Als PDF speichern' })).toBeVisible();
  });
});

test('with an account, builds the summary from GET requests only and leaves storage as it was', async ({
  page,
}) => {
  await createWebUser(page);
  await createHabit(page, 'Medication');
  await page.getByRole('button', { name: 'Check in Medication for today' }).click();
  await expect(page.getByRole('button', { name: 'Check in Medication for today' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.goto('/history/export');
  await expect(page.getByRole('heading', { name: 'Export as PDF', level: 1 })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Medication' })).toBeChecked();
  const storage = () =>
    page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
    );
  const before = await storage();
  const methods: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api')) methods.push(request.method());
  });

  await page.getByRole('button', { name: 'Show preview' }).click();

  await expect(page.getByRole('article').getByText('Done on 1 of 1 planned days')).toBeVisible();
  expect(methods.length).toBeGreaterThan(0);
  expect(new Set(methods)).toEqual(new Set(['GET']));
  expect(await storage()).toBe(before);
  expect(new URL(page.url()).search).toBe('');
});
