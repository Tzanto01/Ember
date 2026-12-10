import {
  type HabitKind,
  type HabitPicture,
  habitPictures,
  type PillSlot,
  type PortionUnit,
} from '../models';
import { limits } from './limits';

/** One unit a picture's portion may use and its whole-number range in that canonical unit. */
export interface PortionRange {
  unit: PortionUnit;
  min: number;
  max: number;
}

/** A portion as stored: both set or both null. */
export interface Portion {
  portionAmount: number | null;
  portionUnit: PortionUnit | null;
}

/** The units and ranges each picture's portion allows (Core `PictureRules`); pills and kindling take none. */
export const portionRanges: Record<HabitPicture, readonly PortionRange[]> = {
  bottle: [{ unit: 'ml', min: 50, max: 2000 }],
  pills: [],
  kindling: [],
  shelf: [
    { unit: 'min', min: 1, max: 240 },
    { unit: 'pages', min: 1, max: 500 },
  ],
  trail: [
    { unit: 'min', min: 1, max: 240 },
    { unit: 'm', min: 100, max: 50000 },
  ],
};

/** The portion a picture gets when it is set without one. */
export const defaultPortions: Record<HabitPicture, Portion> = {
  bottle: { portionAmount: 250, portionUnit: 'ml' },
  pills: { portionAmount: null, portionUnit: null },
  kindling: { portionAmount: null, portionUnit: null },
  shelf: { portionAmount: 15, portionUnit: 'min' },
  trail: { portionAmount: 10, portionUnit: 'min' },
};

export function isHabitPicture(value: unknown): value is HabitPicture {
  return (habitPictures as readonly unknown[]).includes(value);
}

/** The first rule a stored picture, portion or pill slot write breaks. */
export interface PictureError {
  field: 'picture' | 'portionAmount' | 'portionUnit' | 'pillSlots' | 'reminderTimes';
  message: string;
}

const portionUnitNames: readonly PortionUnit[] = ['ml', 'min', 'pages', 'm'];

/**
 * Checks a habit's picture and portion as finally stored (after defaults) in Core's order and returns the first
 * failure, or null when the combination is valid. Null and undefined both mean not set.
 */
export function pictureError(
  kind: HabitKind,
  picture: unknown,
  portionAmount: unknown,
  portionUnit: unknown,
): PictureError | null {
  const hasPicture = picture !== null && picture !== undefined;
  const hasAmount = portionAmount !== null && portionAmount !== undefined;
  const hasUnit = portionUnit !== null && portionUnit !== undefined;
  if (hasPicture && !isHabitPicture(picture))
    return { field: 'picture', message: `Must be one of ${habitPictures.join(', ')}.` };
  if (hasUnit && !portionUnitNames.includes(portionUnit as PortionUnit))
    return { field: 'portionUnit', message: `Must be one of ${portionUnitNames.join(', ')}.` };
  if (kind === 'letGo') {
    if (hasPicture) return { field: 'picture', message: 'Never set for let-go habits.' };
    if (hasAmount || hasUnit)
      return { field: 'portionAmount', message: 'Never set for let-go habits.' };
    return null;
  }
  if (!hasAmount && !hasUnit) return null;
  if (picture === 'pills' || picture === 'kindling')
    return { field: 'portionAmount', message: 'Pills and kindling have no portion.' };
  if (hasAmount !== hasUnit)
    return { field: 'portionAmount', message: 'Send portionAmount and portionUnit together.' };
  if (!hasPicture) return { field: 'portionAmount', message: 'Choose a picture first.' };
  const ranges = portionRanges[picture as HabitPicture];
  const range = ranges.find((r) => r.unit === portionUnit);
  if (!range)
    return {
      field: 'portionUnit',
      message: `Must be ${ranges.map((r) => r.unit).join(' or ')} for ${picture as HabitPicture}.`,
    };
  const amount = portionAmount as number;
  if (!Number.isInteger(amount) || amount < range.min || amount > range.max)
    return { field: 'portionAmount', message: `Must be between ${range.min} and ${range.max}.` };
  return null;
}

function slotText(value: unknown): string | undefined {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value.trim() : undefined;
}

/** One slot as stored: the time key only when the slot has one. */
function slot(name: string, note: string, time: string | null | undefined): PillSlot {
  return time ? { name, note, time } : { name, note };
}

