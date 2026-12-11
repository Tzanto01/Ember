import type { Habit, PillSlot as StoredPillSlot, TimeOfDay } from '../models';

/** A count as the client may send it: a whole number from 0 to `timesPerDay`. */
export function clampCount(count: number, timesPerDay: number): number {
  if (!Number.isFinite(count)) return 0;
  return Math.min(Math.max(Math.trunc(count), 0), Math.max(timesPerDay, 0));
}

/** The count after tapping the picture once, or null when it is already full (the tap then only says so). */
export function nextCount(count: number, timesPerDay: number): number | null {
  const current = clampCount(count, timesPerDay);
  return current >= timesPerDay ? null : current + 1;
}

/** The bottle hold choices (+1, +2, +3 portions) that still fit what's left today. */
export function holdChoices(count: number, timesPerDay: number): number[] {
  const left = timesPerDay - clampCount(count, timesPerDay);
  return [1, 2, 3].filter((taps) => taps <= left);
}

/**
 * The label source of one pill box slot: the name the user gave it (with the slot's reminder time, when it has one), a
 * reminder time, "today's pill" when the habit has one slot, or its 1-based ordinal to translate.
 */
export type PillSlotLabel =
  | { kind: 'name'; name: string; time: TimeOfDay | null }
  | { kind: 'time'; time: TimeOfDay }
  | { kind: 'single' }
  | { kind: 'ordinal'; position: number };

/** One pill box slot. */
export interface PillSlot {
  /** 0-based. */
  index: number;
  /** Checked in; shown pressed. */
  taken: boolean;
  label: PillSlotLabel;
  /** The note the user gave the slot, or null without one. */
  note: string | null;
}

/**
 * The pill box slots of a habit with the slots in `ticked` taken: `timesPerDay` slots, each labelled with its name (and
 * time) when the habit's `pillSlots` give it a name, else with the slot's own reminder time, else with its ordinal
 * (a single slot has none).
 */
export function pillSlots(
  habit: Pick<Habit, 'timesPerDay'> & { pillSlots?: readonly StoredPillSlot[] },
  ticked: readonly number[],
): PillSlot[] {
  return Array.from({ length: habit.timesPerDay }, (_, index): PillSlot => {
    const given = habit.pillSlots?.[index];
    return {
      index,
      taken: ticked.includes(index),
      label: given?.name
        ? { kind: 'name', name: given.name, time: given.time ?? null }
        : given?.time
          ? { kind: 'time', time: given.time }
          : habit.timesPerDay === 1
            ? { kind: 'single' }
            : { kind: 'ordinal', position: index + 1 },
      note: given?.note || null,
    };
  });
}

/**
 * What a tap on pill slot `index` does with the slots in `ticked`: the next open slot is taken (`take`), the last taken
 * slot is taken back (`takeBack`), and any other slot changes nothing: a later open one (`ahead`, the next slot is named) or an
 * earlier taken one (`earlier`, the last taken slot is named), so no tap clears more than one slot or takes Evening for Morning.
 */
export type SlotTap =
  | { kind: 'take'; slots: number[] }
  | { kind: 'takeBack'; slots: number[]; slot: number }
  | { kind: 'ahead'; next: number }
  | { kind: 'earlier'; last: number };

export function slotTap(index: number, ticked: readonly number[], timesPerDay: number): SlotTap {
  const slots = [...ticked].sort((a, b) => a - b);
  if (ticked.includes(index)) {
    const last = slots[slots.length - 1]!;
    return index === last
      ? { kind: 'takeBack', slots: slots.slice(0, -1), slot: last }
      : { kind: 'earlier', last };
  }
  const next = Array.from({ length: timesPerDay }, (_, i) => i).find((i) => !ticked.includes(i));
  return index === next
    ? { kind: 'take', slots: [...slots, index].sort((a, b) => a - b) }
    : { kind: 'ahead', next: next! };
}
