import { expect, test, type Page } from '@playwright/test';
import {
  addDays,
  agreeToConsentIfAsked,
  createWebUser,
  localToday,
  nextDiscordId,
  seedBotOnlyUserWithStart,
  uniqueDiscordId,
} from './support/accounts';
import { editDay, expectDayState } from './support/history';

const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function weekdayName(date: string): string {
  return dayNames[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

async function createScheduledHabit(
  page: Page,
  name: string,
  options: { days?: string[]; timesPerDay?: number; offToday?: boolean; often?: string; weeks?: number },
): Promise<void> {
  await page.goto('/habits/new');
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  if (options.often) await page.getByText(options.often, { exact: true }).click();
  if (options.weeks) await page.getByLabel('Once every').selectOption(String(options.weeks));
  if (options.days) {
    await page.getByText('On set days', { exact: true }).click();
    for (const day of dayNames) {
      const box = page.getByRole('checkbox', { name: day, exact: true });
      if ((await box.getAttribute('aria-checked')) === 'true') await box.click();
    }
    for (const day of options.days) await page.getByRole('checkbox', { name: day, exact: true }).click();
  }
  if (options.timesPerDay) await page.getByLabel('Times a day').selectOption(String(options.timesPerDay));
  await page.getByRole('button', { name: 'Create habit' }).click();
  await expect(page).toHaveURL(/\/today$/);
  if (!options.offToday) await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

function card(page: Page, name: string) {
  return page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
}

test('a habit on set days shows an off day as rest, never as missed', async ({ page }) => {
  await createWebUser(page);
  const today = await localToday(page);
  await createScheduledHabit(page, 'Gym', { days: [weekdayName(today)] });
  await createScheduledHabit(page, 'Swim', { days: [weekdayName(addDays(today, 1))], offToday: true });

  await expect(card(page, 'Gym').getByText('Rest day, nothing planned')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check in Gym for today' })).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: 'Not for today · 1' }).click();
  const swim = card(page, 'Swim');
  await expect(swim.getByText(/Rest day, nothing planned/)).toBeVisible();
  await expect(page.getByText(/missed/i)).toHaveCount(0);

  await page.getByRole('button', { name: 'Check in Swim for today' }).click();
  await expect(page.getByRole('button', { name: 'Check in Swim for today' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Check in Swim for today' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/missed/i)).toHaveCount(0);
});

test('a habit done several times a day steps through partial to done and survives a reload', async ({ page }) => {
  await createWebUser(page);
  await createScheduledHabit(page, 'Water', { timesPerDay: 3 });

  const checkIn = page.getByRole('button', { name: /^Check in Water for today/ });
  const water = card(page, 'Water');
  await expect(checkIn).toHaveAttribute('aria-pressed', 'false');
  await expect(checkIn).toHaveText('0/3');

  await checkIn.click();
  await expect(checkIn).toHaveText('1/3');
  await expect(checkIn).toHaveAttribute('aria-pressed', 'false');
  await expect(water.getByText('1 of 3 today')).toBeVisible();

  await checkIn.click();
  await expect(checkIn).toHaveText('2/3');
  await expect(water.getByText('2 of 3 today')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /^Check in Water for today/ })).toHaveText('2/3');

  await page.getByRole('button', { name: /^Check in Water for today/ }).click();
  await expect(page.getByRole('button', { name: /^Check in Water for today/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(water.getByText('Done today')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /^Check in Water for today/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'Water').getByText('Done today')).toBeVisible();
});

test('a monthly habit counts one check-in for the month, keeps it over a reload, and shows the month in History', async ({
  page,
}) => {
  await createWebUser(page);
  await createScheduledHabit(page, 'Water plants', { often: 'Once a month' });

  const plants = card(page, 'Water plants');
  await expect(plants.getByText('0 of 1 this month')).toBeVisible();
  await expect(plants.getByText(/streak/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Check in Water plants for today' }).click();
  await expect(page.getByRole('button', { name: 'Check in Water plants for today' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.reload();
  await expect(card(page, 'Water plants').getByText('Done today')).toBeVisible();
  await expect(card(page, 'Water plants').getByText('1 of 1 this month')).toBeVisible();

  await card(page, 'Water plants').getByRole('link', { name: /^Edit / }).click();
  await expect(page.getByRole('radio', { name: 'Once a month' })).toBeChecked();
  await expect(page.getByLabel('Times a day')).toHaveCount(0);

  await page.goto('/history');
  await expect(page.getByText('This month', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Kept \d+ of/)).toHaveCount(0);
});

test('an every-few-weeks habit shows its weeks on Today and keeps them in the edit form', async ({ page }) => {
  await createWebUser(page);
  await createScheduledHabit(page, 'Clean the fridge', { often: 'Every few weeks', weeks: 3 });

  await expect(card(page, 'Clean the fridge').getByText('0 of 1 these 3 weeks')).toBeVisible();
  await card(page, 'Clean the fridge').getByRole('link', { name: /^Edit / }).click();
  await expect(page.getByRole('radio', { name: 'Every few weeks' })).toBeChecked();
  await expect(page.getByLabel('Once every')).toHaveValue('3');
  await expect(page.getByLabel('Times per week')).toHaveCount(0);
});

test('raising the target keeps a past done day done', async ({ page }) => {
  const discordId = uniqueDiscordId();
  const machineToday = new Date().toISOString().slice(0, 10);
  await seedBotOnlyUserWithStart(page.request, discordId, addDays(machineToday, -5));
  await nextDiscordId(page.request, discordId);
  await page.goto('/login');
  await page.getByRole('link', { name: 'Sign in with Discord' }).click();
  await agreeToConsentIfAsked(page);

  const today = await localToday(page);
  const yesterday = addDays(today, -1);
  await page.goto('/history');
  await editDay(page, yesterday, 'Done', 'done');

  await page.goto('/today');
  await page.getByRole('link', { name: /^Edit / }).first().click();
  await page.getByLabel('Times a day').selectOption('3');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.goto('/history');
  await expectDayState(page, yesterday, 'done');
  await page.reload();
  await expectDayState(page, yesterday, 'done');
});
