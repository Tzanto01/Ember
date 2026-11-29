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

/** The first rule a stored picture and portion break. */
export interface PictureError {
  field: 'picture' | 'portionAmount' | 'portionUnit' | 'pillSlots';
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

/**
 * Pill box slots as stored (Core `NormalizePillSlots`): name and note trimmed, a null entry or a missing or null field
 * counted as empty, trailing slots with neither name nor note dropped. Null when the value isn't a list of slot
 * objects with string fields (the API rejects such a body as unreadable).
 */
export function normalizePillSlots(value: unknown): PillSlot[] | null {
  if (!Array.isArray(value)) return null;
  const slots: PillSlot[] = [];
  for (const entry of value as unknown[]) {
    if (entry !== null && (typeof entry !== 'object' || Array.isArray(entry))) return null;
    const fields = (entry ?? {}) as Record<string, unknown>;
    const name = slotText(fields['name']);
    const note = slotText(fields['note']);
    if (name === undefined || note === undefined) return null;
    slots.push({ name, note });
  }
  while (slots.length && !slots[slots.length - 1]!.name && !slots[slots.length - 1]!.note)
    slots.pop();
  return slots;
}

/**
 * The first rule normalized slots break (Core `ValidatePillSlots`) for a habit whose picture after the write is
 * `picture`, or null. The empty list is always valid.
 */
export function pillSlotsError(picture: unknown, slots: readonly PillSlot[]): PictureError | null {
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
  return null;
}
