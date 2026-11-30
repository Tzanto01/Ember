import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../docs/contracts/fixtures/legacy-ids-v1.json';
import { type IdKind, legacyId, uuidv7 } from './ids';

afterEach(() => vi.restoreAllMocks());

describe('legacyId', () => {
  it.each(fixture.cases)('matches the shared fixture for $kind $n', async ({ kind, n, id }) => {
    expect(await legacyId(kind as IdKind, n)).toBe(id);
  });
});

describe('uuidv7', () => {
  it('makes version 7 ids with the RFC variant that keep their order within one millisecond', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const ids = Array.from({ length: 50 }, () => uuidv7());

    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ids[0]!.replace(/-/g, '').slice(0, 12)).toBe(
      (1_700_000_000_000).toString(16).padStart(12, '0'),
    );
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('stays ordered when the clock steps back', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const first = uuidv7();
    now.mockReturnValue(1_799_999_999_000);
    expect(uuidv7() > first).toBe(true);
  });
});
