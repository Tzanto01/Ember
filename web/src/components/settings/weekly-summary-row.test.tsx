import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/lib/services';
import { me } from '@/test/test-support';
import { openSettings, resetSettings, stubSettingsMedia } from '@/test/settings-page';

vi.mock('@/lib/env', async (original) => ({
  env: { ...(await original<typeof import('@/lib/env')>()).env },
}));
vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account'), evicted: new Store(false) },
  };
});

const linked = { ...me, discord: { linked: true, id: '123456789012345678' } };

describe('WeeklySummaryRow', { timeout: 15_000 }, () => {
  beforeEach(() => {
    stubSettingsMedia();
  });

  afterEach(() => {
    resetSettings();
  });

  it('is not offered without a linked Discord account', async () => {
    await openSettings('/settings/reminders');

    expect(await screen.findByRole('heading', { name: /reminders/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('switch', { name: 'Weekly summary on Discord' }),
    ).not.toBeInTheDocument();
  });

  it('with Discord linked sends the summary until turned off, saving that to the account', async () => {
    const user = userEvent.setup();
    const { fetch } = await openSettings('/settings/reminders', linked);
    const toggle = await screen.findByRole('switch', { name: 'Weekly summary on Discord' });
    expect(toggle).toBeChecked();

    await user.click(toggle);

    const sent = await fetch.next('PATCH', '/api/me');
    expect(sent.body).toEqual({ discordWeeklySummary: false });
    sent.respond(200, { ...linked, discordWeeklySummary: false });
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(toggle).not.toBeChecked();
    expect(auth.me.get()?.discordWeeklySummary).toBe(false);
  });
});
