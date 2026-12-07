import { expect, test, type Page } from '@playwright/test';
import { capture, reviewShots } from './support/review';

async function disclosure(page: Page, open: boolean): Promise<string[]> {
  await page.setContent(`
    <main style="max-width: 20rem; padding: 1rem; font: 16px/1.5 sans-serif">
      <details${open ? ' open' : ''}>
        <summary>What exactly is saved</summary>
        <p style="margin-bottom: -3rem">Synthetic disclosure text that runs over the line below it.</p>
      </details>
      <p>Synthetic line after the disclosure.</p>
    </main>
  `);
  const found: string[] = [];
  await capture(page, '/fixture', open ? 'open' : 'closed', 'en', found);
  return found;
}

test.describe('review checker', () => {
  test.skip(!!reviewShots, 'review mode screenshots real screens, not this fixture');

  test('ignores text inside a closed disclosure', async ({ page }) => {
    expect(await disclosure(page, false)).toEqual([]);
  });

  test('still reports that text overlapping once the disclosure is open', async ({ page }) => {
    const found = await disclosure(page, true);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((finding) => finding.includes('overlap: text main > details > p'))).toBe(
      true,
    );
  });
});
