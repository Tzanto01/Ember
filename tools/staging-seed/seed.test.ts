import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CredentialsFile } from './credentials';
import { HABITS } from './power';

/**
 * A stand-in for the Ember API and Mailpit on 127.0.0.1: just enough state to tell what the seed created, with the API's rules
 * that matter here (confirmed email before login, consent before habits, bearer tokens, a single-use Fireside code).
 */
class FakeEmber {
  users = new Map<string, FakeUser>();
  tokens = new Map<string, FakeUser>();
  mails: { id: string; to: string; text: string }[] = [];
  requests: string[] = [];
  firesideCodes = new Map<string, FakeUser>();
  rateLimitNextRegister = true;
  private seq = 0;

  next(prefix: string) {
    return `${prefix}${++this.seq}`;
  }

  count(route: string) {
    return this.requests.filter((r) => r === route).length;
  }

  issue(user: FakeUser) {
    const token = this.next('token-');
    this.tokens.set(token, user);
    return Response.json({ tokenType: 'Bearer', accessToken: token, expiresIn: 900, refreshToken: this.next('refresh-') });
  }
}

interface FakeUser {
  id: string;
  email: string;
  password: string;
  confirmed: boolean;
  consent: boolean;
  signupKey: string | null;
  code: string;
  habits: { id: string; name: string }[];
  dayWrites: number;
  moods: { id: string; label: string }[];
  routines: { id: string; name: string }[];
  dayNotes: string[];
  lowDays: string[];
  helps: unknown[];
  fireside: { enabled: boolean; name: string | null; friends: { id: number; user: FakeUser }[] };
  warmth: number;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const empty = (status = 204) => new Response(null, { status });

function apiHandler(fake: FakeEmber) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    fake.requests.push(`${method} ${path}`);
    const body = method === 'GET' ? null : await request.json().catch(() => null);

    if (method === 'POST' && path === '/api/auth/register') {
      if (fake.rateLimitNextRegister) {
        fake.rateLimitNextRegister = false;
        return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
      }
      if (fake.users.has(body.email)) return empty(200);
      const user: FakeUser = {
        id: crypto.randomUUID(), email: body.email, password: body.password, confirmed: false, consent: false,
        signupKey: request.headers.get('X-Ember-Signup-Key'), code: String(100000 + fake.users.size), habits: [], dayWrites: 0,
        moods: [], routines: [], dayNotes: [], lowDays: [], helps: [], fireside: { enabled: false, name: null, friends: [] }, warmth: 0,
      };
      fake.users.set(user.email, user);
      fake.mails.unshift({
        id: fake.next('mail-'),
        to: user.email,
        text: `Welcome to Ember.\n\nYour code:\n\n${user.code}\n\nopen this link:\nhttps://app.invalid/confirm-email?user=${user.id}&code=${user.code}\n`,
      });
      return empty(200);
    }
    if (method === 'POST' && path === '/api/auth/confirm-email-code') {
      const user = fake.users.get(body.email);
      if (!user || user.code !== body.code || user.signupKey !== body.signupKey) return json({ title: 'invalid_code' }, 400);
      user.confirmed = true;
      return fake.issue(user);
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const user = fake.users.get(body.email);
      if (!user || user.password !== body.password || !user.confirmed) return json({ detail: 'Failed' }, 401);
      return fake.issue(user);
    }

    const user = fake.tokens.get(request.headers.get('Authorization')?.replace('Bearer ', '') ?? '');
    if (!user || !fake.users.has(user.email)) return empty(401);

