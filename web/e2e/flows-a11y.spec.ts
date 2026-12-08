import { expect, test } from '@playwright/test';
import { dayButton, showMonthOf } from './support/history';
import { seedLocalMode, settled, visualNow } from './support/visual';

test.use({
  viewport: { width: 390, height: 844 },
  locale: 'en-US',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
});

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(visualNow);
});

test('the day panel offers Done, Not done and Clear as equals, with none of them looking chosen', async ({
  page,
}) => {
  await seedLocalMode(page);
  await page.goto('/history');
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  await settled(page);
  const day = '2026-11-17';
  await showMonthOf(page, day);
  await dayButton(page, day).click();
  await expect(dayButton(page, day)).toHaveAttribute('aria-expanded', 'true');
  await page.mouse.move(0, 0);

  const panel = page.locator('#day-panel');
  const notDone = panel.getByRole('button', { name: 'Not done', exact: true });
  await expect(notDone).toBeVisible();
  const background = await notDone.evaluate((button) => getComputedStyle(button).backgroundColor);
  await expect(panel.getByRole('button', { name: 'Done', exact: true })).toHaveCSS(
    'background-color',
    background,
  );
  await expect(panel.getByRole('button', { name: 'Clear', exact: true })).toHaveCSS(
    'background-color',
    background,
  );
});
