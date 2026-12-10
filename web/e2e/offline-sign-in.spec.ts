import { expect, test } from '@playwright/test';
import { createWebUser } from './support/accounts';

test('Try again on the offline sign-in says the device still seems offline, then goes on once the API answers', async ({
  page,
}) => {
  await createWebUser(page);
  await page.addInitScript(() => {
    localStorage.removeItem('ember.offlineMe');
    const flags = window as unknown as { emberOffline?: boolean };
    flags.emberOffline = true;
    Object.defineProperty(Navigator.prototype, 'onLine', {
      configurable: true,
      get: () => !flags.emberOffline,
    });
  });
  await page.route('**/api/me', (route) => route.abort('internetdisconnected'));

  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'You may be offline' })).toBeVisible();
  await expect(page.getByText(/server/)).toHaveCount(0);
  const retry = page.getByRole('button', { name: 'Try again' });
  await retry.click();
  await expect(
    page.getByText('You still seem to be offline. Check your connection and try again.'),
  ).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { emberOffline?: boolean }).emberOffline = false;
  });
  await page.unroute('**/api/me');
  await retry.click();
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
});

test('while the server is down, sign-in says so with the contact address, never "offline", and goes on by itself once the API answers', async ({
  page,
}) => {
  await createWebUser(page);
  await page.addInitScript(() => localStorage.removeItem('ember.offlineMe'));
  await page.route('**/api/me', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/problem+json',
      headers: { 'X-Ember-Fallback': '1', 'Retry-After': '5', 'Cache-Control': 'no-store' },
      body: JSON.stringify({
        type: 'maintenance',
        title: 'Ember is unavailable',
        status: 503,
        reason: 'unreachable',
      }),
    }),
  );

  await page.goto('/today');
  await expect(
    page.getByRole('heading', { level: 1, name: "The Ember server can't be reached right now" }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'contact@nicowoellnitz.de' })).toBeVisible();
  await expect(page.getByText(/offline/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  await page.unroute('**/api/me');
  await expect(page).toHaveURL(/\/today$/, { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
});
