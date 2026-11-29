import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { weeklyCheerOn } from '@/lib/native/weekly-cheer';
import { openSettings, resetSettings, stubSettingsMedia } from '@/test/settings-page';

vi.mock('@/lib/env', async (original) => ({
  env: { ...(await original<typeof import('@/lib/env')>()).env },
}));
vi.mock('@/lib/services', async (original) => {
  const { Store } = await import('@/lib/store');
  return {
    ...(await original<typeof import('@/lib/services')>()),
    localMode: { mode: new Store('account'), evicted: new Store(false) },
    reminders: { exactAllowed: async () => true },
  };
});

const permission = vi.hoisted(() => ({ display: 'prompt', answer: 'granted' }));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: permission.display }),
    requestPermissions: async () => ({ display: permission.answer }),
  },
}));

describe('WeeklyCheerRow', { timeout: 15_000 }, () => {
  beforeEach(() => {
    stubSettingsMedia();
  });

  afterEach(() => {
    resetSettings();
    weeklyCheerOn.set(false);
    permission.display = 'prompt';
    permission.answer = 'granted';
  });

  it('is not offered on the web, where it cannot reach the phone', async () => {
    env.native = false;
    await openSettings('/settings/reminders');

    expect(await screen.findByRole('heading', { name: /reminders/i })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Weekly cheer' })).not.toBeInTheDocument();
  });

  it('on the phone is off until turned on for this device, asking for notifications first', async () => {
    env.native = true;
    const user = userEvent.setup();
    await openSettings('/settings/reminders');
    const toggle = await screen.findByRole('switch', { name: 'Weekly cheer' });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/This device/);

    await user.click(toggle);

    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(weeklyCheerOn.get()).toBe(true);
  });

  it('stays off and says how to allow notifications when they are refused', async () => {
    env.native = true;
    permission.answer = 'denied';
    const user = userEvent.setup();
    await openSettings('/settings/reminders');

    await user.click(await screen.findByRole('switch', { name: 'Weekly cheer' }));

    expect(
      await screen.findByText(
        "Notifications are off for Ember on this phone. You can turn them on in your phone's settings.",
      ),
    ).toBeInTheDocument();
    expect(weeklyCheerOn.get()).toBe(false);
  });
});
