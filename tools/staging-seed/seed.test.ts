import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CredentialsFile } from './credentials';
import { HABITS } from './power';

interface FakeLink {
  id: number;
  user: FakeUser | null;
  name: string;
  warmthSentToday: boolean;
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
  fireside: { enabled: boolean; name: string | null; friends: FakeLink[]; warmth: { name: string }[] };
}

/**
 * A stand-in for the Ember API and Mailpit on 127.0.0.1: just enough state to tell what the seed created, with the API's rules
 * that matter here (confirmed email before login, consent before habits, bearer tokens, a single-use Fireside code, one warmth
 * per friend and day).
 */
class FakeEmber {
  users = new Map<string, FakeUser>();
  tokens = new Map<string, FakeUser>();
  mails: { id: string; to: string; text: string }[] = [];
  requests: string[] = [];
  firesideCodes = new Map<string, FakeUser>();
  rateLimitNextRegister = true;
  failMadeIt = false;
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

const json = (body: unknown, status = 200) => Response.json(body, { status });
const empty = (status = 204) => new Response(null, { status });
const linkDto = (link: FakeLink) => ({ id: link.id, name: link.user?.fireside.name ?? link.name, canSendWarmth: !link.warmthSentToday });

function apiHandler(fake: FakeEmber) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    fake.requests.push(`${method} ${path}`);
    const body = method === 'GET' || method === 'DELETE' ? null : await request.json().catch(() => null);

    if (method === 'POST' && path === '/api/auth/register') {
      if (fake.rateLimitNextRegister) {
        fake.rateLimitNextRegister = false;
        return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
      }
      if (fake.users.has(body.email)) return empty(200);
      const user: FakeUser = {
        id: crypto.randomUUID(), email: body.email, password: body.password, confirmed: false, consent: false,
        signupKey: request.headers.get('X-Ember-Signup-Key'), code: String(100000 + fake.users.size), habits: [], dayWrites: 0,
        moods: [], routines: [], dayNotes: [], lowDays: [], helps: [],
        fireside: { enabled: false, name: null, friends: [], warmth: [] },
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

    const habit = /^\/api\/habits\/([^/]+)(\/(days|slips|made-it|notes|pause))?/.exec(path);
    if (habit && path !== '/api/habits') {
      const index = user.habits.findIndex((h) => h.id === habit[1]);
      if (index < 0) return empty(404);
      if (method === 'DELETE' && !habit[2]) {
        user.habits.splice(index, 1);
        return empty();
      }
      if (habit[3] === 'made-it' && fake.failMadeIt) return json({ title: 'synthetic failure' }, 500);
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
        return json({
          consentVersion: '2026-11',
          enabled: user.fireside.enabled,
          friends: user.fireside.friends.map(linkDto),
          warmth: user.fireside.warmth,
        });
      case 'POST /api/fireside/code': {
        const code = fake.next('CODE');
        fake.firesideCodes.set(code, user);
        return json({ code, expiresAt: '2026-12-14T00:00:00Z' });
      }
      case 'POST /api/fireside/join': {
        const owner = fake.firesideCodes.get(body.code);
        if (!owner || !user.fireside.enabled) return json({}, 400);
        fake.firesideCodes.delete(body.code);
        const mine: FakeLink = { id: user.fireside.friends.length + 1, user: owner, name: '', warmthSentToday: false };
        user.fireside.friends.push(mine);
        owner.fireside.friends.push({ id: owner.fireside.friends.length + 1, user, name: '', warmthSentToday: false });
        return json(linkDto(mine));
      }
      case 'POST /api/fireside/friends/{id}/warmth': {
        const link = user.fireside.friends.find((f) => path === `/api/fireside/friends/${f.id}/warmth`);
        if (!link?.user) return empty(404);
        if (link.warmthSentToday) return json({ title: 'You already sent them warmth today.' }, 409);
        link.warmthSentToday = true;
        link.user.fireside.warmth.push({ name: user.fireside.name ?? '' });
        return empty();
      }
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
let other: ReturnType<typeof Bun.serve>;
let home: string;
let apiOrigin: string;
let mailpitOrigin: string;
let otherOrigin: string;
let otherRequests = 0;
const credentialsPath = (dir = home) => join(dir, '.config', 'ember-staging', 'test-accounts.json');
const readCredentials = async () => (await Bun.file(credentialsPath()).json()) as CredentialsFile;

async function seed(args: string[], homeDir = home) {
  const proc = Bun.spawn(['bun', join(import.meta.dir, 'seed.ts'), ...args], {
    env: { ...process.env, HOME: homeDir },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, code };
}

const allowBoth = () => ['--allow-origin', apiOrigin, '--allow-origin', mailpitOrigin];
const seedLocal = (homeDir = home) => seed(['--base-url', apiOrigin, '--mailpit-url', mailpitOrigin, ...allowBoth()], homeDir);
const accounts = async () => (await readCredentials()).servers[apiOrigin]!;
const userOf = async (role: 'power' | 'fresh' | 'fireside-a' | 'fireside-b') => fake.users.get((await accounts())[role]!.email)!;

/** Every secret the seed handled: passwords and emails from the file, issued tokens and sign-up codes from the fake. */
async function secrets(): Promise<string[]> {
  return [
    ...Object.values(await accounts()).flatMap((a) => [a!.email, a!.password, a!.email.split('@')[0]!]),
    ...fake.tokens.keys(),
    ...[...fake.users.values()].map((u) => u.code),
  ];
}

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'staging-seed-home-'));
  api = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: apiHandler(fake) });
  mailpit = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: mailpitHandler(fake) });
  other = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => {
      otherRequests++;
      return empty(500);
    },
  });
  apiOrigin = `http://127.0.0.1:${api.port}`;
  mailpitOrigin = `http://127.0.0.1:${mailpit.port}`;
  otherOrigin = `http://127.0.0.1:${other.port}`;
});

