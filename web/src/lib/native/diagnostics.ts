import { Capacitor, registerPlugin } from '@capacitor/core';
import { env } from '../env';
import { requestTimeoutMs } from '../http';
import { toApiError, unreachableKind } from '../problem';

/** One app start or lifecycle event, newest first; `event` uses Ember's fixed launch vocabulary. */
export interface DiagnosticsLaunch {
  at: string;
  event: string;
}

/** One recent exit of the app as Android recorded it: the reason and, for crashes and ANRs, frame names only. */
export interface DiagnosticsExit {
  at: string;
  reason: string;
  signal: string | null;
  exception: string[];
  frames: string[];
}

/** Where a report comes from: the Android app, or the web app with versions only. */
export type DiagnosticsPlatform = 'android' | 'web';

/**
 * A report as collected on this device: its platform, a random id used for rate limiting only (per install on
 * Android, per page load on the web, never stored by the server) and the report. The web has no launches or exits.
 */
export interface DeviceDiagnostics {
  platform: DiagnosticsPlatform;
  installation: string;
  version: string | null;
  os: string;
  device: string | null;
  launches: DiagnosticsLaunch[];
  exits: DiagnosticsExit[];
}

/** The report as Ember stores and forwards it, in its fixed property order. Never linked to an account. */
export interface DiagnosticsBody {
  ref: string;
  platform: DiagnosticsPlatform;
  version: string | null;
  os: string;
  device: string | null;
  createdAt: string;
  userRef: null;
  launches: DiagnosticsLaunch[];
  exits: DiagnosticsExit[];
}

/**
 * Why sending a report failed: 429, a 400 `clock` (a time outside the server's window, so the phone's clock is off),
 * any other 400 or 413, a 503 from the server, the device being offline, the maintenance fallback's answer during an
 * update, no answer or the fallback's answer while the server is down, anything else.
 */
export type DiagnosticsFailure =
  'rateLimited' | 'clock' | 'refused' | 'busy' | 'offline' | 'updating' | 'unreachable' | 'failed';

/** A failed {@link sendDiagnostics}, with its {@link DiagnosticsFailure} kind. */
export class DiagnosticsError extends Error {
  constructor(readonly kind: DiagnosticsFailure) {
    super(`Diagnostics not sent: ${kind}`);
    this.name = 'DiagnosticsError';
  }
}

/**
 * What the page showed after a return from the background: whether it drew a frame, whether `<main>` had content
 * (`none` without a `<main>`), and whether the page was visible. Fixed values only, never a route or text.
 */
export interface ResumeMark {
  frame: boolean;
  main: 'filled' | 'empty' | 'none';
  visible: boolean;
}

/** The custom native plugin (`EmberDiagnostics`, Android only). */
export interface EmberDiagnosticsPlugin {
  collect(): Promise<Omit<DeviceDiagnostics, 'platform'>>;
  markResume(mark: ResumeMark): Promise<void>;
}

const EmberDiagnostics = registerPlugin<EmberDiagnosticsPlugin>('EmberDiagnostics');

/** How many days of app starts and exits a report covers. */
export const diagnosticsWindowDays = 7;

/** How many days Ember keeps a sent report before it is deleted. */
export const diagnosticsKeepDays = 30;

const refPattern = /^EMB-[0-9A-HJKMNP-TV-Z]{8}$/;

/** True only in the Android app, where the `EmberDiagnostics` plugin can read the report. */
export const diagnosticsAvailable = (): boolean =>
  env.native && Capacitor.getPlatform() === 'android';

/** True where "Send a tech report" is offered: in the web app and in the Android app. */
export const techReportAvailable = (): boolean => !env.native || diagnosticsAvailable();

/** Reads this device's report: from the native plugin in the Android app, else {@link webDiagnostics}. Hold it in memory only. */
export async function collectDiagnostics(): Promise<DeviceDiagnostics> {
  if (!env.native) return webDiagnostics();
  return { platform: 'android', ...(await EmberDiagnostics.collect()) };
}

let pageInstallation: string | undefined;

/** A random id for this page load (16 bytes, base64url), only for the server's rate limit. Never stored. */
function pageInstallationId(): string {
  if (!pageInstallation) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    pageInstallation = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }
  return pageInstallation;
}

