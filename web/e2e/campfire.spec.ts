import { expect, test, type Locator, type Page } from '@playwright/test';
import { seedLocalMode, settled, visualNow } from './support/visual';

test.use({
  viewport: { width: 390, height: 844 },
  locale: 'en-US',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
});

const habits = ['Morning walk', 'Read ten pages', 'Stretch'];

async function openToday(page: Page): Promise<void> {
  await page.clock.setFixedTime(visualNow);
  await seedLocalMode(page);
  await page.goto('/today');
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await settled(page);
}

/** Today mounts two embers (one per layout); only one is visible. */
const fire = (page: Page): Locator => page.locator('[data-fire-state]:visible');
const emberText = (page: Page, text: string): Locator =>
  page.locator('p:visible', { hasText: text });
const checkButton = (page: Page, name: string): Locator =>
  page.getByRole('button', { name: `Check in ${name} for today` });

async function checkIn(page: Page, name: string): Promise<void> {
  const button = checkButton(page, name);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
}

test.describe('Today campfire', () => {
  test('burns kindled after the first check-in and full after the last', async ({ page }) => {
    await openToday(page);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'embers');

    await checkIn(page, habits[0]);
    await expect(emberText(page, '1 checked in today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'kindled');

    await checkIn(page, habits[1]);
    await checkIn(page, habits[2]);
    await expect(emberText(page, "That's everything for today.")).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');
  });

  test('banks on a low day and returns to embers when the low day is cleared', async ({ page }) => {
    await openToday(page);

    await page.getByRole('button', { name: 'Mark today as a low day' }).click();
    await expect(emberText(page, 'Resting today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'banked');

    await page.getByRole('button', { name: 'Clear low day' }).click();
    await expect(emberText(page, 'Nothing checked in yet today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'embers');
  });

  test('keeps a check-in made before the low day, also after a reload', async ({ page }) => {
    await openToday(page);
    await checkIn(page, habits[0]);

    await page.getByRole('button', { name: 'Mark today as a low day' }).click();
    await expect(page.getByText('Today is a low day')).toBeVisible();
    await expect(emberText(page, '1 checked in today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(emberText(page, '1 checked in today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');
  });

  test('keeps a check-in made on a low day after the save, and a second tap clears it', async ({
    page,
  }) => {
    await openToday(page);
    await page.getByRole('button', { name: 'Mark today as a low day' }).click();
    await expect(page.getByText('Today is a low day')).toBeVisible();

    await checkButton(page, habits[0]).click();
    await expect(checkButton(page, habits[0])).not.toHaveAttribute('aria-disabled', 'true');
    await expect(emberText(page, '1 checked in today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');
    await expect(checkButton(page, habits[0])).toHaveAttribute('aria-pressed', 'true');

    await checkButton(page, habits[0]).click();
    await expect(checkButton(page, habits[0])).toHaveAttribute('aria-pressed', 'false');
    await expect(emberText(page, 'Resting today')).toBeVisible();
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'banked');
  });
});

test.describe('Campfire motion', () => {
  const animationNames = (page: Page): Promise<string[]> =>
    fire(page).evaluate((root) =>
      [root, ...root.querySelectorAll('*')].map(
        (element) => getComputedStyle(element).animationName,
      ),
    );

  async function openFull(page: Page): Promise<void> {
    await openToday(page);
    for (const name of habits) await checkIn(page, name);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');
  }

  test.describe('with reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });

    test('runs no animation on the full fire', async ({ page }) => {
      await openFull(page);
      expect((await animationNames(page)).filter((name) => name !== 'none')).toEqual([]);
    });
  });

  test.describe('without a motion preference', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('animates the full fire', async ({ page }) => {
      await openFull(page);
      expect((await animationNames(page)).some((name) => name !== 'none')).toBe(true);
    });

    test('runs no animation on the full fire in forced colours', async ({ page }) => {
      await openFull(page);
      await page.emulateMedia({ forcedColors: 'active' });
      await expect
        .poll(async () => (await animationNames(page)).filter((name) => name !== 'none'))
        .toEqual([]);
    });
  });
});
