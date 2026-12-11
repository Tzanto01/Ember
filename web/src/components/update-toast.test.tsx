import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { toApiError } from '@/lib/problem';
import { http } from '@/lib/services';
import { updateReady } from '@/lib/startup';
import { showToast, toast, toastMs } from '@/lib/toast';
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

  it('shows a short confirmation that is announced once and hides by itself', () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
      toast.set(null);
    });
    const { container } = render(<UpdateToast />);
    const live = container.querySelector('[aria-live="polite"]')!;

    act(() => showToast('Note on Walk saved.'));
    expect(screen.getByRole('status')).toHaveTextContent('Note on Walk saved.');
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'off');
    expect(live).toHaveTextContent('Note on Walk saved.');

    act(() => {
      vi.advanceTimersByTime(toastMs);
    });
    expect(screen.queryByRole('status')).toBeNull();
    expect(live).toBeEmptyDOMElement();
  });

  it('lets the confirmation be dismissed before it hides', async () => {
    render(<UpdateToast />);
    act(() => showToast('Note on Walk removed.'));

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