const webBrowsers: [name: string, pattern: RegExp][] = [
  ['Edge', /\bEdg(?:e|A|iOS)?\/(\d+)/],
  ['Opera', /\b(?:OPR|OPiOS)\/(\d+)/],
  ['Samsung Internet', /\bSamsungBrowser\/(\d+)/],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(\d+)/],
  ['Chrome', /\b(?:Chrome|CriOS)\/(\d+)/],
  ['Safari', /\bVersion\/(\d+)(?:\.\d+)*(?: Mobile\/\S+)? Safari\//],
];

const webSystems: [name: string, pattern: RegExp][] = [
  ['iOS', /\b(?:iPhone|iPad|iPod)\b/],
  ['Android', /\bAndroid\b/],
  ['ChromeOS', /\bCrOS\b/],
  ['Windows', /\bWindows\b/],
  ['macOS', /\bMac OS X\b|\bMacintosh\b/],
  ['Linux', /\bLinux\b/],
];

/** The browser name and its major version (up to 4 digits), or `Other`, from a user agent. */
export function webBrowser(userAgent: string): string {
  for (const [name, pattern] of webBrowsers) {
    const major = pattern.exec(userAgent)?.[1];
    if (major) return /^\d{1,4}$/.test(major) ? `${name} ${major}` : name;
  }
  return 'Other';
}

/** The operating system's name without a version, or `Other`, from a user agent. */
export function webSystem(userAgent: string): string {
  return webSystems.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? 'Other';
}

/**
 * The web app's report: the Ember version, the browser with its major version and the operating system, from
 * `userAgent`. No launches or exits: a browser keeps no such record for Ember.
 */
export function webDiagnostics(userAgent: string = navigator.userAgent): DeviceDiagnostics {
  return {
    platform: 'web',
    installation: pageInstallationId(),
    version: __EMBER_VERSION__ || null,
    os: webSystem(userAgent),
    device: webBrowser(userAgent),
    launches: [],
    exits: [],
  };
}

/** Adds `mark` to this device's launch log; an app shell without the method rejects. */
export function markResume(mark: ResumeMark): Promise<void> {
  return EmberDiagnostics.markResume(mark);
}

/**
 * The report body for `device`, exactly as the server will store and forward it once it adds `ref` and `createdAt`.
 * The installation id is left out; `userRef` is always null.
 */
export function diagnosticsBody(
  device: DeviceDiagnostics,
  { ref, createdAt }: { ref: string; createdAt: string },
): DiagnosticsBody {
  return {
    ref,
    platform: device.platform,
    version: device.version,
    os: device.os,
    device: device.device,
    createdAt,
    userRef: null,
    launches: device.launches.map(({ at, event }) => ({ at, event })),
    exits: device.exits.map(({ at, reason, signal, exception, frames }) => ({
      at,
      reason,
      signal,
      exception,
      frames,
    })),
  };
}

function failureOf(status: number, body: unknown): DiagnosticsFailure {
  if (status === 429) return 'rateLimited';
  if (status === 400 && toApiError(status, body).problem?.errors?.['clock']) return 'clock';
  if (status === 400 || status === 413) return 'refused';
  if (status === 503) {
    const error = toApiError(status, body);
    if (!error.maintenance) return 'busy';
    return unreachableKind(error) === 'updating' ? 'updating' : 'unreachable';
  }
  return 'failed';
}

/**
 * Sends `device` to `POST /api/diagnostics` anonymously (no cookies, no bearer token, no XSRF token) and resolves the
 * report's code (`EMB-…`). Rejects with a {@link DiagnosticsError}.
 */
export async function sendDiagnostics(device: DeviceDiagnostics): Promise<string> {
  const { installation, platform, version, os, launches, exits } = device;
  let response: Response;
  try {
    response = await fetch(`${env.apiBase}/api/diagnostics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        installation,
        platform,
        version,
        os,
        device: device.device,
        launches,
        exits,
      }),
      credentials: 'omit',
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
  } catch {
    throw new DiagnosticsError(navigator.onLine ? 'unreachable' : 'offline');
  }
  const answer: unknown = await response.json().catch(() => null);
  if (response.status !== 201) throw new DiagnosticsError(failureOf(response.status, answer));
  const { ref } = (answer ?? {}) as { ref?: unknown };
  if (typeof ref !== 'string' || !refPattern.test(ref)) throw new DiagnosticsError('failed');
  return ref;
}
