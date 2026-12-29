import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/lib/services';
import { me } from '@/test/test-support';
import { openSettings, resetSettings, stubSettingsMedia } from '@/test/settings-page';

vi.mock('@/lib/env', async (original) => ({ env: { ...(await original<typeof import('@/lib/env')>()).env } }));
const exactAlarms = vi.hoisted(() => ({ beta: false, allowed: false, allowExact: vi.fn() }));
const enablePhone = vi.hoisted(() => vi.fn());
vi.mock('@/lib/native/updater', async (original) => ({
  ...(await original<typeof import('@/lib/native/updater')>()),
  updaterAvailable: () => exactAlarms.beta,
}));
vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account'), evicted: new Store(false) },
    reminders: {
      exactAllowed: async () => exactAlarms.allowed,
      allowExact: (...args: unknown[]) => exactAlarms.allowExact(...args),
      enablePhone: () => enablePhone(),
    },
  };
});

describe('DayEndRow', { timeout: 15_000 }, () => {
  beforeEach(() => {
    stubSettingsMedia();
  });

  afterEach(() => {
    resetSettings();
  });

  it('is midnight until an hour is chosen, saving that to the account, and can go back to midnight', async () => {
    const user = userEvent.setup();
    const { fetch } = await openSettings('/settings/language');
    const select = screen.getByRole('combobox', { name: 'My day ends at' });
    expect(select).toHaveDisplayValue('Midnight (default)');
    expect(within(select).getAllByRole('option')).toHaveLength(13);
    expect(document.getElementById('day-end')?.parentElement).toBe(document.getElementById('units')?.parentElement);
    expect(select).toHaveAccessibleDescription(/^For late nights\. Until this time/);

    await user.selectOptions(select, '10:00 AM');
    const patch = await fetch.next('PATCH', '/api/me');
    expect(patch.body).toEqual({ dayEndHour: 10 });
    patch.respond(200, { ...me, dayEndHour: 10 });
    await waitFor(() => expect(auth.me.get()?.dayEndHour).toBe(10));
    expect(select).toHaveDisplayValue('10:00 AM');
    expect(screen.getByText('Saved.')).toBeInTheDocument();

    await user.selectOptions(select, 'Midnight (default)');
    expect((await fetch.next('PATCH', '/api/me')).body).toEqual({ dayEndHour: 0 });
  });
});