    const habit = /^\/api\/habits\/([^/]+)\/(days|slips|made-it|notes|pause)/.exec(path);
    if (habit) {
      if (!user.habits.some((h) => h.id === habit[1])) return empty(404);
      user.dayWrites++;
      return json({});
    }
    const route = `${method} ${path.replace(/\/\d{4}-\d{2}-\d{2}$/, '/{date}').replace(/\/fireside\/friends\/\d+\//, '/fireside/friends/{id}/')}`;
    switch (route) {
      case 'GET /api/me':
        return json({ localToday: '2026-12-13', consent: { given: user.consent, currentPolicyVersion: 'policy-1' } });
      case 'PATCH /api/me':
        return json({});
      case 'POST /api/me/consent':
        if (body.policyVersion !== 'policy-1' || body.ageConfirmed !== true) return json({}, 400);
        user.consent = true;
        return empty();
      case 'GET /api/habits':
        return json(user.habits);
      case 'POST /api/habits': {
        if (!user.consent) return json({ title: 'consent_required' }, 403);
        const created = { id: crypto.randomUUID(), name: body.name };
        user.habits.push(created);
        return json(created, 201);
      }
      case 'GET /api/moods':
        return json(user.moods);
      case 'POST /api/moods': {
        const mood = { id: crypto.randomUUID(), label: body.label };
        user.moods.push(mood);
        return json(mood, 201);
      }
      case 'GET /api/routines':
        return json(user.routines);
      case 'POST /api/routines': {
        const routine = { id: crypto.randomUUID(), name: body.name };
        user.routines.push(routine);
        return json(routine, 201);
      }
      case 'PUT /api/me/today-order':
        return json({ order: body.order });
      case 'GET /api/day-notes':
        return json(user.dayNotes);
      case 'PUT /api/day-notes/{date}':
        user.dayNotes.push(path.slice(-10));
        return json({});
      case 'GET /api/low-days':
        return json(user.lowDays);
      case 'PUT /api/low-days/{date}':
        user.lowDays.push(path.slice(-10));
        return empty();
      case 'GET /api/me/helps':
        return json({ items: user.helps, version: user.helps.length > 0 ? 1 : 0 });
      case 'PUT /api/me/helps':
        user.helps = body.items;
        return json({ version: 1 });
      case 'PUT /api/me/tips/streaks':
      case 'PUT /api/me/tips/routines':
        return empty();
      case 'POST /api/me/phones':
        return json({ id: 'phone:1', kind: 'phone' });
      case 'GET /api/fireside':
      case 'PUT /api/fireside':
        if (method === 'PUT') user.fireside = { ...user.fireside, enabled: body.enabled, name: body.name };
        return json({ consentVersion: '2026-11', enabled: user.fireside.enabled, friends: user.fireside.friends.map((f) => ({ id: f.id })) });
      case 'POST /api/fireside/code': {
        const code = fake.next('CODE');
        fake.firesideCodes.set(code, user);
        return json({ code, expiresAt: '2026-12-14T00:00:00Z' });
      }
      case 'POST /api/fireside/join': {
        const owner = fake.firesideCodes.get(body.code);
        if (!owner || !user.fireside.enabled) return json({}, 400);
        fake.firesideCodes.delete(body.code);
        const mine = { id: user.fireside.friends.length + 1, user: owner };
        user.fireside.friends.push(mine);
        owner.fireside.friends.push({ id: owner.fireside.friends.length + 1, user });
        return json({ id: mine.id });
      }
      case 'POST /api/fireside/friends/{id}/warmth':
        user.fireside.friends[0]!.user.warmth++;
        return empty();
    }
    return empty(404);
  };
}

function mailpitHandler(fake: FakeEmber) {
  return (request: Request): Response => {
    const url = new URL(request.url);
    fake.requests.push(`MAILPIT ${url.pathname}`);
    if (url.pathname === '/api/v1/messages') {
      return json({ messages: fake.mails.map((m) => ({ ID: m.id, To: [{ Name: '', Address: m.to }], Subject: 'Confirm' })) });
    }
    const mail = fake.mails.find((m) => url.pathname === `/api/v1/message/${m.id}`);
    return mail ? json({ ID: mail.id, Text: mail.text }) : empty(404);
  };
}

const fake = new FakeEmber();
let api: ReturnType<typeof Bun.serve>;
let mailpit: ReturnType<typeof Bun.serve>;
let home: string;
let apiOrigin: string;
let mailpitOrigin: string;
const credentialsPath = () => join(home, '.config', 'ember-staging', 'test-accounts.json');
const readCredentials = async () => (await Bun.file(credentialsPath()).json()) as CredentialsFile;

async function seed(...args: string[]) {
  const proc = Bun.spawn(['bun', join(import.meta.dir, 'seed.ts'), ...args], {
    env: { ...process.env, HOME: home },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, code };
}

const seedLocal = () => seed('--base-url', apiOrigin, '--mailpit-url', mailpitOrigin);

/** Every secret the seed handled: passwords and emails from the file, issued tokens and sign-up codes from the fake. */
async function secrets(): Promise<string[]> {
  const accounts = Object.values((await readCredentials()).servers[apiOrigin] ?? {});
  return [
    ...accounts.flatMap((a) => [a!.email, a!.password, a!.email.split('@')[0]!]),
    ...fake.tokens.keys(),
    ...[...fake.users.values()].map((u) => u.code),
  ];
}

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'staging-seed-home-'));
  api = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: apiHandler(fake) });
  mailpit = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: mailpitHandler(fake) });
  apiOrigin = `http://127.0.0.1:${api.port}`;
  mailpitOrigin = `http://127.0.0.1:${mailpit.port}`;
});

