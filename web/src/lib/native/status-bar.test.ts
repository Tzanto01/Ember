import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DayPhase } from '@/components/scene/day-phase';
import { env } from '@/lib/env';
import { useStatusBarIcons } from './status-bar';

const setStyle = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@capacitor/core', () => ({
  SystemBars: { setStyle },
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT' },
  SystemBarType: { StatusBar: 'StatusBar' },
}));

describe('useStatusBarIcons', () => {
  beforeEach(() => {
    env.native = true;
  });
  afterEach(() => {
    env.native = false;
    document.documentElement.classList.remove('dark');
    setStyle.mockClear();
  });

  const lastStyle = (style: string) =>
    waitFor(() => expect(setStyle).toHaveBeenLastCalledWith({ bar: 'StatusBar', style }));

  it('follows the sky while it is under the status bar, then the colour scheme', async () => {
    const { rerender } = renderHook(({ sky }: { sky: DayPhase | null }) => useStatusBarIcons(sky), {
      initialProps: { sky: 'dusk' as DayPhase | null },
    });
    await lastStyle('DARK');

    rerender({ sky: 'day' });
    await lastStyle('LIGHT');

    rerender({ sky: null });
    await lastStyle('LIGHT');
    act(() => document.documentElement.classList.add('dark'));
    await lastStyle('DARK');
  });

  it('leaves the bar alone in the browser', async () => {
    env.native = false;
    renderHook(() => useStatusBarIcons('dusk'));
    await Promise.resolve();
    expect(setStyle).not.toHaveBeenCalled();
  });
});