/**
 * Pill box slots as stored (Core `NormalizePillSlots`): name and note trimmed, a null entry or a missing or null field
 * counted as empty, a time kept as sent (its format is the caller's check), trailing slots with neither name, note nor
 * time dropped. Null when the value isn't a list of slot objects with string fields (the API rejects such a body as
 * unreadable).
 */
export function normalizePillSlots(value: unknown): PillSlot[] | null {
  if (!Array.isArray(value)) return null;
  const slots: PillSlot[] = [];
  for (const entry of value as unknown[]) {
    if (entry !== null && (typeof entry !== 'object' || Array.isArray(entry))) return null;
    const fields = (entry ?? {}) as Record<string, unknown>;
    const name = slotText(fields['name']);
    const note = slotText(fields['note']);
    const time = fields['time'] ?? null;
    if (name === undefined || note === undefined || (time !== null && typeof time !== 'string'))
      return null;
    slots.push(slot(name, note, time));
  }
  return trimmed(slots);
}

function trimmed(slots: PillSlot[]): PillSlot[] {
  while (slots.length && !slots.at(-1)!.name && !slots.at(-1)!.note && !slots.at(-1)!.time)
    slots.pop();
  return slots;
}

/** Whether some sent slot has a `time` key, even null: the shape of a client that knows slot times (Core `TimesSent`). */
export function pillSlotTimesSent(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.some((entry) => !!entry && typeof entry === 'object' && 'time' in entry)
  );
}

function increasing(slots: readonly PillSlot[]): boolean {
  const times = slots.flatMap((s) => (s.time ? [s.time] : []));
  return times.every((time, i) => i === 0 || times[i - 1]! < time);
}

/**
 * The first rule normalized slots break (Core `ValidatePillSlots`) for a habit whose picture after the write is
 * `picture` and whose check-ins per day are `timesPerDay`, or null. The empty list is always valid.
 */
export function pillSlotsError(
  picture: unknown,
  slots: readonly PillSlot[],
  timesPerDay: number = limits.timesPerDay,
): PictureError | null {
  if (!slots.length) return null;
  if (picture !== 'pills') return { field: 'pillSlots', message: 'Only for the pills picture.' };
  if (slots.length > limits.timesPerDay)
    return { field: 'pillSlots', message: `At most ${limits.timesPerDay} slots.` };
  if (slots.some((s) => s.name.length > limits.pillSlotName))
    return {
      field: 'pillSlots',
      message: `Each name is at most ${limits.pillSlotName} characters.`,
    };
  if (slots.some((s) => s.note.length > limits.pillSlotNote))
    return {
      field: 'pillSlots',
      message: `Each note is at most ${limits.pillSlotNote} characters.`,
    };
  if (slots.slice(Math.max(timesPerDay, 0)).some((s) => s.time))
    return {
      field: 'pillSlots',
      message: `Only the first ${timesPerDay} slots can have a time, one per check-in.`,
    };
  return increasing(slots)
    ? null
    : { field: 'pillSlots', message: 'Each time must be later than the slot times above it.' };
}

/** Reminder times sorted without repeats, keeping the earliest `timesPerDay` (Core `NormalizeReminderTimes`). */
function normalizeTimes(times: readonly string[], timesPerDay: number): string[] {
  return [...new Set(times)].sort().slice(0, Math.max(timesPerDay, 0));
}

/** The reminder times pill slots give a habit with `timesPerDay` check-ins a day (Core `DeriveReminderTimes`). */
export function deriveReminderTimes(slots: readonly PillSlot[], timesPerDay: number): string[] {
  return normalizeTimes(
    slots.slice(0, Math.max(timesPerDay, 0)).flatMap((s) => (s.time ? [s.time] : [])),
    timesPerDay,
  );
}

function fillFromTop(slots: PillSlot[], times: readonly string[], timesPerDay: number): PillSlot[] {
  const rest = [...times];
  for (let i = 0; i < timesPerDay && rest.length; i++)
    if (!slots[i]!.time) slots[i] = slot(slots[i]!.name, slots[i]!.note, rest.shift());
  return slots;
}

/**
 * The pill slots with `times` as their times (Core `AssignTimes`): as many times as timed slots replace those times in
 * order; otherwise a slot whose time is still given keeps it and the rest fill the free slots from the top, or all
 * fill from the top when that would break the order. Times past `timesPerDay` are cleared.
 */
