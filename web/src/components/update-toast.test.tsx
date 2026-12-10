import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toApiError } from '@/lib/problem';
import { http } from '@/lib/services';
import { updateReady } from '@/lib/startup';
import { UpdateToast } from './update-toast';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

describe('UpdateToast', () => {
  afterEach(() => {
    updateReady.set(null);
    http.offlineData.set(false);
    http.offlineError.set(null);
  });

  it('offers a reload when a new version waits, and can be dismissed', async () => {
    const reload = vi.fn();
    render(<UpdateToast />);
    expect(screen.queryByText('A new version is ready.')).toBeNull();

    act(() => updateReady.set(reload));
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Reloading…' }));
    expect(reload).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('A new version is ready.')).toBeNull();
  });

  it('publishes the stack height while either toast shows and removes it once both are dismissed', async () => {
    const stack = () => document.documentElement.style.getPropertyValue('--toast-stack');
    render(<UpdateToast />);
    expect(stack()).toBe('');

    act(() => {
      updateReady.set(vi.fn());
      http.offlineData.set(true);
    });
    expect(stack()).not.toBe('');

    const [dismissOffline, dismissUpdate] = screen.getAllByRole('button', { name: 'Dismiss' });
    await userEvent.click(dismissOffline);
    expect(screen.getByText('A new version is ready.')).toBeInTheDocument();
    expect(stack()).not.toBe('');

    await userEvent.click(dismissUpdate);
    expect(screen.queryByText('A new version is ready.')).toBeNull();
    expect(stack()).toBe('');
  });

  it("says the habits on screen come from this device, because the device is offline, Ember is updating or the server can't be reached", () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<UpdateToast />);

    act(() => http.offlineData.set(true));
    expect(screen.getByRole('status')).toHaveTextContent(
      "You're offline, so this is what Ember saved on this device.",
    );

    online.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      "Ember can't reach its server right now, so this is what it saved on this device.",
    );
    expect(screen.getByRole('status')).not.toHaveTextContent(/offline/);

    act(() => http.offlineError.set(toApiError(503, { type: 'maintenance', reason: 'updating' })));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Ember is updating right now, so this is what it saved on this device.',
    );

    act(() =>
      http.offlineError.set(toApiError(503, { type: 'maintenance', reason: 'unreachable' })),
    );
    expect(screen.getByRole('status')).toHaveTextContent("Ember can't reach its server right now");

    act(() => http.offlineData.set(false));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
