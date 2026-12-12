import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Capacitor } from '@capacitor/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFetch } from '@/test/test-support';
import { env } from '../env';
import {
  type DeviceDiagnostics,
  DiagnosticsError,
  diagnosticsAvailable,
  diagnosticsBody,
  sendDiagnostics,
  techReportAvailable,
  webBrowser,
  webDiagnostics,
  webSystem,
} from './diagnostics';

vi.mock('../env', () => ({ env: { native: false, apiBase: '' } }));

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../../../tests/fixtures/diagnostics');
const fixture = (name: string) => readFileSync(join(fixtures, name), 'utf8');
const requestOf = (name: string) => JSON.parse(fixture(name)) as DeviceDiagnostics;
const device = requestOf('request.json');

const agents = {
  chromeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edgeWindows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86',
  firefoxLinux: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  safariMac:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  safariIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chromeIphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  samsungAndroid:
    'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  operaChromeOs:
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0',
  unknown: 'curl/8.5.0',
};

describe('diagnosticsBody', () => {
  it.each([
    ['request.json', 'body.json'],
    ['request-escapes.json', 'body-escapes.json'],
    ['request-web.json', 'body-web.json'],
  ])('builds from %s the bytes of %s', (requestFile, bodyFile) => {
    const body = diagnosticsBody(requestOf(requestFile), {
      ref: 'EMB-7K3M9QX2',
      createdAt: '2026-11-20T18:45:12.345Z',
    });

    expect(JSON.stringify(body)).toBe(fixture(bodyFile));
  });
});

describe('diagnosticsAvailable', () => {
  afterEach(() => {
    env.native = false;
    vi.restoreAllMocks();
  });

  it('is true in the Android app only', () => {
    const platform = vi.spyOn(Capacitor, 'getPlatform');
    env.native = true;
    platform.mockReturnValue('android');
    expect(diagnosticsAvailable()).toBe(true);
    platform.mockReturnValue('ios');
    expect(diagnosticsAvailable()).toBe(false);
    env.native = false;
    platform.mockReturnValue('android');
    expect(diagnosticsAvailable()).toBe(false);
  });

  it('offers the tech report in the web app and the Android app, not in another native shell', () => {
    const platform = vi.spyOn(Capacitor, 'getPlatform');
    expect(techReportAvailable()).toBe(true);
    env.native = true;
    platform.mockReturnValue('android');
    expect(techReportAvailable()).toBe(true);
    platform.mockReturnValue('ios');
    expect(techReportAvailable()).toBe(false);
  });
});

describe('webDiagnostics', () => {
  it.each([
    ['chromeWindows', 'Chrome 131', 'Windows'],
    ['edgeWindows', 'Edge 131', 'Windows'],
    ['firefoxLinux', 'Firefox 133', 'Linux'],
    ['safariMac', 'Safari 18', 'macOS'],
    ['safariIphone', 'Safari 18', 'iOS'],
    ['chromeIphone', 'Chrome 131', 'iOS'],
    ['samsungAndroid', 'Samsung Internet 27', 'Android'],
    ['operaChromeOs', 'Opera 115', 'ChromeOS'],
    ['unknown', 'Other', 'Other'],
  ] as const)('reads %s as %s on %s', (agent, browser, system) => {
    expect(webBrowser(agents[agent])).toBe(browser);
    expect(webSystem(agents[agent])).toBe(system);
  });

  it('holds the version, the coarse names and a page id the server takes, with no launches or exits', () => {
    const report = webDiagnostics(agents.samsungAndroid);

    expect(report).toEqual({
      platform: 'web',
      installation: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      version: __EMBER_VERSION__ || null,
      os: 'Android',
      device: 'Samsung Internet 27',
      launches: [],
      exits: [],
    });
    expect(webDiagnostics(agents.firefoxLinux).installation).toBe(report.installation);
    expect(JSON.stringify(diagnosticsBody(report, { ref: 'EMB-…', createdAt: '…' }))).not.toContain(report.installation);
  });

  it('sends a web report as platform web, anonymously', async () => {
    const fetch = mockFetch();
    const report = webDiagnostics(agents.firefoxLinux);

    const sent = sendDiagnostics(report);
    const call = await fetch.next('POST', '/api/diagnostics');
    expect(call.body).toEqual(report);
    expect(call.credentials).toBe('omit');
    call.respond(201, { ref: 'EMB-7K3M9QX2' });

    await expect(sent).resolves.toBe('EMB-7K3M9QX2');
  });
});

describe('sendDiagnostics', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the request with the installation, anonymously, and resolves the code', async () => {
    document.cookie = 'XSRF-TOKEN=synthetic-xsrf';
    const fetch = mockFetch();

    const sent = sendDiagnostics(device);
    const call = await fetch.next('POST', '/api/diagnostics');
    expect(call.body).toEqual(device);
    expect(call.credentials).toBe('omit');
    expect(call.headers.get('Authorization')).toBeNull();
    expect(call.headers.get('X-XSRF-TOKEN')).toBeNull();
    call.respond(201, { ref: 'EMB-7K3M9QX2' });

    await expect(sent).resolves.toBe('EMB-7K3M9QX2');
    document.cookie = 'XSRF-TOKEN=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  });

  it.each([
    [429, 'rateLimited'],
    [413, 'refused'],
    [400, 'refused'],
    [503, 'busy'],
    [500, 'failed'],
  ])('turns a %i into a %s failure', async (status, kind) => {
    const fetch = mockFetch();

    const sent = sendDiagnostics(device);
    (await fetch.next('POST', '/api/diagnostics')).respond(status, { type: 'problem' });

    await expect(sent).rejects.toEqual(new DiagnosticsError(kind as DiagnosticsError['kind']));
  });

  it.each([
    [{ clock: ['Every at within 7 days before and 1 hour after the server\'s time.'] }, 'clock'],
    [{ 'exits[0].frames': ['At most 40 Java or native stack frames.'] }, 'refused'],
  ])('turns a 400 with errors %j into a %s failure', async (errors, kind) => {
    const fetch = mockFetch();

    const sent = sendDiagnostics(device);
    (await fetch.next('POST', '/api/diagnostics')).respond(400, { type: 'validation', errors });

    await expect(sent).rejects.toEqual(new DiagnosticsError(kind as DiagnosticsError['kind']));
  });

  it('turns a network failure into an unreachable failure, or an offline one while the device is offline', async () => {
    const fetch = mockFetch();

    const sent = sendDiagnostics(device);
    (await fetch.next('POST', '/api/diagnostics')).fail();
    await expect(sent).rejects.toMatchObject({ kind: 'unreachable' });

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const offline = sendDiagnostics(device);
    (await fetch.next('POST', '/api/diagnostics')).fail();
    await expect(offline).rejects.toMatchObject({ kind: 'offline' });
  });

  it("turns the maintenance fallback's 503 into an updating or unreachable failure by its reason, not a busy one", async () => {
    const fetch = mockFetch();

    const updating = sendDiagnostics(device);
    (await fetch.next('POST', '/api/diagnostics')).respond(503, { type: 'maintenance', status: 503, reason: 'updating', minutes: 3 });
    await expect(updating).rejects.toMatchObject({ kind: 'updating' });

    const down = sendDiagnostics(device);
    (await fetch.next('POST', '/api/diagnostics')).respond(503, { type: 'maintenance', status: 503, reason: 'unreachable' });
    await expect(down).rejects.toMatchObject({ kind: 'unreachable' });
  });
});
