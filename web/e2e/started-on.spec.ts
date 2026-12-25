import { expect, test } from '@playwright/test';
import { addDays, createWebUser, localToday } from './support/accounts';
import { editDay, expectDayState } from './support/history';
import { openEdit } from './support/today';

test('a habit started ten days ago takes a check-in before it was made, and keeps its start before that check-in', async ({
  page,
}) => {
  await createWebUser(page);
  const today = await localToday(page);
  const started = addDays(today, -10);
  const backfilled = addDays(today, -7);

  await page.goto('/habits/new');
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Read');
  const startedOn = page.getByLabel('Started on');
  await expect(startedOn).toHaveValue(today);
  await startedOn.fill(started);
  await page.getByRole('button', { name: 'Create habit' }).click();
  await expect(page).toHaveURL(/\/today$/);

  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
  await editDay(page, backfilled, 'Done', 'done');
  await page.reload();
  await expectDayState(page, backfilled, 'done');

  await page.goto('/today');
  await openEdit(page, 'Read');
  await expect(page.getByLabel('Started on')).toHaveValue(started);
  await page.getByLabel('Started on').fill(addDays(backfilled, 1));
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(
    page.getByText(/^There's already an entry on .*\. Pick that day or an earlier one\.$/),
  ).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Started on')).toHaveValue(started);
});
