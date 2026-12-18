import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The repository root, which `covers` paths start from. */
export const repoRoot = join(here, '../../../../');

/** The file holding one sha256 per guide entry id. */
export const fingerprintsFile = join(here, 'guide-fingerprints.json');

/** sha256 over the `covers` files: each path and its content, line endings as LF. */
export function fingerprint(covers: readonly string[]): string {
  const hash = createHash('sha256');
  for (const path of covers) {
    hash.update(`${path}\n`);
    hash.update(readFileSync(repoRoot + path, 'utf8').replace(/\r\n/g, '\n'));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** The fingerprints file body: a blank line between entries, so git merges stamps of different entries without a conflict. */
export function formatStamps(stamps: Record<string, string>): string {
  const lines = Object.entries(stamps).map(([id, stamp]) => `  ${JSON.stringify(id)}: ${JSON.stringify(stamp)}`);
  return `{\n${lines.join(',\n\n')}\n}\n`;
}
