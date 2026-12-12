import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { type DeviceDiagnostics, webDiagnostics } from '@/lib/native/diagnostics';
import { mockFetch } from '@/test/test-support';
import { renderPage } from '@/test/test-utils';
import { DiagnosticsSheet } from './diagnostics-sheet';

vi.mock('@/lib/env', async (original) => ({ env: { ...(await original<typeof import('@/lib/env')>()).env } }));

const collect = vi.hoisted(() => vi.fn<() => Promise<DeviceDiagnostics>>());
vi.mock('@/lib/native/diagnostics', async (original) => ({
  ...(await original<typeof import('@/lib/native/diagnostics')>()),
  collectDiagnostics: () => collect(),
}));

const device: DeviceDiagnostics = {
  platform: 'android',
  installation: 'Zk3vQ8xLm2Ty7pWa9cHn4g',
  version: '0.10.0-beta.4',
  os: 'Android 14 (API 34)',
  device: 'Google Pixel 7',
  launches: [{ at: '2026-11-20T18:40:00Z', event: 'launch cold=true source=user' }],
  exits: [
    {
      at: '2026-11-20T18:39:00Z',
      reason: 'CRASH',
      signal: null,
      exception: ['java.lang.IllegalStateException'],
      frames: ['app.ember.habits.MainActivity.onCreate(MainActivity.kt:42)'],
    },
  ],
};

const preview = `{
  "ref": "EMB-…",
  "platform": "android",
  "version": "0.10.0-beta.4",
  "os": "Android 14 (API 34)",
  "device": "Google Pixel 7",
  "createdAt": "…",
  "userRef": null,
  "launches": [
    {
      "at": "2026-11-20T18:40:00Z",
      "event": "launch cold=true source=user"
    }
  ],
  "exits": [
    {
      "at": "2026-11-20T18:39:00Z",
      "reason": "CRASH",
      "signal": null,
      "exception": [
        "java.lang.IllegalStateException"
      ],
      "frames": [
        "app.ember.habits.MainActivity.onCreate(MainActivity.kt:42)"
      ]
    }
  ]
}`;

function open() {
  const fetch = mockFetch();
  renderPage('/', () => <DiagnosticsSheet open onClose={() => undefined} />, '/');
  return fetch;
}

describe('DiagnosticsSheet in the Android app', () => {
  beforeEach(() => {
    env.native = true;
    collect.mockResolvedValue(device);
  });
  afterEach(() => {
    env.native = false;
    collect.mockReset();
    vi.unstubAllGlobals();
  });

  it('previews exactly the body it sends, then shows the code to copy and where to post it', async () => {
    const user = userEvent.setup();
    const fetch = open();

    const dialog = await screen.findByRole('dialog', { name: 'Send a tech report' });
    const report = await within(dialog).findByRole('region', { name: 'The report' });
    expect(report.textContent).toBe(preview);
    expect(report).toHaveAttribute('tabindex', '0');
    expect(dialog).toHaveTextContent('Ember adds the code and the time when you send it.');
    expect(dialog).toHaveTextContent("Ember keeps the report for 30 days after it reaches the team. To have it deleted sooner, send its code in Ember's Discord and ask.");
    expect(dialog).toHaveTextContent('The app also sends a random install number with it, only so Ember can limit uploads. Ember never stores it.');
    const send = within(dialog).getByRole('button', { name: 'Send' });
    expect(send).toHaveAccessibleDescription('Tapping Send shares exactly this report with the Ember team.');

    await user.click(send);
    const call = await fetch.next('POST', '/api/diagnostics');
    expect(call.body).toEqual({ ...device, platform: 'android' });
    call.respond(201, { ref: 'EMB-7K3M9QX2' });

    expect(await within(dialog).findByText('EMB-7K3M9QX2')).toBeInTheDocument();
    expect(dialog).toHaveTextContent("It's on its way and reaches the Ember team shortly.");
    expect(within(dialog).queryByRole('region', { name: 'The report' })).toBeNull();
    expect(dialog).toHaveTextContent("Post this code in Ember's Discord, with a few words on what happened.");
    await user.click(within(dialog).getByRole('button', { name: 'Copy code' }));
    expect(await navigator.clipboard.readText()).toBe('EMB-7K3M9QX2');
    expect(within(dialog).getByRole('status')).toHaveTextContent('Copied.');
  });

  it('keeps the report when Ember is rate limited and says to try again later', async () => {
    const user = userEvent.setup();
    const fetch = open();

    await user.click(await screen.findByRole('button', { name: 'Send' }));
    (await fetch.next('POST', '/api/diagnostics')).respond(429, { type: 'rate_limited' }, { 'Retry-After': '3600' });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Ember has had a lot of reports in a short time. Please try again later, maybe tomorrow.',
    );
    expect(screen.getByRole('region', { name: 'The report' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('asks to set the clock to automatic when Ember cannot place the times', async () => {
    const user = userEvent.setup();
    const fetch = open();

    await user.click(await screen.findByRole('button', { name: 'Send' }));
    (await fetch.next('POST', '/api/diagnostics')).respond(400, {
      type: 'validation',
      errors: { clock: ['Every at within 7 days before and 1 hour after the server\'s time.'] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Your phone's clock looks off, so Ember can't place these times. Set the date and time to automatic, then open the report again.",
    );
  });

  it('still offers to send a report with no app starts and no exits', async () => {
    collect.mockResolvedValue({ ...device, launches: [], exits: [] });
    open();

    expect(await screen.findByText('Ember noticed no app starts or crashes lately. You can still send it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });

  it('says so when the device cannot put the report together, and tries again', async () => {
    const user = userEvent.setup();
    collect.mockRejectedValueOnce(new Error('plugin missing'));
    open();

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('region', { name: 'The report' })).toBeInTheDocument();
    expect(collect).toHaveBeenCalledTimes(2);
  });
});

describe('DiagnosticsSheet in the web app', () => {
  const firefox = 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

  beforeEach(() => collect.mockImplementation(() => Promise.resolve(webDiagnostics(firefox))));
  afterEach(() => {
    collect.mockReset();
    vi.unstubAllGlobals();
  });

  it('says what a web report holds, previews it and sends it as a web report', async () => {
    const user = userEvent.setup();
    const fetch = open();

    const dialog = await screen.findByRole('dialog', { name: 'Send a tech report' });
    expect(dialog).toHaveAccessibleDescription(
      'This is everything the report holds: the Ember version, your browser with its main version number, and your operating system. Never your habits, check-ins, notes or account.',
    );
    const report = await within(dialog).findByRole('region', { name: 'The report' });
    expect(JSON.parse(report.textContent ?? '')).toEqual({
      ref: 'EMB-…',
      platform: 'web',
      version: __EMBER_VERSION__ || null,
      os: 'Linux',
      device: 'Firefox 133',
      createdAt: '…',
      userRef: null,
      launches: [],
      exits: [],
    });
    expect(dialog).toHaveTextContent(
      "This page also sends a random number with it, only so Ember can limit uploads. It's new each time you open Ember, and Ember never stores it.",
    );
    expect(dialog).not.toHaveTextContent('Ember noticed no app starts or crashes lately.');

    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    const call = await fetch.next('POST', '/api/diagnostics');
    expect(call.body).toMatchObject({ platform: 'web', os: 'Linux', device: 'Firefox 133', launches: [], exits: [] });
    call.respond(201, { ref: 'EMB-7K3M9QX2' });

    expect(await within(dialog).findByText('EMB-7K3M9QX2')).toBeInTheDocument();
  });
});
