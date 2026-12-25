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

test.describe('The check-in spark', () => {
  /** Counts the sparks put on the page from now on. */
  const countSparks = (page: Page) =>
    page.evaluate(() => {
      const seen = { sparks: 0 };
      new MutationObserver((records) => {
        for (const { addedNodes } of records)
          for (const node of addedNodes)
            if (node instanceof Element && node.matches('.spark-flight')) seen.sparks++;
      }).observe(document.body, { childList: true });
      Object.assign(window, { sparksSeen: seen });
    });
  const sparksSeen = (page: Page) =>
    page.evaluate(() => (window as unknown as { sparksSeen: { sparks: number } }).sparksSeen.sparks);

  test.describe('without a motion preference', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('flies once per check-in, not for taking one back, and leaves nothing behind', async ({ page }) => {
      await openToday(page);
      await countSparks(page);
      await checkIn(page, habits[0]!);
      await expect.poll(() => sparksSeen(page)).toBe(1);
      await expect(page.locator('.spark-flight')).toHaveCount(0);

      await checkButton(page, habits[0]!).click();
      await expect(checkButton(page, habits[0]!)).toHaveAttribute('aria-pressed', 'false');
      await checkIn(page, habits[1]!);
      await expect.poll(() => sparksSeen(page)).toBe(2);
      await expect(page.locator('.spark-flight')).toHaveCount(0);
    });
  });

  test('stays away with reduced motion', async ({ page }) => {
    await openToday(page);
    await countSparks(page);
    await checkIn(page, habits[0]!);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'kindled');
    expect(await sparksSeen(page)).toBe(0);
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

  /**
   * Opens Today, checks in all but the last habit, then records how the fire moves while the last check-in brings it to
   * full: inline style writes on any part of it (motion's main-thread flare) and script animations still on it.
   */
  async function finishWatchingFire(
    page: Page,
  ): Promise<{ styleWrites: number; scripted: number }> {
    await openToday(page);
    for (const name of habits.slice(0, -1)) await checkIn(page, name);
    await fire(page).evaluate((root) => {
      const seen = { styleWrites: 0 };
      new MutationObserver((records) => {
        seen.styleWrites += records.length;
      }).observe(root, { subtree: true, attributes: true, attributeFilter: ['style'] });
      Object.assign(window, { fireSeen: seen });
    });
    await checkIn(page, habits[habits.length - 1]);
    await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');
    await page.waitForTimeout(900);
    return fire(page).evaluate((root) => ({
      styleWrites: (window as unknown as { fireSeen: { styleWrites: number } }).fireSeen
        .styleWrites,
      scripted: root
        .getAnimations({ subtree: true })
        .filter((animation) => !(animation instanceof CSSAnimation)).length,
    }));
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

    test('flares the fire on the check-in that makes it full', async ({ page }) => {
      expect((await finishWatchingFire(page)).styleWrites).toBeGreaterThan(0);
    });

    test('draws no burst sparks once a quick undo takes the fire out of full', async ({ page }) => {
      await openToday(page);
      for (const name of habits) await checkIn(page, name);
      await expect(fire(page)).toHaveAttribute('data-fire-state', 'full');

      const last = checkButton(page, habits[habits.length - 1]);
      await last.click();
      await expect(last).toHaveAttribute('aria-pressed', 'false');
      await expect(fire(page)).toHaveAttribute('data-fire-state', 'kindled');
      await expect(fire(page).locator('.fire-burst circle').filter({ visible: true })).toHaveCount(
        0,
      );
    });

    test.describe('in forced colours', () => {
      test.use({ forcedColors: 'active' });

      test('neither flares nor animates the fire', async ({ page }) => {
        expect(await finishWatchingFire(page)).toEqual({ styleWrites: 0, scripted: 0 });
        expect((await animationNames(page)).filter((name) => name !== 'none')).toEqual([]);
      });
    });
  });
});
