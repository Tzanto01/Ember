/**
 * How long to wait before asking again while the maintenance fallback answers: its `Retry-After`, kept within 5 to
 * 30 seconds (the fallback's own value is a fixed guess, and deploys usually finish well under it), 20 seconds without one.
 */
export function maintenanceRetryMs(retryAfterSeconds: number | null): number {
  if (retryAfterSeconds === null) return 20_000;
  return Math.min(30, Math.max(5, retryAfterSeconds)) * 1000;
}
