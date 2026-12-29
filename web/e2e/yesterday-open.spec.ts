import { expect, test } from '@playwright/test';
import {
  addDays,
  agreeToConsentIfAsked,
  localToday,
  nextDiscordId,
  seedBotOnlyUserWithStart,
  uniqueDiscordId,
} from './support/accounts';
import { expectDayState } from './support/history';

test('a habit still open from yesterday is checked in on Today, for yesterday', async ({ page }) => {
  const discordId = uniqueDiscordId();
  const machineToday = new Date().toISOString().slice(0, 10);
  await seedBotOnlyUserWithStart(page.request, discordId, addDays(machineToday, -21));
  await nextDiscordId(page.request, discordId);
  await page.goto('/login');
  await page.getByRole('link', { name: 'Sign in with Discord' }).click();
  await agreeToConsentIfAsked(page);
  const today = await localToday(page);

  await page.goto('/today');
  const group = page.getByRole('region', { name: 'Still open from yesterday' });
  const check = group.getByRole('button', { name: /^Check in .* for yesterday/ }).first();
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && r.url().includes(`/days/${addDays(today, -1)}`),
  );
  await check.click();
  expect((await saved).ok()).toBeTruthy();
  await expect(check).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('button', { name: /^Check in .* for today/ }).first(),
  ).toHaveAttribute('aria-pressed', 'false');

  await page.goto('/history');
  await expectDayState(page, addDays(today, -1), 'done');
  await expectDayState(page, today, 'pending');

  await page.goto('/today');
  await expect(page.getByRole('heading', { name: 'For today' })).toBeVisible();
  await expect(group).toHaveCount(0);
});
