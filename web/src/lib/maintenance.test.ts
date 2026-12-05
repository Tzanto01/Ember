import { describe, expect, it } from 'vitest';
import { maintenanceRetryMs } from './maintenance';

describe('maintenanceRetryMs', () => {
  it.each([
    [null, 20_000],
    [0, 5_000],
    [-1, 5_000],
    [2, 5_000],
    [7, 7_000],
    [120, 30_000],
  ])('waits %s seconds of Retry-After as %s ms, never under 5 s or over 30 s', (retryAfter, expected) => {
    expect(maintenanceRetryMs(retryAfter)).toBe(expected);
  });
});
