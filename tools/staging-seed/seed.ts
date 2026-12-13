import { randomBytes } from 'node:crypto';
import { type Account, type CredentialsFile, defaultCredentialsPath, loadCredentials, newEmail, newPassword, ROLES, type Role, saveCredentials } from './credentials';
import { checkTarget, normalizeAllowOrigin } from './guard';
import { Session, signUp } from './http';
import { DEFAULT_HISTORY_DAYS, giveConsent, seedPower } from './power';

export interface Options {
  baseUrl: string;
  mailpitUrl: string;
  credentialsPath: string;
  historyDays: number;
}

const USAGE =
  'Usage: bun tools/staging-seed/seed.ts --base-url <api origin> --mailpit-url <mailpit origin> --allow-origin <origin> [--allow-origin <origin>]...';

/** The options from `argv`, after the origin guard: throws before any request when a URL's origin isn't listed with `--allow-origin`. */
export function parseArgs(argv: string[]): Options {
  let baseUrl: string | undefined;
  let mailpitUrl: string | undefined;
  const allowOrigins = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag !== '--base-url' && flag !== '--mailpit-url' && flag !== '--allow-origin') throw new Error(`Unknown argument ${flag}.\n${USAGE}`);
    if (value === undefined) throw new Error(`${flag} needs a value.\n${USAGE}`);
    i++;
    if (flag === '--base-url') baseUrl = value;
    else if (flag === '--mailpit-url') mailpitUrl = value;
    else allowOrigins.add(normalizeAllowOrigin(value));
  }
  if (baseUrl === undefined || mailpitUrl === undefined) throw new Error(USAGE);
  return {
    baseUrl: checkTarget('--base-url', baseUrl, allowOrigins),
    mailpitUrl: checkTarget('--mailpit-url', mailpitUrl, allowOrigins),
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

interface FiresideFriend {
  id: number;
  name: string;
  canSendWarmth: boolean;
}

interface Fireside {
  consentVersion: string;
  friends: FiresideFriend[];
  /** Warmth to this account that it hasn't dismissed, with the sender's Fireside name. */
  warmth: { name: string }[];
}

const NAME_A = 'Fireside A';
const NAME_B = 'Fireside B';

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
 * B turns it on and joins with it (`POST /api/fireside/join`). The link is skipped when each lists the other by Fireside name. Then
 * B sends A warmth, unless A still shows warmth from B or the API says B can't send more today.
 */
async function linkFireside(a: Session, b: Session): Promise<string> {
  let stateA = await enableFireside(a, NAME_A);
  const stateB = await enableFireside(b, NAME_B);
  let friendOfB = stateB.friends.find((f) => f.name === NAME_A);
  const linked = friendOfB !== undefined && stateA.friends.some((f) => f.name === NAME_B);
  if (!linked) {
    const { code } = (await a.call<{ code: string }>('POST', '/api/fireside/code')).body;
    friendOfB = (await b.call<FiresideFriend>('POST', '/api/fireside/join', { code })).body;
    stateA = (await a.call<Fireside>('GET', '/api/fireside')).body;
  }
  const link = linked ? 'already linked' : 'linked';
  if (stateA.warmth.some((w) => w.name === NAME_B)) return `${link}, warmth already there`;
  if (!friendOfB!.canSendWarmth) return `${link}, warmth already sent today`;
  await b.call('POST', `/api/fireside/friends/${friendOfB!.id}/warmth`, { message: 'proud' });
  return `${link}, warmth sent`;
}

/** Thrown before any request when the credentials file can't be used safely; the CLI exits 2 like for refused arguments. */
export class CredentialsFileError extends Error {}

export async function run(options: Options, log: (line: string) => void): Promise<number> {
  let file: CredentialsFile;
  try {
    file = loadCredentials(options.credentialsPath, log);
  } catch (error) {
    throw new CredentialsFileError((error as Error).message);
  }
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
  try {
    process.exit(await run(options, (line) => process.stdout.write(`${line}\n`)));
  } catch (error) {
    if (!(error instanceof CredentialsFileError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
}
