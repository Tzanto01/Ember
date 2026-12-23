import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, test, type Page } from '@playwright/test';
import { createWebUser, setAccountLanguage } from './support/accounts';
import { openEdit } from './support/today';

async function createBottleHabit(page: Page): Promise<void> {
  await page.goto('/habits/new');
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Drink water');
  await expect(page.getByText('Want to see this one as a bottle you fill up?')).toBeVisible();
  await page.getByRole('button', { name: 'Try the bottle' }).click();
  const bottle = page.getByRole('switch', { name: 'Show as a bottle you fill up' });
  await expect(bottle).toBeChecked();
  await expect(bottle).toBeFocused();
  await expect(page.getByLabel('Daily goal')).toHaveValue('2');
  await expect(page.getByLabel('Each tap counts as')).toHaveValue('250');
  await expect(page.getByText("That's 8 taps a day.")).toBeVisible();
  await page.getByRole('button', { name: 'Create habit' }).click();
  await expect(page).toHaveURL(/\/today$/);
}

async function tapThroughTheDay(page: Page): Promise<void> {
  const bottle = page.getByRole('button', { name: /^Drink water, \d of 8 glasses\./ });
  const progress = page.locator('p[aria-live="polite"]').filter({ hasText: /^\d of 8, / });
  await expect(page.getByRole('heading', { name: 'Drink water', exact: true })).toBeVisible();

  await bottle.click();
  await expect(progress).toHaveText('1 of 8, 250 ml');
  await bottle.click();
  await expect(progress).toHaveText('2 of 8, 500 ml');
  await expect(bottle).toHaveAccessibleName('Drink water, 2 of 8 glasses. Add 250 ml.');

  const more = page.getByRole('button', { name: 'More for Drink water' });
  await more.focus();
  await page.keyboard.press('Enter');
  const choices = page.getByRole('group', { name: 'Amounts for Drink water' });
  await expect(choices.getByRole('button', { name: '+250 ml' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(choices).toHaveCount(0);
  await expect(more).toBeFocused();

  await page.keyboard.press('Enter');
  await choices.getByRole('button', { name: '+750 ml' }).click();
  await expect(progress).toHaveText('5 of 8, 1.25 L');

  await page.getByRole('button', { name: 'Take one check-in off Drink water' }).click();
  await expect(progress).toHaveText('4 of 8, 1 L');
}

test('a bottle habit goes from the new-habit offer to tapped, topped-up and undone check-ins', async ({
  page,
}) => {
  await createWebUser(page);
  await createBottleHabit(page);
  await tapThroughTheDay(page);

  await page.reload();
  await expect(page.locator('p[aria-live="polite"]').filter({ hasText: /^\d of 8, / })).toHaveText(
    '4 of 8, 1 L',
  );
});

async function expectAccessible(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => !document.querySelector('main[data-arrive]'));
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([]);
}

async function expectSlotRows(slots: Locator, labels: readonly string[], wide: boolean) {
  await expect(slots).toBeVisible();
  const box = (await slots.boundingBox())!;
  const inputs = await slots.locator('input').all();
  expect(inputs).toHaveLength(labels.length * 3);
  for (const [row, label] of labels.entries()) {
    const [time, name, note] = await Promise.all(
      inputs.slice(row * 3, row * 3 + 3).map(async (input) => (await input.boundingBox())!),
    );
    expect(await inputs[row * 3]!.getAttribute('type')).toBe('time');
    for (const input of [time!, name!, note!]) {
      expect(input.x).toBeGreaterThanOrEqual(box.x);
      expect(input.x + input.width).toBeLessThanOrEqual(box.x + box.width);
    }
    if (wide) {
      for (const input of [name!, note!]) expect(Math.abs(input.y - time!.y)).toBeLessThan(1);
    } else {
      expect(name!.y).toBeGreaterThanOrEqual(time!.y + time!.height - 1);
      expect(Math.abs(note!.y - name!.y)).toBeLessThan(1);
    }
    expect(name!.width).toBeGreaterThanOrEqual(56);
    expect(note!.width).toBeGreaterThanOrEqual(56);
    const text = (await slots.getByText(label, { exact: true }).boundingBox())!;
    if (wide) expect(text.x + text.width).toBeLessThanOrEqual(time!.x);
    else expect(text.y + text.height).toBeLessThanOrEqual(time!.y);
  }
  expect(
    await slots.page().evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
}

test('a pill box slot with its own reminder time keeps it, fits narrow screens and shows on Today', async ({
  page,
}) => {
  await createWebUser(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/habits/new');
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Take vitamins');
  await page.getByLabel('Times a day').selectOption('2');
  await page.getByRole('button', { name: 'Try the pill box' }).click();
  await expect(page.getByRole('switch', { name: 'Show as a pill box' })).toBeChecked();

  const slots = page.getByRole('group', { name: 'Slots (optional)' });
  await expect(page.getByRole('group', { name: 'Reminder times (optional)' })).toHaveCount(0);
  await expect(slots.getByLabel('Name for 1st slot')).not.toHaveAttribute('placeholder');
  await slots.getByLabel('Time for 2nd slot').fill('20:00');
  await expectSlotRows(slots, ['1st', '2nd'], false);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Create habit' }).click();
  await expect(page).toHaveURL(/\/today$/);

  await page.reload();
  await openEdit(page, 'Take vitamins');
  await expect(slots.getByLabel('Time for 1st slot')).toHaveValue('');
  await expect(slots.getByLabel('Time for 2nd slot')).toHaveValue('20:00');
  await page.setViewportSize({ width: 768, height: 1000 });
  await expectSlotRows(slots, ['1st', '2nd'], true);

  await setAccountLanguage(page, 'de');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload();
  const fächer = page.getByRole('group', { name: 'Fächer (optional)' });
  await expect(fächer.getByLabel('Zeit für Fach 2.')).toHaveValue('20:00');
  await expectSlotRows(fächer, ['1.', '2.'], false);
  await setAccountLanguage(page, 'en');

  await page.goto('/today');
  await expect(page.getByRole('button', { name: 'Take vitamins, 1st' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take vitamins, 8:00 PM' })).toBeVisible();
});

test('a pill box slot named and noted shows on Today', async ({ page }) => {
  await createWebUser(page);
  await page.goto('/habits/new');
  await page.getByRole('button', { name: 'Start from scratch' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Take vitamins');
  await page.getByLabel('Times a day').selectOption('3');
  await page.getByRole('button', { name: 'Try the pill box' }).click();
  await expect(page.getByRole('switch', { name: 'Show as a pill box' })).toBeChecked();

  const slots = page.getByRole('group', { name: 'Slots (optional)' });
  await slots.getByLabel('Name for 1st slot').fill('Morning');
  await slots.getByLabel('Note for 1st slot').fill('Vitamin D and magnesium');
  await page.getByRole('button', { name: 'Create habit' }).click();
  await expect(page).toHaveURL(/\/today$/);

  const morning = page.getByRole('button', {
    name: 'Take vitamins, Morning, Vitamin D and magnesium',
  });
  await expect(morning).toContainText('Vitamin D and magnesium');
  await expect(page.getByText('Next: Morning')).toBeVisible();
  await morning.click();
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Next: 2nd', { exact: true })).toBeVisible();

  const third = page.getByRole('button', { name: 'Take vitamins, 3rd' });
  await third.click();
  await expect(third).toHaveAttribute('aria-pressed', 'false');
  await expect(morning).toHaveAttribute('aria-pressed', 'true');

  await morning.click();
  await expect(morning).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(morning).toHaveAttribute('aria-pressed', 'true');
});

test('the same bottle journey works without an account', async ({ page }) => {
  await page.goto('/local');
  await page.getByRole('button', { name: 'Start without an account' }).click();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
  await createBottleHabit(page);
  await tapThroughTheDay(page);
});
