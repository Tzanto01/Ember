import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import { env } from '@/lib/env';
import { type JournalApi, type JournalState, WrongSecretError } from '@/lib/journal/types';
import { checkPassphrase, suggestPassphrase } from '@/lib/journal/passphrase';
import { saveExport } from '@/lib/native/save-file';
import { Store } from '@/lib/store';
import { ApiError } from '@/lib/problem';
import { me } from '@/test/test-support';
import { JournalSettings } from './journal-settings';

vi.mock('@/lib/env', async (original) => ({
  env: { ...(await original<typeof import('@/lib/env')>()).env },
}));
vi.mock('@/lib/native/save-file', () => ({ saveExport: vi.fn(async () => true) }));
vi.mock('@/lib/journal/passphrase', async (original) => ({
  ...(await original<typeof import('@/lib/journal/passphrase')>()),
  preparePassphraseCheck: vi.fn(),
  checkPassphrase: vi.fn(),
  suggestPassphrase: vi.fn(),
}));

const recoveryCode = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789';
const shownCode = 'ABCD EFGH JKMN PQRS TVWX YZ01 2345 6789';
const groups = shownCode.split(' ');
const loginPassword = 'synthetic-login-1';

beforeEach(() => {
  vi.mocked(checkPassphrase).mockResolvedValue({ ok: true });
  vi.mocked(suggestPassphrase).mockResolvedValue('amber-fox-river-stone-lamp-cloud');
});

function setup(
  state: JournalState,
  { turningOff = false, remembered = false, encryptedLeft = 0, hasPassphrase = true } = {},
) {
  const journal = {
    ...fakeJournal({ state }),
    turningOff: new Store(turningOff),
    remembered: new Store(remembered),
    enable: vi.fn<JournalApi['enable']>(),
    unlock: vi.fn<JournalApi['unlock']>(),
    setPassphrase: vi.fn<JournalApi['setPassphrase']>(),
    removePassphrase: vi.fn<JournalApi['removePassphrase']>(),
    hasPassphrase: vi.fn<JournalApi['hasPassphrase']>().mockResolvedValue(hasPassphrase),
    disable: vi.fn<JournalApi['disable']>(),
    exportDecrypted: vi.fn<JournalApi['exportDecrypted']>(),
  };
  renderWithJournal(
    <JournalSettings
      me={{
        ...me,
        journal: { ...me.journal, encrypted: state !== 'off', turningOff, encryptedLeft },
      }}
    />,
    journal,
  );
  return { journal, user: userEvent.setup() };
}

