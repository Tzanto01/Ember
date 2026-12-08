import { expect, test } from '@playwright/test';
import { createHabit, createWebUser } from './support/accounts';

test('a check-in made offline syncs once the browser is back online', async ({ page, context }) => {
  await createWebUser(page);
  await createHabit(page, 'Stretch');
  const checkIn = page.getByRole('button', { name: 'Check in Stretch for today' });
  await expect(checkIn).toHaveAttribute('aria-pressed', 'false');

  await context.setOffline(true);
  await checkIn.click();
  await expect(checkIn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/saved on this device/)).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText(/saved on this device/)).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Check in Stretch for today' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test.describe('on a short phone screen', () => {
  test.use({ viewport: { width: 412, height: 600 } });

  test('the change saved on this device stays in view next to the row that was just checked in', async ({
    page,
    context,
  }) => {
    await createWebUser(page);
    const names = ['Stretch', 'Water', 'Read', 'Walk', 'Journal', 'Floss'];
    for (const name of names) await createHabit(page, name);
    const last = page.getByRole('button', { name: 'Check in Floss for today' });
    await last.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

    await context.setOffline(true);
    await last.click();
    await expect(last).toHaveAttribute('aria-pressed', 'true');

    const notice = page.getByRole('banner').getByText(/saved on this device/);
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('banner').getByRole('status').filter({ hasText: /saved on this device/ })).toBeVisible();
    const noticeBox = await notice.boundingBox();
    const checkedBox = await last.boundingBox();
    expect(noticeBox).not.toBeNull();
    expect(checkedBox).not.toBeNull();
    const apart =
      noticeBox!.y + noticeBox!.height <= checkedBox!.y ||
      checkedBox!.y + checkedBox!.height <= noticeBox!.y ||
      noticeBox!.x + noticeBox!.width <= checkedBox!.x ||
      checkedBox!.x + checkedBox!.width <= noticeBox!.x;
    expect(apart).toBe(true);

    const focusedName = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        return el?.getAttribute('aria-label') ?? el?.textContent?.trim() ?? '';
      });
    const banner = page.getByRole('banner');
    const focusedTopBelowHeader = async () => {
      const header = await banner.boundingBox();
      const focused = await page.locator(':focus').boundingBox();
      return header !== null && focused !== null && focused.y >= header.y + header.height;
    };
    await expect(notice).toBeVisible();
    let reachedTop = false;
    for (let press = 0; press < 40 && !reachedTop; press++) {
      await page.keyboard.press('Shift+Tab');
      const name = await focusedName();
      if (!/^(Edit|Options for) /.test(name)) continue;
      await expect.poll(focusedTopBelowHeader, { message: `${name} is hidden under the header` }).toBe(true);
      reachedTop = name === 'Edit Stretch' || name === 'Options for Stretch';
    }
    expect(reachedTop).toBe(true);

    await context.setOffline(false);
    await expect(page.getByText(/saved on this device/)).toBeHidden();
  });
});

test('the open guide panel stays right under the header while the saved-on-this-device line comes and goes', async ({
  page,
  context,
}) => {
  await createWebUser(page);
  await createHabit(page, 'Stretch');
  await page.getByRole('button', { name: 'How this works' }).click();
  const guide = page.getByRole('dialog', { name: /explained/ });
  await expect(guide).toBeVisible();
  const banner = page.getByRole('banner');
  const gapBelowHeader = async () => {
    const header = await banner.boundingBox();
    const panel = await guide.boundingBox();
    return header && panel ? Math.round(panel.y - (header.y + header.height)) : null;
  };
  await expect.poll(gapBelowHeader).toBe(0);

  await context.setOffline(true);
  await page.getByRole('button', { name: 'Check in Stretch for today' }).click();
  await expect(banner.getByText(/saved on this device/)).toBeVisible();
  await expect.poll(gapBelowHeader).toBe(0);

  await context.setOffline(false);
  await expect(page.getByText(/saved on this device/)).toBeHidden();
  await expect.poll(gapBelowHeader).toBe(0);
});
