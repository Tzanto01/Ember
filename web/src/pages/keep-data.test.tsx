import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveExport } from '@/lib/native/save-file';
import { auth, backup, localMode, upgrade } from '@/lib/services';
import { me } from '@/test/test-support';
import { renderPage } from '@/test/test-utils';
import KeepDataPage from './keep-data';

vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: {
      mode: new Store('upgrading'),
      evicted: new Store(false),
      cancelUpgrade: vi.fn(async () => {}),
      finishUpgrade: vi.fn(async () => {}),
    },
    upgrade: {
      summary: vi.fn(),
      run: vi.fn(),
      pendingRecoveryCode: vi.fn(async () => null),
      acknowledge: vi.fn(async () => {}),
    },
    backup: { exportBackup: vi.fn(async () => ({})), markBackedUp: vi.fn(async () => {}) },
  };
});
vi.mock('@/lib/native/save-file', () => ({ saveExport: vi.fn(async () => true) }));
vi.mock('@/lib/journal/passphrase', async (original) => ({
  ...(await original<typeof import('@/lib/journal/passphrase')>()),
  preparePassphraseCheck: vi.fn(),
  checkPassphrase: vi.fn(async () => ({ ok: true })),
}));

const summary = { habits: 12, checkIns: 340, notes: 8, moods: 0 };

async function open() {
  const router = renderPage('/keep-data', KeepDataPage, '/keep-data');
  expect(await screen.findByText('12 habits, 340 check-ins, 8 journal entries')).toBeInTheDocument();
  return router;
}

