import { expect, test } from '@playwright/test';
import { logIn, SECRET } from './support/accounts';
import {
  createUserWithHabit,
  dayNotes,
  enableJournal,
  fillNewPassphrase,
  journalSection,
  newPassphrase,
  openPage,
  openSettingsGroup,
  saveTodayNote,
  signOut,
} from './support/security';

const note = 'Synthetic journal note, walked by the river';
const locked = 'Private mode is locked on this device.';
const unlocked = 'Private mode is unlocked on this device.';

test('Private mode: encrypted at rest, lock and unlock, recovery code, change passphrase, turn off', async ({
  page,
}) => {
  await createUserWithHabit(page);
  const first = newPassphrase();
  const recoveryCode = await enableJournal(page, first);

  await saveTodayNote(page, note);
  const stored = await dayNotes(page);
  expect(stored).toHaveLength(1);
  expect(stored[0]?.encrypted).toBeTruthy();
  expect(stored[0]?.text ?? null).toBeNull();
  expect(JSON.stringify(stored)).not.toContain('river');

  await openSettingsGroup(page, 'Journal & reflections');
  const section = journalSection(page);
  await section.getByRole('button', { name: 'Lock on this device' }).click();
  await expect(section.getByText('Unlock it to read and write here.')).toBeVisible();
  await openPage(page, 'Today');
  await expect(page.getByText(locked)).toBeVisible();
  await expect(page.getByLabel('A few words')).toHaveCount(0);

  await openSettingsGroup(page, 'Journal & reflections');
  await section.getByLabel('Passphrase', { exact: true }).fill(first);
  await section.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(section.getByRole('status').filter({ hasText: unlocked })).toBeVisible();
  await openPage(page, 'Today');
  await expect(page.getByLabel('A few words')).toHaveValue(note);

  await openSettingsGroup(page, 'Journal & reflections');
  await section.getByRole('button', { name: 'Lock on this device' }).click();
  await section.getByRole('button', { name: 'Use my recovery code' }).click();
  await section.getByLabel('Recovery code').fill(recoveryCode);
  await section.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(section.getByText(/Your recovery code worked/)).toBeVisible();
  const second = newPassphrase();
  await fillNewPassphrase(section, 'New passphrase', second);
  await section.getByLabel('Your login password').fill(SECRET);
  await section.getByRole('button', { name: 'Save passphrase' }).click();
  await expect(
    section.getByRole('status').filter({ hasText: 'Your passphrase is set.' }),
  ).toBeVisible();

  await section.getByRole('button', { name: 'Lock on this device' }).click();
  await section.getByLabel('Passphrase', { exact: true }).fill(first);
  await section.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(section.getByText("That passphrase doesn't open Private mode.")).toBeVisible();
  await section.getByLabel('Passphrase', { exact: true }).fill(second);
  await section.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(section.getByRole('status').filter({ hasText: unlocked })).toBeVisible();

  const third = newPassphrase();
  await section.getByRole('button', { name: 'Change passphrase' }).click();
  await section.getByLabel('Current passphrase').fill(second);
  await fillNewPassphrase(section, 'New passphrase', third);
  await section.getByLabel('Your login password').fill(SECRET);
  await section.getByRole('button', { name: 'Change passphrase', exact: true }).last().click();
  await expect(
    section.getByRole('status').filter({ hasText: 'Your passphrase is changed.' }),
  ).toBeVisible();

  await section.getByRole('button', { name: 'Lock on this device' }).click();
  await section.getByLabel('Passphrase', { exact: true }).fill(third);
  await section.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(section.getByRole('status').filter({ hasText: unlocked })).toBeVisible();

  await section.getByRole('button', { name: 'Turn off Private mode' }).click();
  await section.getByLabel('Your login password').fill(SECRET);
  await section.getByRole('button', { name: 'Turn off Private mode' }).last().click();
  await expect(section.getByRole('group', { name: 'Turn off Private mode?' })).toBeVisible();
  await section.getByRole('button', { name: 'Turn off', exact: true }).click();
  await expect(
    section.getByRole('status').filter({ hasText: 'Private mode is off.' }),
  ).toBeVisible();

  await expect.poll(async () => (await dayNotes(page))[0]?.text).toBe(note);
  expect((await dayNotes(page))[0]?.encrypted ?? null).toBeNull();
});

test('signing out locks Private mode until the passphrase is entered again', async ({ page }) => {
  const email = await createUserWithHabit(page);
  const passphrase = newPassphrase();
  await enableJournal(page, passphrase);
  await saveTodayNote(page, note);

  await signOut(page);
  await logIn(page, email);
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByText(locked)).toBeVisible();

  await page.getByLabel('Passphrase', { exact: true }).fill(passphrase);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.getByLabel('A few words')).toHaveValue(note);
});

test('losing the recovery code and the passphrase can delete what Private mode holds', async ({
  page,
}) => {
  await createUserWithHabit(page);
  await enableJournal(page, newPassphrase());
  await saveTodayNote(page, note);
  expect(await dayNotes(page)).toHaveLength(1);

  await openSettingsGroup(page, 'Journal & reflections');
  const section = journalSection(page);
  await section.getByRole('button', { name: 'Lock on this device' }).click();
  await section.getByRole('button', { name: "I lost my recovery code and can't unlock" }).click();
  await section.getByLabel('Your login password').fill(SECRET);
  await section.getByLabel('Type DELETE to confirm').fill('DELETE');
  await section.getByRole('button', { name: 'Delete it' }).click();
  await expect(
    section
      .getByRole('status')
      .filter({ hasText: 'What Private mode held is deleted and Private mode is off.' }),
  ).toBeVisible();

  expect(await dayNotes(page)).toHaveLength(0);
  await expect(section.getByRole('button', { name: 'Turn on Private mode' })).toBeVisible();
  await openPage(page, 'Today');
  await expect(page.getByLabel('A few words')).toHaveValue('');
});