export function assignTimes(
  slots: readonly PillSlot[],
  times: readonly string[],
  timesPerDay: number,
): PillSlot[] {
  const count = Math.min(Math.max(timesPerDay, 0), limits.timesPerDay);
  const target = normalizeTimes(times, count);
  const padded = [
    ...slots,
    ...Array.from({ length: Math.max(0, count - slots.length) }, () => slot('', '', null)),
  ].map((s, i) => (i < count ? slot(s.name, s.note, s.time) : slot(s.name, s.note, null)));
  const timed = padded.slice(0, count).flatMap((s, i) => (s.time ? [i] : []));
  if (timed.length === target.length) {
    timed.forEach(
      (index, k) => (padded[index] = slot(padded[index]!.name, padded[index]!.note, target[k])),
    );
    return trimmed(padded);
  }
  const kept = padded.map((s) =>
    slot(s.name, s.note, s.time && target.includes(s.time) ? s.time : null),
  );
  const assigned = fillFromTop(
    kept,
    target.filter((time) => !kept.some((s) => s.time === time)),
    count,
  );
  return trimmed(
    increasing(assigned)
      ? assigned
      : fillFromTop(
          padded.map((s) => slot(s.name, s.note, null)),
          target,
          count,
        ),
  );
}

/**
 * A habit's pill slots with their times as its reminder times say (Core `PillSlotsOf`): the stored slots when they
 * agree, else the reminder times placed on them, so data from before slot times reads right. Empty unless pills.
 */
export function pillSlotsOf(habit: {
  picture?: unknown;
  pillSlots?: readonly PillSlot[];
  reminderTimes: readonly string[];
  timesPerDay: number;
}): PillSlot[] {
  return habit.picture === 'pills'
    ? assignTimes(habit.pillSlots ?? [], habit.reminderTimes, habit.timesPerDay)
    : [];
}

/** A write's pill slot fields (Core `PillSlotChange`); null slots or reminder times were not sent. */
export interface PillSlotChange {
  slots: readonly PillSlot[] | null;
  timesSent: boolean;
  reminderTimes: readonly string[] | null;
  clearReminder: boolean;
}

/** What a write stores (Core `PillSlotWrite`): the slots, the reminder times and the first rule it breaks. */
export interface PillSlotWrite {
  slots: PillSlot[];
  reminderTimes: string[];
  error: PictureError | null;
}

/**
 * The pill slots and reminder times a write leads to (Core `ApplyPillSlots`): without the pills picture no slots and
 * reminder times edited directly; with it, the current reminder times placed on the current slots, then either the
 * sent slots as the whole state (some slot sent a time) or the sent names by index with each slot keeping its time and
 * sent reminder times placed with `assignTimes`.
 */
export function applyPillSlots(
  slots: readonly PillSlot[],
  reminderTimes: readonly string[],
  picture: unknown,
  timesPerDay: number,
  change: PillSlotChange,
): PillSlotWrite {
  const sent = change.slots ? (normalizePillSlots(change.slots) ?? []) : null;
  const times = change.reminderTimes ? normalizeTimes(change.reminderTimes, timesPerDay) : null;
  if (picture !== 'pills')
    return {
      slots: [],
      reminderTimes: change.clearReminder
        ? []
        : (times ?? normalizeTimes(reminderTimes, timesPerDay)),
      error: sent ? pillSlotsError(picture, sent, timesPerDay) : null,
    };

  const current = assignTimes(slots, reminderTimes, timesPerDay);
  let result: PillSlot[];
  let error: PictureError | null = null;
  if (change.timesSent && sent) {
    result = sent;
    const derived = deriveReminderTimes(result, timesPerDay);
    if (change.clearReminder && derived.length)
      error = { field: 'pillSlots', message: "Can't hold times with clearReminder." };
    else if (times && times.join() !== derived.join())
      error = { field: 'reminderTimes', message: "Must be the pill slots' times." };
  } else {
    const merged = sent
      ? Array.from({ length: Math.max(sent.length, current.length) }, (_, i) =>
          slot(sent[i]?.name ?? '', sent[i]?.note ?? '', current[i]?.time),
        )
      : current;
    result = trimmed(
      change.clearReminder
        ? merged.map((s) => slot(s.name, s.note, null))
        : times
          ? assignTimes(merged, times, timesPerDay)
          : [...merged],
    );
  }
  return {
    slots: result,
    reminderTimes: deriveReminderTimes(result, timesPerDay),
    error: error ?? pillSlotsError(picture, result, timesPerDay),
  };
}