describe('KeepDataPage', () => {
  beforeEach(() => {
    auth.setMe(me);
    vi.mocked(upgrade.summary).mockResolvedValue(summary);
  });

  afterEach(() => {
    auth.clearSession();
    vi.clearAllMocks();
  });

  it('moves the data without a private journal and goes to Today, once even when pressed twice', async () => {
    let finish = () => {};
    vi.mocked(upgrade.run).mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve({ ok: true, recoveryCode: null }))),
    );
    const user = userEvent.setup();
    const router = await open();

    await user.click(screen.getByRole('button', { name: 'Move my data' }));
    await user.click(screen.getByRole('button', { name: /Moving your data/ }));
    finish();

    await waitFor(() => expect(router.state.location.pathname).toBe('/today'));
    expect(upgrade.run).toHaveBeenCalledOnce();
    expect(upgrade.run).toHaveBeenCalledWith(undefined);
  });

  it('turns on Private mode with a recovery code alone and shows the code once', async () => {
    vi.mocked(upgrade.run).mockResolvedValue({ ok: true, recoveryCode: 'ABCD-EFGH-IJKL' });
    const user = userEvent.setup();
    const router = await open();

    await user.click(screen.getByRole('checkbox', { name: 'Turn on Private mode (recommended)' }));
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
    await user.type(screen.getByLabelText('Your login password'), 'login secret');
    await user.click(screen.getByRole('button', { name: 'Move my data' }));

    expect(upgrade.run).toHaveBeenCalledWith({
      privateJournal: { passphrase: null, remember: true, password: 'login secret' },
    });
    expect(await screen.findByText('ABCD EFGH IJKL')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/keep-data');

    const groups = ['ABCD', 'EFGH', 'IJKL'];
    for (const input of screen.getAllByLabelText(/^Group \d$/)) {
      const n = Number(screen.getByText(/^Group \d$/, { selector: `label[for="${input.id}"]` }).textContent?.slice(-1));
      await user.type(input, groups[n - 1]!);
    }
    await user.click(screen.getByRole('button', { name: 'Finish' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/today'));
    expect(upgrade.acknowledge).toHaveBeenCalledOnce();
    expect(screen.queryByText('ABCD EFGH IJKL')).toBeNull();
  });

  it('offers nothing to continue past until the waiting recovery code has been looked up', async () => {
    let resolveCode = (_code: string) => {};
    vi.mocked(upgrade.summary).mockResolvedValueOnce(null);
    vi.mocked(upgrade.pendingRecoveryCode).mockReturnValueOnce(new Promise((resolve) => (resolveCode = resolve)));
    renderPage('/keep-data', KeepDataPage, '/keep-data');

    await waitFor(() => expect(upgrade.summary).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();

    resolveCode('ABCD-EFGH-IJKL');

    expect(await screen.findByText('ABCD EFGH IJKL')).toBeInTheDocument();
  });

  it('shows a recovery code that was not acknowledged before the app closed', async () => {
    vi.mocked(upgrade.pendingRecoveryCode).mockResolvedValueOnce('ABCD-EFGH-IJKL');
    renderPage('/keep-data', KeepDataPage, '/keep-data');

    expect(await screen.findByText('ABCD EFGH IJKL')).toBeInTheDocument();
    expect(upgrade.run).not.toHaveBeenCalled();
  });

  it('does not move anything while the passphrases differ', async () => {
    const user = userEvent.setup();
    await open();

    await user.click(screen.getByRole('checkbox', { name: 'Turn on Private mode (recommended)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Also use a passphrase' }));
    await user.type(screen.getByLabelText('Passphrase'), 'a calm long phrase');
    await user.type(screen.getByLabelText('Type it again'), 'a different phrase');
    await user.type(screen.getByLabelText('Your login password'), 'login secret');
    await user.click(screen.getByRole('button', { name: 'Move my data' }));

    expect(await screen.findByText("The two passphrases don't match yet.")).toBeInTheDocument();
    expect(upgrade.run).not.toHaveBeenCalled();
  });

  it('sends the passphrase along when one is chosen', async () => {
    vi.mocked(upgrade.run).mockResolvedValue({ ok: true, recoveryCode: 'ABCD-EFGH-IJKL' });
    const user = userEvent.setup();
    await open();

    await user.click(screen.getByRole('checkbox', { name: 'Turn on Private mode (recommended)' }));
    await user.click(screen.getByRole('checkbox', { name: 'Also use a passphrase' }));
    await user.type(screen.getByLabelText('Passphrase'), 'a calm long phrase');
    await user.type(screen.getByLabelText('Type it again'), 'a calm long phrase');
    await user.type(screen.getByLabelText('Your login password'), 'login secret');
    await user.click(screen.getByRole('button', { name: 'Move my data' }));

    await waitFor(() =>
      expect(upgrade.run).toHaveBeenCalledWith({
        privateJournal: { passphrase: 'a calm long phrase', remember: true, password: 'login secret' },
      }),
    );
  });

  it('on an account that already has habits, offers another account or staying without one', async () => {
    vi.mocked(upgrade.run).mockResolvedValue({
      ok: false,
      reason: 'conflict',
      message: 'This account already has habits, so nothing was moved.',
    });
    const user = userEvent.setup();
    const router = await open();

    await user.click(screen.getByRole('button', { name: 'Move my data' }));

    expect(await screen.findByRole('heading', { name: 'This account already has habits' })).toBeInTheDocument();
    expect(screen.getByText('This account already has habits, so nothing was moved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use a different account' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep using Ember without an account' }));

    expect(localMode.cancelUpgrade).toHaveBeenCalledOnce();
    await waitFor(() => expect(router.state.location.pathname).toBe('/today'));
  });

  it('shows a failed move and lets the user try again', async () => {
    vi.mocked(upgrade.run)
      .mockResolvedValueOnce({ ok: false, reason: 'failed', message: "Your data didn't move this time." })
      .mockResolvedValueOnce({ ok: true, recoveryCode: null });
    const user = userEvent.setup();
    const router = await open();

    await user.click(screen.getByRole('button', { name: 'Move my data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Your data didn't move this time.");
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/today'));
    expect(upgrade.run).toHaveBeenCalledTimes(2);
  });

  it('with nothing waiting, Continue finishes the upgrade before going to Today', async () => {
    vi.mocked(upgrade.summary).mockResolvedValue(null);
    const router = renderPage('/keep-data', KeepDataPage, '/keep-data');

    await userEvent.setup().click(await screen.findByRole('button', { name: 'Continue' }));

    expect(localMode.finishUpgrade).toHaveBeenCalledOnce();
    await waitFor(() => expect(router.state.location.pathname).toBe('/today'));
  });

  it('says which entries stay behind and records a backup only once it was saved', async () => {
    vi.mocked(upgrade.summary).mockResolvedValue({ ...summary, leftOut: { notes: 3, habitNotes: 2, lowDays: 1 } });
    vi.mocked(saveExport).mockResolvedValueOnce(false);
    const user = userEvent.setup();
    await open();

    expect(
      screen.getByText(
        "3 journal entries, 2 habit notes, and 1 low day from before your habits started can't be moved to the account. To keep them, export a backup first.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export backup first' }));
    expect(saveExport).toHaveBeenCalledOnce();
    expect(backup.markBackedUp).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Export backup first' }));

    expect(await screen.findByText('Backup saved.')).toBeInTheDocument();
    expect(backup.markBackedUp).toHaveBeenCalledOnce();
  });
});
