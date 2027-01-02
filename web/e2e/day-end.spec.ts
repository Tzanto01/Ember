import { expect, test } from '@playwright/test';
import {
  addDays,
  agreeToConsentIfAsked,
  localToday,
  nextDiscordId,
  seedBotOnlyUserWithStart,
  uniqueDiscordId,
  xsrfHeaders,
} from './support/accounts';
import { expectDayState } from './support/history';

/** A zone where it is between 5 and 6 in the morning right now. */
function earlyMorningZone(): string {
  const offset = ((5 - new Date().getUTCHours() + 36) % 24) - 12;
  return offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}

test('with a later day end the small hours count for the day before, and going back to midnight moves no check-in', async ({ page }) => {
  const discordId = uniqueDiscordId();
  await seedBotOnlyUserWithStart(page.request, discordId, addDays(new Date().toISOString().slice(0, 10), -21));
  await nextDiscordId(page.request, discordId);
  await page.goto('/login');
  await page.getByRole('link', { name: 'Sign in with Discord' }).click();
  await agreeToConsentIfAsked(page);
  const zone = await page.request.patch('/api/me', { data: { timezone: earlyMorningZone() }, headers: await xsrfHeaders(page) });
  expect(zone.status(), await zone.text()).toBe(200);
  const calendarDay = await localToday(page);
  const dayBefore = addDays(calendarDay, -1);

  await page.goto('/settings/language');
  const dayEnd = page.getByRole('combobox', { name: 'My day ends at' });
  await expect(dayEnd).toHaveValue('0');
  await dayEnd.selectOption({ label: '10:00 AM' });
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(await localToday(page)).toBe(dayBefore);

  await page.goto('/today');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes(`/days/${dayBefore}`));
  await page.getByRole('button', { name: /^Check in .* for today/ }).first().click();
  expect((await saved).ok()).toBeTruthy();

  await page.goto('/settings/language');
  await dayEnd.selectOption({ label: 'Midnight (default)' });
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(await localToday(page)).toBe(calendarDay);

  await page.goto('/history');
  await expectDayState(page, dayBefore, 'done');
  await expect(page.locator(`#day-${calendarDay}`)).not.toHaveAttribute('data-state', 'done');
  await page.goto('/today');
  await expect(page.getByRole('button', { name: /^Check in .* for today/ }).first()).toHaveAttribute('aria-pressed', 'false');
});
