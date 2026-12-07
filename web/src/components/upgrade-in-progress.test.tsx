import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { UpgradeInProgress } from './upgrade-in-progress';

const native = vi.hoisted(() => ({ resume: null as (() => void) | null, listening: new Set<() => void>() }));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: async (event: string, listener: () => void) => {
      if (event === 'resume') native.resume = listener;
      native.listening.add(listener);
      return {
        remove: async () => {
          native.listening.delete(listener);
          if (native.resume === listener) native.resume = null;
        },
      };
    },
  },
}));

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function fire(target: Window | Document, type: string) {
  await act(async () => {
    target.dispatchEvent(new Event(type));
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('UpgradeInProgress', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    setVisibility('visible');
  });

  afterEach(() => {
    vi.useRealTimers();
    env.native = false;
    native.resume = null;
    native.listening.clear();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  function show(options: { retry?: () => Promise<unknown>; seconds?: () => number | null; withHeading?: boolean } = {}) {
    const retry = options.retry ?? vi.fn(async () => undefined);
    const view = render(
      <UpgradeInProgress
        retry={retry}
        retryAfterSeconds={options.seconds ?? (() => null)}
        withHeading={options.withHeading}
      />,
    );
    return { retry: vi.mocked(retry), ...view };
  }

  it('shows a status for screen readers and no buttons, with the heading and body only when asked', () => {
    const { unmount } = show({ withHeading: true });

    expect(screen.getByRole('heading', { level: 2, name: 'Application upgrade in progress, please wait' })).toBeInTheDocument();
    expect(screen.getByText('Ember carries on by itself as soon as the upgrade is done. Your habits are safe.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Ember to finish the upgrade');
    expect(screen.queryByRole('button')).toBeNull();
    unmount();

    show();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText(/Your habits are safe/)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for Ember to finish the upgrade');
  });

  it('retries by itself after the Retry-After delay and keeps going, without a tap', async () => {
    const { retry } = show({ seconds: () => 7 });

    await advance(6_999);
    expect(retry).not.toHaveBeenCalled();
    await advance(1);
    expect(retry).toHaveBeenCalledTimes(1);
    await advance(7_000);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('waits 20 seconds when no Retry-After is known', async () => {
    const { retry } = show();

    await advance(19_999);
    expect(retry).not.toHaveBeenCalled();
    await advance(1);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('follows the latest Retry-After for the next run', async () => {
    let seconds: number | null = 30;
    const { retry } = show({ seconds: () => seconds });

    seconds = 5;
    await advance(30_000);
    expect(retry).toHaveBeenCalledTimes(1);
    await advance(5_000);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('runs one retry at a time and schedules the next one only after it settles', async () => {
    let settle: () => void = () => undefined;
    const retry = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    show({ retry, seconds: () => 5 });

    await advance(5_000);
    expect(retry).toHaveBeenCalledTimes(1);
    await advance(60_000);
    await fire(window, 'online');
    expect(retry).toHaveBeenCalledTimes(1);

    await act(async () => {
      settle();
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(4_999);
    expect(retry).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('keeps going after a retry that rejects', async () => {
    const retry = vi.fn(async () => Promise.reject(new Error('still down')));
    show({ retry, seconds: () => 5 });

    await advance(5_000);
    await advance(5_000);

    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('runs at once when the page becomes visible again, and the old timer does not run a second time', async () => {
    const { retry } = show({ seconds: () => 30 });

    setVisibility('visible');
    await fire(document, 'visibilitychange');
    expect(retry).toHaveBeenCalledTimes(1);
    await advance(29_999);
    expect(retry).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it('does not run when the page turns hidden', async () => {
    const { retry } = show({ seconds: () => 30 });

    setVisibility('hidden');
    await fire(document, 'visibilitychange');

    expect(retry).not.toHaveBeenCalled();
  });

  it('runs at once when the browser comes back online', async () => {
    const { retry } = show({ seconds: () => 30 });

    await fire(window, 'online');

    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('runs at once when the app returns to the foreground natively', async () => {
    env.native = true;
    const { retry } = show({ seconds: () => 30 });
    await advance(0);

    await act(async () => {
      native.resume?.();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(retry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['on the web', false],
    ['natively, even without a resume', true],
  ])('runs nothing while the page is hidden, and the return runs it (%s)', async (_, isNative) => {
    env.native = isNative;
    const { retry } = show({ seconds: () => 5 });

    setVisibility('hidden');
    await advance(60_000);
    expect(retry).not.toHaveBeenCalled();

    setVisibility('visible');
    await fire(document, 'visibilitychange');
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('stops everything on unmount', async () => {
    env.native = true;
    const { retry, unmount } = show({ seconds: () => 5 });
    await vi.waitFor(() => expect(native.resume).not.toBeNull(), { interval: 1 });
    const resume = native.resume!;

    unmount();
    await advance(60_000);
    await fire(window, 'online');
    await fire(document, 'visibilitychange');

    expect(retry).not.toHaveBeenCalled();
    expect(native.listening.has(resume)).toBe(false);
  });
});
