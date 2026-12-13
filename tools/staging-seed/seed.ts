import { randomBytes } from 'node:crypto';
import { type Account, type CredentialsFile, defaultCredentialsPath, loadCredentials, newEmail, newPassword, ROLES, type Role, saveCredentials } from './credentials';
import { checkTarget, normalizeAllowHost } from './guard';
import { Session, signUp } from './http';
import { DEFAULT_HISTORY_DAYS, giveConsent, seedPower } from './power';

export interface Options {
  baseUrl: string;
  mailpitUrl: string;
  credentialsPath: string;
  historyDays: number;
}

const USAGE = 'Usage: bun tools/staging-seed/seed.ts --base-url <api origin> --mailpit-url <mailpit origin> [--allow-host <host>]...';

/** The options from `argv`, after the host guard: throws before any request when a URL is not loopback or allowlisted. */
export function parseArgs(argv: string[]): Options {
  let baseUrl: string | undefined;
  let mailpitUrl: string | undefined;
  const allowHosts = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag !== '--base-url' && flag !== '--mailpit-url' && flag !== '--allow-host') throw new Error(`Unknown argument ${flag}.\n${USAGE}`);
    if (value === undefined) throw new Error(`${flag} needs a value.\n${USAGE}`);
    i++;
    if (flag === '--base-url') baseUrl = value;
    else if (flag === '--mailpit-url') mailpitUrl = value;
    else allowHosts.add(normalizeAllowHost(value));
  }
  if (baseUrl === undefined || mailpitUrl === undefined) throw new Error(USAGE);
  return {
    baseUrl: checkTarget('--base-url', baseUrl, allowHosts),
    mailpitUrl: checkTarget('--mailpit-url', mailpitUrl, allowHosts),
    credentialsPath: defaultCredentialsPath(),
    historyDays: DEFAULT_HISTORY_DAYS,
  };
}

/**
 * Signs in with the stored account of `role` when it still works, else creates a new one (fresh address and password), confirms
 * it through Mailpit and stores it at once, before anything else can fail.
 */
async function ensureAccount(options: Options, file: CredentialsFile, role: Role): Promise<{ session: Session; created: boolean; account: Account }> {
  const server = (file.servers[options.baseUrl] ??= {});
  const stored = server[role];
  if (stored) {
    const session = await Session.login(options.baseUrl, stored);
    if (session) return { session, created: false, account: stored };
  }
  const account: Account = { email: newEmail(role), password: newPassword(), createdAt: new Date().toISOString() };
  const session = await signUp(options.baseUrl, options.mailpitUrl, account);
  server[role] = account;
  saveCredentials(options.credentialsPath, file);
  return { session, created: true, account };
}

interface Fireside {
  consentVersion: string;
  friends: { id: number }[];
}

/** One build habit checked in today, so the friend sees a flame. */
async function seedFiresideHabit(session: Session): Promise<void> {
  const me = await giveConsent(session);
  const habits = (await session.call<{ id: string; name: string }[]>('GET', '/api/habits')).body;
  const id = habits.find((h) => h.name === 'Stretch')?.id
    ?? (await session.call<{ id: string }>('POST', '/api/habits', { name: 'Stretch', frequency: 'daily' })).body.id;
  await session.call('PUT', `/api/habits/${id}/days/${me.localToday}`, { completed: true });
}

async function enableFireside(session: Session, name: string): Promise<Fireside> {
  const state = (await session.call<Fireside>('GET', '/api/fireside')).body;
  return (await session.call<Fireside>('PUT', '/api/fireside', { enabled: true, name, notify: true, consentVersion: state.consentVersion })).body;
}

/**
 * Links the two Fireside accounts the way the app does: A turns Fireside on and makes a single-use code (`POST /api/fireside/code`),
 * B turns it on and joins with it (`POST /api/fireside/join`), then B sends A warmth. Skipped when both already have a friend.
 */
async function linkFireside(a: Session, b: Session): Promise<string> {
  const stateA = await enableFireside(a, 'Fireside A');
  const stateB = await enableFireside(b, 'Fireside B');
  if (stateA.friends.length > 0 && stateB.friends.length > 0) return 'already linked';
  const { code } = (await a.call<{ code: string }>('POST', '/api/fireside/code')).body;
  const friend = (await b.call<{ id: number }>('POST', '/api/fireside/join', { code })).body;
  await b.call('POST', `/api/fireside/friends/${friend.id}/warmth`, { message: 'proud' });
  return 'linked, warmth sent';
}

export async function run(options: Options, log: (line: string) => void): Promise<number> {
  const file = loadCredentials(options.credentialsPath);
  const failures: string[] = [];
  const sessions = new Map<Role, Session>();

  for (const role of ROLES) {
    try {
      const { session, created, account } = await ensureAccount(options, file, role);
      sessions.set(role, session);
      log(`${role}: ${created ? 'created and confirmed' : 'already exists, signed in'}`);
      if (role === 'power') {
        if (!account.installId) {
          account.installId = randomBytes(24).toString('base64url');
          saveCredentials(options.credentialsPath, file);
        }
        for (const line of await seedPower(session, account.installId, options.historyDays, failures)) log(`  ${line}`);
      } else if (role.startsWith('fireside-')) {
        await seedFiresideHabit(session);
      }
    } catch (error) {
      failures.push(`${role}: ${(error as Error).message}`);
    }
  }

  const a = sessions.get('fireside-a');
  const b = sessions.get('fireside-b');
  if (a && b) {
    try {
      log(`fireside-a <-> fireside-b: ${await linkFireside(a, b)}`);
    } catch (error) {
      failures.push(`fireside link: ${(error as Error).message}`);
    }
  }

  log(`Credentials: ${options.credentialsPath}`);
  for (const failure of failures) log(`FAILED ${failure}`);
  return failures.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  let options: Options;
  try {
    options = parseArgs(Bun.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(2);
  }
  process.exit(await run(options, (line) => process.stdout.write(`${line}\n`)));
}
