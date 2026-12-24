import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutIntro } from '@/components/about-intro';
import { arrivalWindowMs } from '@/hooks/use-arrival';
import SignupPage from '@/pages/signup';
import { CenteredShell } from './centered-shell';

function renderShell(path: string) {
  const router = createMemoryRouter(
    [
      {
        Component: CenteredShell,
        children: ['about', 'download', 'moment', 'legal/privacy'].map((p) => ({
          path: p,
          element: <h1>{p}</h1>,
        })),
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

function renderAuth(path: string) {
  const router = createMemoryRouter(
    [
      {
        element: <CenteredShell variant="auth" />,
        children: [
          { path: 'login', element: <AboutIntro /> },
          { path: 'signup', element: <SignupPage /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('CenteredShell arrival', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('arrives once per navigation and settles after the window, also on a quick return', async () => {
    const router = renderShell('/about');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('data-arrive', 'card');

    act(() => {
      vi.advanceTimersByTime(arrivalWindowMs);
    });
    expect(main).not.toHaveAttribute('data-arrive');

    await act(() => router.navigate('/download'));
    expect(main).toHaveAttribute('data-arrive', 'card');
    await act(() => router.navigate('/about'));
    expect(main).toHaveAttribute('data-arrive', 'card');
    act(() => {
      vi.advanceTimersByTime(arrivalWindowMs);
    });
    expect(main).not.toHaveAttribute('data-arrive');
  });

  it('keeps legal pages still, without arrival or glow', () => {
    renderShell('/legal/privacy');
    expect(screen.getByRole('main')).not.toHaveAttribute('data-arrive');
    expect(screen.getByRole('main').closest('[data-motion="off"]')).not.toBeNull();
    expect(document.querySelector('.ember-glow')).toBeNull();
  });

  it('keeps the moment flow without arrival or glow and its header flame still', () => {
    renderShell('/moment');
    expect(screen.getByRole('main')).not.toHaveAttribute('data-arrive');
    expect(document.querySelector('header')).toHaveAttribute('data-motion', 'off');
    expect(document.querySelector('.ember-glow')).toBeNull();
  });

  it('puts the moment flow by a campfire that calm mode hides', () => {
    renderShell('/moment');
    expect(document.querySelector('.day-scene [data-calm-hide] [data-fire-state]')).not.toBeNull();
  });
});

describe('CenteredShell footer', () => {
  it('leaves the footer out under the moment campfire', () => {
    renderShell('/moment');
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'More' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Imprint' })).toBeNull();
  });

  it('keeps the footer on other centred pages', () => {
    renderShell('/legal/privacy');
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    const more = within(screen.getByRole('navigation', { name: 'More' }));
    expect(more.getByRole('link', { name: 'Imprint' })).toHaveAttribute('href', '/legal/imprint');
  });

  it.each(['/login', '/signup'])('offers About Ember once on %s, in the footer', (path) => {
    renderAuth(path);
    const about = screen.getAllByRole('link', { name: 'About Ember' });
    expect(about).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: 'More' })).toContainElement(about[0]);
  });
});
