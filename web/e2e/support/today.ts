import type { Locator, Page } from '@playwright/test';

/** Opens the edit form of a Today row: "Edit" in its "Options for {name}" menu. */
export async function openEdit(page: Page, name: string | RegExp, within: Page | Locator = page): Promise<void> {
  const options = typeof name === 'string' ? `Options for ${name}` : name;
  await within.getByRole('button', { name: options, ...(typeof name === 'string' && { exact: true }) }).first().click();
  await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
}
