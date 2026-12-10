import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissedNotices } from '@/lib/notices';
import { devicePolicyVersion } from '@/lib/local/backend';
import { auth, localMode } from '@/lib/services';
import { type FetchMock, me, mockFetch } from '@/test/test-support';
import { AppShell } from './app-shell';
import { currentPolicyNoticeId, policyNoticeId } from './policy-update-notice';

function renderShell() {
  const router = createMemoryRouter([
    {
      path: '/',
      Component: AppShell,
      children: [{ index: true, element: <h1 tabIndex={-1}>Today</h1> }],
    },
    { path: '/legal/privacy', element: <h1>Datenschutzerklärung</h1> },
  ]);
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, view };
}

const updated = 'We updated the privacy policy.';

describe('PolicyUpdateNotice', () => {
  let fetches: FetchMock;

  beforeEach(() => {
    fetches = mockFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    localMode.mode.set('account');
    dismissedNotices.set([]);
    localStorage.removeItem('ember.dismissedNotices');
  });

  it('shows a policy with a new Stand once to an account that agreed to an earlier one, until "Okay", and asks for nothing', async () => {
    dismissedNotices.set([policyNoticeId('3. Dezember 2026')]);
    auth.setMe(me);
    const { view } = renderShell();

    expect(await screen.findByText(updated)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Okay' }));

    expect(screen.queryByText(updated)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Today' })).toHaveFocus();
    view.unmount();
    renderShell();
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByText(updated)).toBeNull();
    expect(JSON.parse(localStorage.getItem('ember.dismissedNotices') ?? '[]')).toContain(
      currentPolicyNoticeId,
    );
    expect(fetches.all.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  it('links to the privacy policy', async () => {
    auth.setMe(me);
    const { router } = renderShell();

    await userEvent.click(await screen.findByRole('link', { name: 'Read the privacy policy' }));

    expect(router.state.location.pathname).toBe('/legal/privacy');
  });

  it.each([
    ['a signed-out visitor', null],
    [
      'an account that never agreed',
      { ...me, consent: { ...me.consent, given: false, policyVersion: null } },
    ],
    [
      'an account about to agree to a new consent version',
      { ...me, consent: { ...me.consent, currentPolicyVersion: '2' } },
    ],
  ])('stays away for %s', async (_, user) => {
    if (user) auth.setMe(user);
    renderShell();

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByText(updated)).toBeNull();
  });

  it('stays away in no-account mode, whose device profile counts as agreed', async () => {
    localMode.mode.set('local');
    auth.setMe({
      ...me,
      consent: {
        ...me.consent,
        policyVersion: devicePolicyVersion,
        currentPolicyVersion: devicePolicyVersion,
      },
    });
    renderShell();

    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.queryByText(updated)).toBeNull();
  });
});