afterAll(() => {
  api.stop(true);
  mailpit.stop(true);
  rmSync(home, { recursive: true, force: true });
});

describe('seed.ts against a fake API and Mailpit', () => {
  test('refuses a host that is not loopback or allowlisted before sending anything', async () => {
    const before = fake.requests.length;
    const result = await seed('--base-url', 'http://staging-box.example:5000', '--mailpit-url', mailpitOrigin);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('refusing');
    expect(fake.requests.length).toBe(before);
    expect(await Bun.file(credentialsPath()).exists()).toBe(false);
  });

  test('first run creates, confirms and fills the four accounts and prints no secret', async () => {
    const result = await seedLocal();
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('power: created and confirmed');
    expect(result.stdout).toContain('fireside-a <-> fireside-b: linked, warmth sent');
    expect(result.stdout).not.toContain('FAILED');

    expect(statSync(credentialsPath()).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, '.config', 'ember-staging')).mode & 0o777).toBe(0o700);
    const accounts = (await readCredentials()).servers[apiOrigin]!;
    expect(Object.keys(accounts).sort()).toEqual(['fireside-a', 'fireside-b', 'fresh', 'power']);
    for (const account of Object.values(accounts)) {
      expect(account!.email).toMatch(/^ember-seed-[a-z-]+\+[0-9a-f]{12}@example\.test$/);
      expect(account!.password.length).toBeGreaterThanOrEqual(30);
      expect(fake.users.get(account!.email)?.confirmed).toBe(true);
    }

    const power = fake.users.get(accounts.power!.email)!;
    expect(power.habits.map((h) => h.name).sort()).toEqual(HABITS.map((h) => h.name).sort());
    expect(power.dayWrites).toBeGreaterThan(500);
    expect(power.moods.length).toBe(2);
    expect(power.routines.length).toBe(2);
    expect(power.dayNotes.length).toBeGreaterThan(20);
    expect(power.lowDays.length).toBeGreaterThan(0);
    expect(power.helps.length).toBeGreaterThan(0);

    const fresh = fake.users.get(accounts.fresh!.email)!;
    expect(fresh.consent).toBe(false);
    expect(fresh.habits).toEqual([]);

    const a = fake.users.get(accounts['fireside-a']!.email)!;
    const b = fake.users.get(accounts['fireside-b']!.email)!;
    expect(a.fireside.friends.map((f) => f.user)).toEqual([b]);
    expect(b.fireside.friends.map((f) => f.user)).toEqual([a]);
    expect(a.warmth).toBe(1);

    expect(fake.rateLimitNextRegister).toBe(false);
    for (const secret of await secrets()) expect(result.stdout).not.toContain(secret);
  }, 60_000);

  test('second run signs in to the stored accounts and adds nothing twice', async () => {
    const accountsBefore = (await readCredentials()).servers[apiOrigin];
    const registers = fake.count('POST /api/auth/register');
    const habitCreates = fake.count('POST /api/habits');
    const power = fake.users.get(accountsBefore!.power!.email)!;
    const dayWrites = power.dayWrites;
    const dayNotes = power.dayNotes.length;
    const joins = fake.count('POST /api/fireside/join');

    const result = await seedLocal();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('power: already exists, signed in');
    expect(result.stdout).toContain('fireside-a <-> fireside-b: already linked');
    expect((await readCredentials()).servers[apiOrigin]).toEqual(accountsBefore);
    expect(fake.count('POST /api/auth/register')).toBe(registers);
    expect(fake.count('POST /api/habits')).toBe(habitCreates);
    expect(power.dayWrites).toBe(dayWrites);
    expect(power.dayNotes.length).toBe(dayNotes);
    expect(power.moods.length).toBe(2);
    expect(power.routines.length).toBe(2);
    expect(fake.count('POST /api/fireside/join')).toBe(joins);
    for (const secret of await secrets()) expect(result.stdout).not.toContain(secret);
  }, 60_000);

  test('an account that can no longer sign in is created anew; the others stay', async () => {
    const before = (await readCredentials()).servers[apiOrigin]!;
    fake.users.delete(before.fresh!.email);

    const result = await seedLocal();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('fresh: created and confirmed');
    const after = (await readCredentials()).servers[apiOrigin]!;
    expect(after.fresh!.email).not.toBe(before.fresh!.email);
    expect(after.power).toEqual(before.power);
    expect(after['fireside-a']).toEqual(before['fireside-a']);
  }, 60_000);
});
