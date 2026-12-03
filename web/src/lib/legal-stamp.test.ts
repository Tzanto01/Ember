import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  currentLegalStamps,
  type LegalStamp,
  legalStampsFile,
  standOn,
  undatedChanges,
} from './legal-stamp';

describe('legal texts', () => {
  it('carry a new Stand date whenever their wording changes', () => {
    const stamped = JSON.parse(readFileSync(legalStampsFile, 'utf8')) as Record<string, LegalStamp>;
    const current = currentLegalStamps();
    const changed = Object.keys(current).filter(
      (name) =>
        stamped[name]?.hash !== current[name]?.hash ||
        stamped[name]?.stand !== current[name]?.stand,
    );
    expect(
      changed,
      "Changed legal texts: set each one's **Stand:** to today's date, then run `bun run legal:stamp` and re-capture that page's visual baselines (e2e/visual.spec.ts)",
    ).toEqual([]);
  });
});

describe('stamping', () => {
  const stamped = { 'policy.md': { stand: '3. Dezember 2026', hash: 'old' } };
  const changed = { 'policy.md': { stand: '3. Dezember 2026', hash: 'new' } };

  it('takes a changed text whose Stand is still the stamped one when that Stand is today in Berlin', () => {
    expect(undatedChanges(stamped, changed, standOn(new Date('2026-12-02T23:30:00Z')))).toEqual([]);
  });

  it('refuses a changed text whose stamped Stand is from an earlier day', () => {
    expect(undatedChanges(stamped, changed, standOn(new Date('2026-12-04T09:00:00Z')))).toEqual(['policy.md']);
  });
});
