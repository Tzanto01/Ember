import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CredentialsFile, loadCredentials, newPassword, saveCredentials } from './credentials';

const ORIGIN = 'http://127.0.0.1:5000';
let root: string;
let notices: string[];
const notice = (line: string) => notices.push(line);
const mode = (path: string) => statSync(path).mode & 0o777;
const sample = (email: string): CredentialsFile => ({
  version: 1,
  servers: { [ORIGIN]: { power: { email, password: newPassword(), createdAt: '2026-12-13T00:00:00.000Z' } } },
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'staging-seed-'));
  notices = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('saveCredentials', () => {
  test('creates the directory with mode 700 and the file with mode 600, and reads back what it wrote', () => {
    const path = join(root, 'config', 'ember-staging', 'test-accounts.json');
    const file = sample('a@example.test');
    saveCredentials(path, file);
    expect(mode(join(root, 'config', 'ember-staging'))).toBe(0o700);
    expect(mode(path)).toBe(0o600);
    expect(loadCredentials(path, notice)).toEqual(file);
    expect(notices).toEqual([]);
  });

  test('tightens an existing directory and file that were readable by others', () => {
    const dir = join(root, 'ember-staging');
    mkdirSync(dir, { mode: 0o755 });
    const path = join(dir, 'test-accounts.json');
    writeFileSync(path, '{}');
    chmodSync(path, 0o644);
    chmodSync(dir, 0o755);
    saveCredentials(path, sample('b@example.test'));
    expect(mode(dir)).toBe(0o700);
    expect(mode(path)).toBe(0o600);
  });

  test('replaces the file in one rename and leaves no temporary file behind', () => {
    const dir = join(root, 'ember-staging');
    const path = join(dir, 'test-accounts.json');
    saveCredentials(path, sample('first@example.test'));
    saveCredentials(path, sample('second@example.test'));
    expect(readdirSync(dir)).toEqual(['test-accounts.json']);
    const power = loadCredentials(path, notice).servers[ORIGIN]?.power;
    expect(power?.email).toBe('second@example.test');
  });

  test('a write that cannot land removes its temporary file', () => {
    const dir = join(root, 'ember-staging');
    const path = join(dir, 'test-accounts.json');
    mkdirSync(join(path, 'blocker'), { recursive: true });
    expect(() => saveCredentials(path, sample('c@example.test'))).toThrow();
    expect(readdirSync(dir)).toEqual(['test-accounts.json']);
  });
});

describe('loadCredentials', () => {
  test('a missing file or folder is an empty store', () => {
    expect(loadCredentials(join(root, 'nope.json'), notice)).toEqual({ version: 1, servers: {} });
    expect(loadCredentials(join(root, 'missing', 'nope.json'), notice)).toEqual({ version: 1, servers: {} });
  });

  test('takes group and other bits off the file and folder and says so without content', () => {
    const dir = join(root, 'ember-staging');
    const path = join(dir, 'test-accounts.json');
    const file = sample('d@example.test');
    saveCredentials(path, file);
    chmodSync(path, 0o644);
    chmodSync(dir, 0o755);
    expect(loadCredentials(path, notice)).toEqual(file);
    expect(mode(path)).toBe(0o600);
    expect(mode(dir)).toBe(0o700);
    expect(notices).toHaveLength(2);
    for (const line of notices) expect(line).not.toContain(file.servers[ORIGIN]!.power!.password);
  });

  test('refuses a symlinked file and leaves its target untouched', () => {
    const target = join(root, 'elsewhere.json');
    writeFileSync(target, JSON.stringify(sample('e@example.test')));
    chmodSync(target, 0o644);
    const dir = join(root, 'ember-staging');
    mkdirSync(dir, { mode: 0o700 });
    const path = join(dir, 'test-accounts.json');
    symlinkSync(target, path);
    expect(() => loadCredentials(path, notice)).toThrow(/symbolic link/);
    expect(mode(target)).toBe(0o644);
  });

  test('refuses a symlinked folder', () => {
    const real = join(root, 'real');
    mkdirSync(real, { mode: 0o700 });
    const dir = join(root, 'ember-staging');
    symlinkSync(real, dir);
    expect(() => loadCredentials(join(dir, 'test-accounts.json'), notice)).toThrow(/symbolic link/);
  });

  test('content that is not JSON gives an error naming the path and not the content', () => {
    const dir = join(root, 'ember-staging');
    mkdirSync(dir, { mode: 0o700 });
    const path = join(dir, 'test-accounts.json');
    writeFileSync(path, '{"servers": synthetic-unquoted-content', { mode: 0o600 });
    let message = '';
    try {
      loadCredentials(path, notice);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(path);
    expect(message).toContain('move it away');
    expect(message).not.toContain('synthetic-unquoted-content');
    expect(readFileSync(path, 'utf8')).toContain('synthetic-unquoted-content');
  });

  test('refuses JSON of another shape instead of overwriting it', () => {
    const path = join(root, 'other.json');
    writeFileSync(path, JSON.stringify({ accounts: [] }));
    expect(() => loadCredentials(path, notice)).toThrow(/version 1/);
  });
});
