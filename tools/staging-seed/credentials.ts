import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const ROLES = ['power', 'fresh', 'fireside-a', 'fireside-b'] as const;
export type Role = (typeof ROLES)[number];

export interface Account {
  email: string;
  password: string;
  /** The reminder phone the power account registers (`POST /api/me/phones`), kept so a rerun updates the same one. */
  installId?: string;
  createdAt: string;
}

/** The seeded accounts per API origin, so seeding another server never overwrites the accounts of the first. */
export interface CredentialsFile {
  version: 1;
  servers: Record<string, Partial<Record<Role, Account>>>;
}

export function defaultCredentialsPath(): string {
  return join(homedir(), '.config', 'ember-staging', 'test-accounts.json');
}

export function loadCredentials(path: string): CredentialsFile {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, servers: {} };
    throw error;
  }
  const parsed = JSON.parse(text) as Partial<CredentialsFile>;
  if (parsed.version !== 1 || typeof parsed.servers !== 'object' || parsed.servers === null) {
    throw new Error(`${path} is not a version 1 credentials file; move it away to start over.`);
  }
  return parsed as CredentialsFile;
}

/**
 * Writes `file` to `path` so no other user can read it at any moment: the directory gets mode 700, the content goes to a
 * temporary file created with mode 600 in the same directory, is flushed, and replaces `path` in one rename.
 */
export function saveCredentials(path: string, file: CredentialsFile): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const temp = join(dir, `.test-accounts.${randomBytes(6).toString('hex')}.tmp`);
  const fd = openSync(temp, 'wx', 0o600);
  try {
    writeSync(fd, `${JSON.stringify(file, null, 2)}\n`);
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    rmSync(temp, { force: true });
    throw error;
  }
  closeSync(fd);
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  chmodSync(path, 0o600);
}

/** A password Identity accepts (10+ characters) from 24 random bytes. */
export function newPassword(): string {
  return `Seed-${randomBytes(24).toString('base64url')}`;
}

export function newEmail(role: Role): string {
  return `ember-seed-${role}+${randomBytes(6).toString('hex')}@example.test`;
}
