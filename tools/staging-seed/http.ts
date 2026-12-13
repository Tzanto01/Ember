import { randomBytes } from 'node:crypto';

/** A request that ended with an unexpected status. The message names method, path and status only, never a body. */
export class HttpError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
  ) {
    super(`${method} ${path} answered ${status}`);
  }
}

export interface Reply<T = unknown> {
  status: number;
  body: T;
}

export interface Credentials {
  email: string;
  password: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The longest `Retry-After` the seed waits out; a longer one (the hourly mail limit) fails the step instead. */
const MAX_RETRY_AFTER_SECONDS = 90;

/** How long one request may take, body included, before it fails. */
const REQUEST_TIMEOUT_MS = 30_000;

/**
 * One JSON request to `origin`. A 429 with a short `Retry-After` is waited out and retried up to three times; every other
 * status comes back to the caller.
 */
export async function send<T = unknown>(
  origin: string,
  method: string,
  path: string,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<Reply<T>> {
  for (let attempt = 0; ; attempt++) {
    const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Language': 'en', ...options.headers };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    let response: globalThis.Response;
    let text: string;
    try {
      response = await fetch(`${origin}${path}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      text = await response.text();
    } catch (error) {
      if ((error as Error).name === 'TimeoutError') throw new Error(`${method} ${path} got no answer within ${REQUEST_TIMEOUT_MS / 1000} s`);
      throw error;
    }
    if (response.status === 429 && attempt < 3) {
      const wait = Number(response.headers.get('Retry-After') ?? '');
      if (Number.isFinite(wait) && wait >= 0 && wait <= MAX_RETRY_AFTER_SECONDS) {
        await sleep(wait * 1000);
        continue;
      }
    }
    let body: unknown = null;
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body: body as T };
  }
}

interface TokenResponse {
  accessToken?: string;
}

/**
 * A bearer-token session of one account. Bearer requests need no antiforgery token. An access token lasts 15 minutes, so a
 * 401 signs in again once (shared by requests running at the same time) and retries.
 */
export class Session {
  private token: string;
  private renewing: Promise<void> | null = null;

  constructor(
    private readonly origin: string,
    private readonly credentials: Credentials,
    token: string,
  ) {
    this.token = token;
  }

  /** Signs in with the password; null when the server refuses these credentials (401), so the caller can create the account anew. */
  static async login(origin: string, credentials: Credentials): Promise<Session | null> {
    const response = await send<TokenResponse>(origin, 'POST', '/api/auth/login', { body: credentials });
    if (response.status === 401) return null;
    if (response.status !== 200 || !response.body?.accessToken) throw new HttpError('POST', '/api/auth/login', response.status);
    return new Session(origin, credentials, response.body.accessToken);
  }

  /** Sends the request and returns the response when its status is one of `ok`; throws {@link HttpError} otherwise. */
  async call<T = unknown>(method: string, path: string, body?: unknown, ok: number[] = [200, 201, 204]): Promise<Reply<T>> {
    const used = this.token;
    let response = await send<T>(this.origin, method, path, { body, headers: { Authorization: `Bearer ${used}` } });
    if (response.status === 401) {
      await this.renew(used);
      response = await send<T>(this.origin, method, path, { body, headers: { Authorization: `Bearer ${this.token}` } });
    }
    if (!ok.includes(response.status)) throw new HttpError(method, path, response.status);
    return response;
  }

  private async renew(expired: string): Promise<void> {
    if (this.token !== expired) return;
    this.renewing ??= (async () => {
      const fresh = await Session.login(this.origin, this.credentials);
      if (!fresh) throw new HttpError('POST', '/api/auth/login', 401);
      this.token = fresh.token;
    })().finally(() => {
      this.renewing = null;
    });
    await this.renewing;
  }
}

interface MailpitSummary {
  ID: string;
  To?: { Address?: string }[];
}

/**
 * Waits for the sign-up mail to `email` in Mailpit (`GET /api/v1/messages`, then `GET /api/v1/message/{ID}`) and returns its
 * 6-digit code: from the `/confirm-email?user=…&code=…` link, else the line that holds only the code.
 */
export async function waitForSignupCode(mailpit: string, email: string, timeoutMs = 30_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const wanted = email.toLowerCase();
  const seen = new Set<string>();
  while (Date.now() < deadline) {
    const list = await send<{ messages?: MailpitSummary[] }>(mailpit, 'GET', '/api/v1/messages?limit=200');
    if (list.status !== 200) throw new HttpError('GET', '/api/v1/messages', list.status);
    for (const summary of list.body?.messages ?? []) {
      if (seen.has(summary.ID) || !summary.To?.some((to) => to.Address?.toLowerCase() === wanted)) continue;
      seen.add(summary.ID);
      const message = await send<{ Text?: string }>(mailpit, 'GET', `/api/v1/message/${encodeURIComponent(summary.ID)}`);
      if (message.status !== 200) throw new HttpError('GET', '/api/v1/message/{ID}', message.status);
      const code = signupCodeIn(message.body?.Text ?? '');
      if (code) return code;
    }
    await sleep(500);
  }
  throw new Error('No sign-up mail arrived in Mailpit within 30 seconds.');
}

export function signupCodeIn(text: string): string | null {
  return /\/confirm-email\?user=[^&\s]+&code=(\d{6})\b/.exec(text)?.[1] ?? /^\s*(\d{6})\s*$/m.exec(text)?.[1] ?? null;
}

/**
 * Signs up the way the web and Android apps do: `POST /api/auth/register` with this device's `X-Ember-Signup-Key`, then the
 * emailed code to `POST /api/auth/confirm-email-code` with the same key, which confirms the address and signs in (bearer tokens).
 */
export async function signUp(origin: string, mailpit: string, credentials: Credentials): Promise<Session> {
  const signupKey = randomBytes(24).toString('base64url');
  const registered = await send(origin, 'POST', '/api/auth/register', {
    body: { email: credentials.email, password: credentials.password, language: 'en' },
    headers: { 'X-Ember-Signup-Key': signupKey },
  });
  if (registered.status !== 200) throw new HttpError('POST', '/api/auth/register', registered.status);

  const code = await waitForSignupCode(mailpit, credentials.email);
  const confirmed = await send<TokenResponse>(origin, 'POST', '/api/auth/confirm-email-code', {
    body: { code, email: credentials.email, signupKey },
  });
  if (confirmed.status !== 200) throw new HttpError('POST', '/api/auth/confirm-email-code', confirmed.status);
  if (confirmed.body?.accessToken) return new Session(origin, credentials, confirmed.body.accessToken);
  const session = await Session.login(origin, credentials);
  if (!session) throw new HttpError('POST', '/api/auth/login', 401);
  return session;
}
