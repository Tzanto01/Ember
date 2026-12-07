/** How Today's campfire burns: coals at rest, a first flame, the whole fire, or banked for a low day. */
export type FireState = 'embers' | 'kindled' | 'full' | 'banked';

export interface FireStateInput {
  /** Habits checked in today. */
  count: number;
  lowDay: boolean;
  /** Every habit due today is settled. */
  allDone: boolean;
}

/**
 * The fire for Today's numbers, in the ember text's own precedence: check-ins first (full once everything is done,
 * else kindled), then a low day (banked), else embers. A low day with check-ins shows the fire they earned.
 */
export function fireState({ count, lowDay, allDone }: FireStateInput): FireState {
  if (count > 0) return allDone ? 'full' : 'kindled';
  return lowDay ? 'banked' : 'embers';
}