describe('JournalSettings', () => {
  it('turns on with the recovery code alone: no passphrase unless asked for', async () => {
    const { journal, user } = setup('off');
    journal.enable.mockResolvedValue({ recoveryCode });

    await user.click(await screen.findByRole('button', { name: 'Turn on Private mode' }));
    expect(screen.getByText('Please enter your login password.')).toBeInTheDocument();
    expect(journal.enable).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Passphrase')).toBeNull();

    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Turn on Private mode' }));

    expect(journal.enable).toHaveBeenCalledWith(null, true, loginPassword);
  });

  it('turns on with a passphrase only when both entries match and the login password is given', async () => {
    const { journal, user } = setup('off');
    journal.enable.mockResolvedValue({ recoveryCode });
    const submit = () => user.click(screen.getByRole('button', { name: 'Turn on Private mode' }));

    await user.click(await screen.findByRole('checkbox', { name: 'Also use a passphrase' }));
    await user.type(screen.getByLabelText('Passphrase'), 'quiet evening lamp');
    await user.type(screen.getByLabelText('Type it again'), 'quiet evening lamb');
    await submit();
    expect(screen.getByText("The two passphrases don't match yet.")).toBeInTheDocument();

    await user.clear(screen.getByLabelText('Type it again'));
    await user.type(screen.getByLabelText('Type it again'), 'quiet evening lamp');
    await submit();
    expect(screen.getByText('Please enter your login password.')).toBeInTheDocument();
    expect(journal.enable).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await submit();
    expect(journal.enable).toHaveBeenCalledWith('quiet evening lamp', true, loginPassword);
  });

  it('refuses a passphrase that is too easy to guess, and goes on without one', async () => {
    const { journal, user } = setup('off');
    journal.enable.mockResolvedValue({ recoveryCode });
    vi.mocked(checkPassphrase).mockResolvedValue({ ok: false, reason: 'weak' });

    await user.click(await screen.findByRole('checkbox', { name: 'Also use a passphrase' }));
    await user.type(screen.getByLabelText('Passphrase'), 'my dog is called bella');
    await user.type(screen.getByLabelText('Type it again'), 'my dog is called bella');
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Turn on Private mode' }));

    expect(await screen.findByText(/That passphrase is too easy to guess/)).toBeInTheDocument();
    expect(journal.enable).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox', { name: 'Also use a passphrase' }));
    await user.click(screen.getByRole('button', { name: 'Turn on Private mode' }));
    expect(journal.enable).toHaveBeenCalledWith(null, true, loginPassword);
  });

  it('"Suggest one" fills both entries and shows the suggestion to write down', async () => {
    const { journal, user } = setup('off');
    journal.enable.mockResolvedValue({ recoveryCode });

    await user.click(await screen.findByRole('checkbox', { name: 'Also use a passphrase' }));
    await user.click(screen.getByRole('button', { name: 'Suggest one' }));

    expect(await screen.findByText('amber-fox-river-stone-lamp-cloud')).toBeInTheDocument();
    expect(screen.getByLabelText('Passphrase')).toHaveValue('amber-fox-river-stone-lamp-cloud');
    expect(screen.getByLabelText('Type it again')).toHaveValue('amber-fox-river-stone-lamp-cloud');
    expect(screen.getByRole('button', { name: 'Copy passphrase' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Turn on Private mode' }));
    expect(journal.enable).toHaveBeenCalledWith(
      'amber-fox-river-stone-lamp-cloud',
      true,
      loginPassword,
    );
  });

  it('shows the recovery code once and finishes only after two of its groups are typed back', async () => {
    const { journal, user } = setup('off');
    journal.enable.mockImplementation(async () => {
      journal.state.set('unlocked');
      return { recoveryCode };
    });

    await user.type(await screen.findByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Turn on Private mode' }));

    expect(await screen.findByText(shownCode)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getAllByText('Please type that group of your code.')).toHaveLength(2);
    expect(screen.getByText(shownCode)).toBeInTheDocument();

    const asked = screen.getAllByLabelText(/^Group \d$/);
    expect(asked).toHaveLength(2);
    await user.type(asked[0]!, 'WXYZ');
    await user.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getByText(/That doesn't match group \d of your code/)).toBeInTheDocument();
    expect(screen.getByText(shownCode)).toBeInTheDocument();

    for (const input of asked) {
      const label =
        screen.getByText(/^Group \d$/, { selector: `label[for="${input.id}"]` }).textContent ?? '';
      await user.clear(input);
      await user.type(input, groups[Number(label.replace('Group ', '')) - 1]!.toLowerCase());
    }
    await user.click(screen.getByRole('button', { name: 'Finish' }));

    expect(screen.queryByText(shownCode)).toBeNull();
    expect(screen.getByText('Private mode is ready.')).toBeInTheDocument();
  });

  it('shows a wrong passphrase as a gentle field error and stays locked', async () => {
    const { journal, user } = setup('locked');
    journal.unlock.mockRejectedValue(new WrongSecretError());

    await user.type(await screen.findByLabelText('Passphrase'), 'not the passphrase');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(journal.unlock).toHaveBeenCalledWith({ passphrase: 'not the passphrase' }, false);
    await waitFor(() =>
      expect(screen.getByLabelText('Passphrase')).toHaveAttribute('aria-invalid', 'true'),
    );
    expect(screen.getByText(/That passphrase doesn't open Private mode/)).toBeInTheDocument();
  });

  it('unlocks a key without a passphrase with the recovery code only', async () => {
    const { journal, user } = setup('locked', { hasPassphrase: false });
    journal.unlock.mockImplementation(async () => {
      journal.state.set('unlocked');
      return { needsNewPassphrase: false };
    });

    await user.type(await screen.findByLabelText('Recovery code'), recoveryCode);
    expect(screen.queryByLabelText('Passphrase')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use my passphrase instead' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(journal.unlock).toHaveBeenCalledWith({ recoveryCode }, false);
    expect(await screen.findByText('Private mode is unlocked on this device.')).toBeInTheDocument();
  });

  it('after a recovery-code unlock offers a new passphrase before anything else', async () => {
    const { journal, user } = setup('locked');
    journal.unlock.mockImplementation(async () => {
      journal.state.set('unlocked');
      return { needsNewPassphrase: true };
    });
    journal.setPassphrase.mockResolvedValue(undefined);

    await user.click(await screen.findByRole('button', { name: 'Use my recovery code' }));
    await user.type(screen.getByLabelText('Recovery code'), recoveryCode);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(journal.unlock).toHaveBeenCalledWith({ recoveryCode }, false);
    await user.type(await screen.findByLabelText('New passphrase'), 'warm kettle morning');
    expect(screen.queryByRole('button', { name: 'Change passphrase' })).toBeNull();
    await user.type(screen.getByLabelText('Type it again'), 'warm kettle morning');
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Save passphrase' }));

    expect(journal.setPassphrase).toHaveBeenCalledWith('warm kettle morning', loginPassword);
    expect(await screen.findByRole('button', { name: 'Change passphrase' })).toBeInTheDocument();
  });

  it('lets a recovery-code unlock skip the new passphrase', async () => {
    const { journal, user } = setup('locked');
    journal.unlock.mockImplementation(async () => {
      journal.state.set('unlocked');
      return { needsNewPassphrase: true };
    });

    await user.click(await screen.findByRole('button', { name: 'Use my recovery code' }));
    await user.type(screen.getByLabelText('Recovery code'), recoveryCode);
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(journal.setPassphrase).not.toHaveBeenCalled();
    expect(screen.getByText('Private mode is unlocked on this device.')).toBeInTheDocument();
  });

  it('adds a passphrase to a key that has none, after the recovery code', async () => {
    const { journal, user } = setup('unlocked', { hasPassphrase: false });
    journal.unlock.mockResolvedValue({ needsNewPassphrase: false });
    journal.setPassphrase.mockResolvedValue(undefined);
    expect(screen.queryByRole('button', { name: 'Stop using a passphrase' })).toBeNull();

    await user.click(await screen.findByRole('button', { name: 'Add a passphrase' }));
    await user.type(screen.getByLabelText('Recovery code'), recoveryCode);
    await user.type(screen.getByLabelText('Passphrase'), 'warm kettle morning');
    await user.type(screen.getByLabelText('Type it again'), 'warm kettle morning');
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Add a passphrase' }));

    expect(journal.unlock).toHaveBeenCalledWith({ recoveryCode }, false);
    expect(journal.setPassphrase).toHaveBeenCalledWith('warm kettle morning', loginPassword);
    expect(await screen.findByText('Your passphrase is added.')).toBeInTheDocument();
  });

  it('stops using a passphrase after the recovery code', async () => {
    const { journal, user } = setup('unlocked');
    journal.unlock.mockResolvedValue({ needsNewPassphrase: false });
    journal.removePassphrase.mockResolvedValue(undefined);

    await user.click(await screen.findByRole('button', { name: 'Stop using a passphrase' }));
    await user.click(screen.getByRole('button', { name: 'Remove passphrase' }));
    expect(screen.getByText('Please enter your recovery code.')).toBeInTheDocument();
    expect(journal.removePassphrase).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Recovery code'), recoveryCode);
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Remove passphrase' }));

    expect(journal.unlock).toHaveBeenCalledWith({ recoveryCode }, false);
    expect(journal.removePassphrase).toHaveBeenCalledWith(loginPassword);
    expect(await screen.findByText(/Your passphrase is removed/)).toBeInTheDocument();
  });

  it('turns Private mode off with the login password', async () => {
    const { journal, user } = setup('unlocked');
    journal.disable.mockImplementation(async () => journal.state.set('off'));

    await user.click(await screen.findByRole('button', { name: 'Turn off Private mode' }));
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Turn off Private mode' }));
    expect(journal.disable).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole('group', { name: 'Turn off Private mode?' })).getByRole('button', {
        name: 'Turn off',
      }),
    );

    expect(journal.disable).toHaveBeenCalledWith(loginPassword);
    expect(await screen.findByText(/Private mode is off/)).toBeInTheDocument();
  });

  it('asks once more before turning off, and keeping it private calls nothing', async () => {
    const { journal, user } = setup('unlocked');

    await user.click(await screen.findByRole('button', { name: 'Turn off Private mode' }));
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Turn off Private mode' }));
    const question = screen.getByRole('group', { name: 'Turn off Private mode?' });
    expect(question).toHaveAccessibleDescription(/stored readable on Ember's server again/);
    const keep = within(question).getByRole('button', { name: 'Keep it private' });
    expect(keep).toHaveFocus();

    await user.click(keep);
    expect(screen.queryByRole('group', { name: 'Turn off Private mode?' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Turn off Private mode' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Turn off Private mode' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Turn off Private mode?' })).toBeNull();
    expect(journal.disable).not.toHaveBeenCalled();
    expect(journal.state.get()).toBe('unlocked');
  });

  it('while turning off, tells a wrong login password apart from an entry the server turned down', async () => {
    const { journal, user } = setup('unlocked');
    journal.disable
      .mockRejectedValueOnce(new ApiError(400, { status: 400, errors: { password: ['Wrong'] } }))
      .mockRejectedValueOnce(new ApiError(400, { status: 400, errors: { text: ['Too long'] } }));
    const turnOff = async () => {
      await user.click(screen.getByRole('button', { name: 'Turn off Private mode' }));
      await user.click(screen.getByRole('button', { name: 'Turn off' }));
    };

    await user.click(await screen.findByRole('button', { name: 'Turn off Private mode' }));
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await turnOff();
    expect(
      await screen.findByText("That login password doesn't match. Try again."),
    ).toBeInTheDocument();

    await turnOff();
    await waitFor(() => expect(journal.disable).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByText("That login password doesn't match. Try again.")).toBeNull(),
    );
    expect(screen.getByLabelText('Your login password')).not.toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  it('while turning off on a locked device, asks to unlock first, then finishes with the login password', async () => {
    const { journal, user } = setup('locked', { turningOff: true, encryptedLeft: 3 });
    journal.unlock.mockImplementation(async () => {
      journal.state.set('unlocked');
      return { needsNewPassphrase: false };
    });
    journal.disable.mockImplementation(async () => {
      journal.turningOff.set(false);
      journal.state.set('off');
    });

    expect(await screen.findByText(/Unlock it on this device to carry on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finish turning off' })).toBeNull();
    await user.type(screen.getByLabelText('Passphrase'), 'quiet evening lamp');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));

    expect(await screen.findByText('Making 3 items readable again: 3 to go.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finish turning off' }));
    expect(screen.getByText('Please enter your login password.')).toBeInTheDocument();
    expect(journal.disable).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Your login password'), loginPassword);
    await user.click(screen.getByRole('button', { name: 'Finish turning off' }));

    expect(journal.disable).toHaveBeenCalledWith(loginPassword);
    expect(await screen.findByText(/Private mode is off/)).toBeInTheDocument();
  });

  it('change passphrase starts "Remember on this device" from what this device does now', async () => {
    const { user } = setup('unlocked', { remembered: true });

    await user.click(await screen.findByRole('button', { name: 'Change passphrase' }));

    expect(screen.getByRole('checkbox', { name: 'Remember on this device' })).toBeChecked();
  });

  it('offers the decrypted export in the app and saves it through the native-aware save helper', async () => {
    env.native = true;
    onTestFinished(() => {
      env.native = false;
    });
    const { journal, user } = setup('unlocked');
    const file = {
      blob: new Blob(['{}'], { type: 'application/json' }),
      fileName: 'ember-journal.json',
    };
    journal.exportDecrypted.mockResolvedValue(file);

    await user.click(
      await screen.findByRole('button', { name: 'Export what I wrote (decrypted)' }),
    );

    await waitFor(() => expect(saveExport).toHaveBeenCalledWith(file));
  });
});
