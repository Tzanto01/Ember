import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { logIn } from './support/accounts';
import {
  createUserWithHabit,
  enableJournal,
  journalSection,
  newPassphrase,
  openPage,
  openSettingsGroup,
  saveTodayNote,
} from './support/security';

const note = 'Synthetic note for the linked device';

/**
 * P has no camera: its getUserMedia returns a canvas stream that shows whatever image `window.__qrImage` holds
 * (a data URL), so the real frame reader and jsQR decode D's QR code.
 */
async function fakeCamera(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const devices = navigator.mediaDevices as MediaDevices | undefined;
    if (!devices) return;
    devices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 480;
      const context2d = canvas.getContext('2d')!;
      let image: ImageBitmap | null = null;
      let loaded = '';
      const draw = () => {
        const source = (window as unknown as { __qrImage?: string }).__qrImage;
        if (source && source !== loaded) {
          loaded = source;
          const bytes = Uint8Array.from(atob(source.split(',')[1] ?? ''), (c) => c.charCodeAt(0));
          void createImageBitmap(new Blob([bytes], { type: 'image/png' })).then(
            (bitmap) => (image = bitmap),
          );
        }
        context2d.fillStyle = '#ffffff';
        context2d.fillRect(0, 0, 480, 480);
        if (image) context2d.drawImage(image, 0, 0, 480, 480);
      };
      draw();
      setInterval(draw, 100);
      return canvas.captureStream(10);
    };
  });
}

async function noCamera(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  });
}

/** P: a new account with Private mode on and one note, signed in on its own context, still unlocked. */
async function unlockedDevice(
  browser: Browser,
  baseURL: string | undefined,
  camera: 'fake' | 'none',
) {
  const context = await browser.newContext({ baseURL });
  await (camera === 'fake' ? fakeCamera(context) : noCamera(context));
  const page = await context.newPage();
  const email = await createUserWithHabit(page);
  await enableJournal(page, newPassphrase());
  await saveTodayNote(page, note);
  return { context, page, email };
}

/** D: the same account signed in on a second session, showing its QR code. Returns the QR as a PNG data URL. */
async function lockedDevice(browser: Browser, baseURL: string | undefined, email: string) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await logIn(page, email);
  await expect(page).toHaveURL(/\/today$/);
  await page.goto('/settings/journal');
  const section = journalSection(page);
  await section.getByRole('button', { name: 'Unlock with another device' }).click();
  const qr = section.getByRole('img', { name: 'QR code to link this device' });
  await expect(qr).toBeVisible();
  const png = await qr.screenshot();
  return { context, page, section, qrImage: `data:image/png;base64,${png.toString('base64')}` };
}

async function openLinkPanel(page: Page) {
  await openSettingsGroup(page, 'Journal & reflections');
  const section = journalSection(page);
  await section.getByRole('button', { name: 'Link a new device' }).click();
  return section;
}

async function shownCode(section: ReturnType<typeof journalSection>): Promise<string> {
  const code = section.getByText('Check code').locator('..').locator('.sr-only');
  await expect(code).toHaveText(/^\d \d \d \d \d \d$/, { timeout: 30_000 });
  return ((await code.textContent()) ?? '').replace(/\s/g, '');
}

test.use({ actionTimeout: 20_000 });

