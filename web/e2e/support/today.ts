import type { Locator, Page } from '@playwright/test';
import { languages, translator } from './locales';

/** Opens the edit form of a Today row: "Edit" in its "Options for {name}" menu. `tr` for another language than English. */
export async function openEdit(
  page: Page,
  name: string | RegExp,
  tr: ReturnType<typeof translator> = translator(languages[0].strings),
): Promise<void> {
  const options = typeof name === 'string' ? tr('today.menu.row', { name }) : name;
  await page.getByRole('button', { name: options, exact: true }).first().click();
  await page.getByRole('menuitem', { name: tr('today.menu.edit'), exact: true }).click();
}
