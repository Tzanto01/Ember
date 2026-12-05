import { expect, type Page, test } from '@playwright/test';

async function answerUpdateRequired(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) =>
      route.fulfill({
        status: 426,
        contentType: 'application/problem+json',
        body: JSON.stringify({ type: 'update_required', title: 'Update required', status: 426 }),
      }),
  );
}

const heading = (page: Page) =>
  page.getByRole('heading', { level: 1, name: 'A new version of Ember is ready' });

test('the focused update heading shows no focus box when the screen opens', async ({ page }) => {
  await answerUpdateRequired(page);

  await page.goto('/today');

  await expect(heading(page)).toBeFocused();
  await expect(heading(page)).toHaveCSS('outline-style', 'none');
});

test('"Skip to content" moves focus to the main region of the update screen', async ({ page }) => {
  await answerUpdateRequired(page);
  await page.goto('/today');
  await expect(heading(page)).toBeFocused();

  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Enter');

  await expect(page.locator('main#main')).toBeFocused();
});

test('keyboard focus on the "Reload Ember" button still draws a focus outline', async ({
  page,
}) => {
  await answerUpdateRequired(page);
  await page.goto('/today');
  await expect(heading(page)).toBeFocused();

  await page.keyboard.press('Tab');

  const reload = page.getByRole('button', { name: 'Reload Ember' });
  await expect(reload).toBeFocused();
  await expect(reload).not.toHaveCSS('outline-style', 'none');
});