test.describe('Device link v1.49', () => {
  test.describe.configure({ mode: 'serial', timeout: 150_000 });

  test('a locked device unlocks by scanning its QR code and confirming the same code on both', async ({
    browser,
    baseURL,
  }) => {
    const p = await unlockedDevice(browser, baseURL, 'fake');
    const d = await lockedDevice(browser, baseURL, p.email);
    try {
      await p.page.evaluate(
        (image) => ((window as unknown as { __qrImage: string }).__qrImage = image),
        d.qrImage,
      );
      const sender = await openLinkPanel(p.page);

      const codeP = await shownCode(sender);
      const codeD = await shownCode(d.section);
      expect(codeP).toBe(codeD);
      expect(codeP).toMatch(/^\d{6}$/);

      await expect(d.section.getByText('Private mode is unlocked on this device.')).toHaveCount(0);
      await expect(d.section.getByRole('button', { name: 'Same code' })).toBeVisible();

      await sender.getByRole('button', { name: 'Same code' }).click();
      await expect(sender.getByText(/^Sent\./)).toBeVisible();
      await expect(d.section.getByText('Private mode is unlocked on this device.')).toHaveCount(0);

      await d.section.getByRole('button', { name: 'Same code' }).click();
      await expect(
        d.section
          .getByRole('status')
          .filter({ hasText: 'Private mode is unlocked on this device.' }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(sender.getByText(/^This link is finished\./)).toBeVisible({ timeout: 30_000 });
      await expect(sender.getByRole('button', { name: 'Link a new device' })).toBeVisible();

      await openPage(d.page, 'Today');
      await expect(d.page.getByLabel('A few words')).toHaveValue(note, { timeout: 15_000 });
    } finally {
      await p.context.close();
      await d.context.close();
    }
  });

  test('the new device may confirm first and still unlocks once the other device sends', async ({
    browser,
    baseURL,
  }) => {
    const p = await unlockedDevice(browser, baseURL, 'fake');
    const d = await lockedDevice(browser, baseURL, p.email);
    try {
      await p.page.evaluate(
        (image) => ((window as unknown as { __qrImage: string }).__qrImage = image),
        d.qrImage,
      );
      const sender = await openLinkPanel(p.page);
      expect(await shownCode(sender)).toBe(await shownCode(d.section));

      await d.section.getByRole('button', { name: 'Same code' }).click();
      await expect(
        d.section.getByText('Waiting for the other device. Tap “Same code” there too.'),
      ).toBeVisible();
      await expect(d.section.getByText('Private mode is unlocked on this device.')).toHaveCount(0);

      await sender.getByRole('button', { name: 'Same code' }).click();
      await expect(
        d.section
          .getByRole('status')
          .filter({ hasText: 'Private mode is unlocked on this device.' }),
      ).toBeVisible({ timeout: 30_000 });
    } finally {
      await p.context.close();
      await d.context.close();
    }
  });

  test('"Different code" on the unlocked device sends nothing and the new device never unlocks', async ({
    browser,
    baseURL,
  }) => {
    const p = await unlockedDevice(browser, baseURL, 'fake');
    const d = await lockedDevice(browser, baseURL, p.email);
    try {
      await p.page.evaluate(
        (image) => ((window as unknown as { __qrImage: string }).__qrImage = image),
        d.qrImage,
      );
      const sender = await openLinkPanel(p.page);
      await shownCode(sender);
      await shownCode(d.section);

      await sender.getByRole('button', { name: 'Different code' }).click();
      await expect(sender.getByText(/^Nothing was sent\./)).toBeVisible();

      await expect(
        d.section.getByText('This code expired or was cancelled. Nothing was unlocked.'),
      ).toBeVisible({
        timeout: 30_000,
      });
      await expect(d.section.getByRole('button', { name: 'Same code' })).toHaveCount(0);
      await expect(d.section.getByText('Private mode is unlocked on this device.')).toHaveCount(0);
      await expect(d.section.getByRole('button', { name: 'Show a new code' })).toBeVisible();
    } finally {
      await p.context.close();
      await d.context.close();
    }
  });

  test('a device without a camera says so and points to the passphrase or recovery code', async ({
    browser,
    baseURL,
  }) => {
    const p = await unlockedDevice(browser, baseURL, 'none');
    try {
      const sender = await openLinkPanel(p.page);
      await expect(
        sender.getByText(
          'This device has no camera Ember can use. Unlock the new device with your passphrase or recovery code instead.',
        ),
      ).toBeVisible();
      await expect(sender.getByLabel('Camera view')).toHaveCount(0);
      await sender.getByRole('button', { name: 'Cancel' }).click();
      await expect(sender.getByRole('button', { name: 'Link a new device' })).toBeVisible();
    } finally {
      await p.context.close();
    }
  });
});