afterAll(() => {
  api.stop(true);
  mailpit.stop(true);
  other.stop(true);
  rmSync(home, { recursive: true, force: true });
});

describe('seed.ts against a fake API and Mailpit', () => {
  test('refuses an unlisted origin, loopback included, before sending anything', async () => {
    const before = fake.requests.length;
    const cases = [
      ['--base-url', otherOrigin, '--mailpit-url', mailpitOrigin, ...allowBoth()],
      ['--base-url', apiOrigin, '--mailpit-url', mailpitOrigin, '--allow-origin', apiOrigin],
      ['--base-url', apiOrigin, '--mailpit-url', mailpitOrigin],
      ['--base-url', apiOrigin, '--mailpit-url', mailpitOrigin, '--allow-host', '127.0.0.1'],
    ];
    for (const args of cases) {
      const result = await seed(args);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe('');
    }
    expect(fake.requests.length).toBe(before);
    expect(otherRequests).toBe(0);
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
    const stored = await accounts();
    expect(Object.keys(stored).sort()).toEqual(['fireside-a', 'fireside-b', 'fresh', 'power']);
    for (const account of Object.values(stored)) {
      expect(account!.email).toMatch(/^ember-seed-[a-z-]+\+[0-9a-f]{12}@example\.test$/);
      expect(account!.password.length).toBeGreaterThanOrEqual(30);
      expect(fake.users.get(account!.email)?.confirmed).toBe(true);
    }

    const power = await userOf('power');
    expect(power.habits.map((h) => h.name).sort()).toEqual(HABITS.map((h) => h.name).sort());
    expect(power.dayWrites).toBeGreaterThan(500);
    expect(power.moods.length).toBe(2);
    expect(power.routines.length).toBe(2);
    expect(power.dayNotes.length).toBeGreaterThan(20);
    expect(power.lowDays.length).toBeGreaterThan(0);
    expect(power.helps.length).toBeGreaterThan(0);

    const fresh = await userOf('fresh');
    expect(fresh.consent).toBe(false);
    expect(fresh.habits).toEqual([]);

    const a = await userOf('fireside-a');
    const b = await userOf('fireside-b');
    expect(a.fireside.friends.map((f) => f.user)).toEqual([b]);
    expect(b.fireside.friends.map((f) => f.user)).toEqual([a]);
    expect(a.fireside.warmth).toEqual([{ name: 'Fireside B' }]);

    expect(fake.rateLimitNextRegister).toBe(false);
    for (const secret of await secrets()) expect(result.stdout).not.toContain(secret);
  }, 60_000);

  test('second run signs in to the stored accounts and adds nothing twice', async () => {
    const accountsBefore = await accounts();
    const registers = fake.count('POST /api/auth/register');
    const habitCreates = fake.count('POST /api/habits');
    const power = await userOf('power');
    const dayWrites = power.dayWrites;
    const dayNotes = power.dayNotes.length;
    const joins = fake.count('POST /api/fireside/join');

    const result = await seedLocal();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('power: already exists, signed in');
    expect(result.stdout).toContain('fireside-a <-> fireside-b: already linked, warmth already there');
    expect(await accounts()).toEqual(accountsBefore);
    expect(fake.count('POST /api/auth/register')).toBe(registers);
    expect(fake.count('POST /api/habits')).toBe(habitCreates);
    expect(power.dayWrites).toBe(dayWrites);
    expect(power.dayNotes.length).toBe(dayNotes);
    expect(power.moods.length).toBe(2);
    expect(power.routines.length).toBe(2);
    expect(fake.count('POST /api/fireside/join')).toBe(joins);
    expect((await userOf('fireside-a')).fireside.warmth).toHaveLength(1);
    for (const secret of await secrets()) expect(result.stdout).not.toContain(secret);
  }, 60_000);

  test('a habit whose history fails is deleted again, and the next run creates it in full', async () => {
    const power = await userOf('power');
    power.habits = power.habits.filter((h) => h.name !== 'Sugary snacks');
    fake.failMadeIt = true;
    const failed = await seedLocal();
    fake.failMadeIt = false;
    expect(failed.code).toBe(1);
    expect(failed.stdout).toContain('FAILED habit Sugary snacks');
    expect(failed.stdout).toContain('deleted it, the next run creates it again');
    expect(power.habits.some((h) => h.name === 'Sugary snacks')).toBe(false);

    const habitCreates = fake.count('POST /api/habits');
    const repaired = await seedLocal();
    expect(repaired.code).toBe(0);
    expect(repaired.stdout).toContain('habits 13 (1 new');
    expect(fake.count('POST /api/habits')).toBe(habitCreates + 1);
    expect(power.habits.map((h) => h.name).sort()).toEqual(HABITS.map((h) => h.name).sort());
  }, 60_000);

  test('links A and B when one only has some other friend, and leaves warmth alone once sent today', async () => {
    const a = await userOf('fireside-a');
    const b = await userOf('fireside-b');
    a.fireside.friends = [{ id: 7, user: null, name: 'Someone else', warmthSentToday: false }];
    b.fireside.friends = [{ id: 3, user: null, name: 'Someone else', warmthSentToday: true }];
    a.fireside.warmth = [];
    const linked = await seedLocal();
    expect(linked.code).toBe(0);
    expect(linked.stdout).toContain('fireside-a <-> fireside-b: linked, warmth sent');
    expect(a.fireside.friends.some((f) => f.user === b)).toBe(true);
    expect(b.fireside.friends.some((f) => f.user === a)).toBe(true);

    a.fireside.warmth = [];
    const dismissed = await seedLocal();
    expect(dismissed.code).toBe(0);
    expect(dismissed.stdout).toContain('fireside-a <-> fireside-b: already linked, warmth already sent today');
    expect(fake.count('POST /api/fireside/join')).toBe(2);
  }, 60_000);

  test('an account that can no longer sign in is created anew; the others stay', async () => {
    const before = await accounts();
    fake.users.delete(before.fresh!.email);

    const result = await seedLocal();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('fresh: created and confirmed');
    const after = await accounts();
    expect(after.fresh!.email).not.toBe(before.fresh!.email);
    expect(after.power).toEqual(before.power);
    expect(after['fireside-a']).toEqual(before['fireside-a']);
  }, 60_000);

  test('a credentials file that is not JSON stops the run with exit 2 before any request', async () => {
    const otherHome = mkdtempSync(join(tmpdir(), 'staging-seed-corrupt-'));
    try {
      mkdirSync(join(otherHome, '.config', 'ember-staging'), { recursive: true, mode: 0o700 });
      writeFileSync(credentialsPath(otherHome), '{"servers": synthetic-unquoted-content', { mode: 0o600 });
      const before = fake.requests.length;
      const result = await seedLocal(otherHome);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain(credentialsPath(otherHome));
      expect(result.stderr).toContain('move it away');
      expect(result.stderr).not.toContain('synthetic-unquoted-content');
      expect(result.stderr).not.toMatch(/^\s+at /m);
      expect(fake.requests.length).toBe(before);
    } finally {
      rmSync(otherHome, { recursive: true, force: true });
    }
  }, 60_000);
});
