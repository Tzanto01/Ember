/**
 * The check-ins of one day as the slots they ticked (0-based; a pill box's compartments, or the doses of any multi-check-in
 * habit), the client's copy of Core `DaySlots`, checked by `docs/contracts/fixtures/day-slots-v1.json`. A day's slots are as many as its
 * `count`.
 */

/** The first `count` slots: `[0, 1, …]`. */
export function firstSlots(count: number): number[] {
  return Array.from({ length: Math.max(count, 0) }, (_, i) => i);
}

/**
 * The slots a day ticked: its `slots` when they hold exactly `count` slots, else (a server, cache or backup from before slots) its
 * first `count` slots, which is how a count was always shown.
 */
export function slotsOf(day: { count: number; slots?: readonly number[] | null }): number[] {
  return day.slots && day.slots.length === day.count
    ? [...day.slots].sort((a, b) => a - b)
    : firstSlots(day.count);
}

/**
 * The `slots` member the device keeps for a day: `{}` when `slots` are just the first ones (what a missing member reads as), else
 * `{ slots }`, so a day nobody ticked out of order stores and shows nothing extra.
 */
export function explicitSlots(slots: readonly number[]): { slots?: number[] } {
  return slots.every((slot, i) => slot === i) ? {} : { slots: [...slots] };
}

/** `slots` moved to `count` ticks within `timesPerDay`: more fill the lowest open slots, fewer take back the highest ticked. */
export function resizeSlots(
  slots: readonly number[],
  count: number,
  timesPerDay: number,
): number[] {
  const target = Math.min(Math.max(count, 0), timesPerDay);
  const next = new Set(slots.filter((slot) => slot < timesPerDay));
  for (let slot = 0; next.size < target && slot < timesPerDay; slot++) next.add(slot);
  const sorted = [...next].sort((a, b) => a - b);
  return sorted.slice(0, target);
}

/** True when both lists tick the same slots. */
export function sameSlots(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((slot) => b.includes(slot));
}

/** True when `slots` are distinct and each below `timesPerDay`. */
export function validSlots(slots: readonly number[], timesPerDay: number): boolean {
  return (
    new Set(slots).size === slots.length &&
    slots.every((slot) => Number.isInteger(slot) && slot >= 0 && slot < timesPerDay)
  );
}
