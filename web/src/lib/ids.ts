/**
 * Record ids (API v1.34): habits, routines and moods have lowercase dashed UUIDs. New records get a {@link uuidv7} made
 * here; records that had an int id before get {@link legacyId}, derived the same way on the server
 * (`docs/contracts/fixtures/legacy-ids-v1.json`).
 */

/** The kinds of record whose old int ids have a derived {@link legacyId}. */
export type IdKind = 'habit' | 'routine' | 'mood';

const hex = (bytes: Uint8Array): string => {
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

let last = new Uint8Array(16);

/** A new UUIDv7, greater than every id made before on this page, so records made in one go keep their order. */
export function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const ms = Date.now();
  for (let i = 0; i < 6; i++) bytes[i] = Math.floor(ms / 2 ** (40 - 8 * i)) % 256;
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  if (hex(bytes) <= hex(last)) {
    bytes.set(last);
    for (let i = 15; i > 8; i--) if ((bytes[i] = (bytes[i]! + 1) & 0xff) !== 0) break;
  }
  last = bytes;
  return hex(bytes);
}

/**
 * The UUID of the record of `kind` that had int id `n` before API v1.34: the first 16 bytes of
 * SHA-256(`ember-legacy:{kind}:{n}`) with version 8 and the RFC 9562 variant.
 */
export async function legacyId(kind: IdKind, n: number): Promise<string> {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ember-legacy:${kind}:${n}`),
  );
  const bytes = new Uint8Array(hash, 0, 16).slice();
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return hex(bytes);
}

/** Orders record ids by ordinal string comparison, the way the server breaks ties between records. */
export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True for a record id as the API writes it: a lowercase UUID with dashes. */
export function isRecordId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  );
}

/** True for a UUIDv7 with the RFC 9562 variant, the only id a creator may choose for a new record. */
export function isNewId(value: unknown): value is string {
  return isRecordId(value) && value[14] === '7' && '89ab'.includes(value[19]!);
}

/** True for an old int id written as text: a positive 32-bit int, digits only, no leading zero. */
export function isLegacyId(text: string): boolean {
  return /^[1-9]\d{0,9}$/.test(text) && Number(text) <= 2_147_483_647;
}

/**
 * `id` as it is now: an old int id (a number, or its digits as text) becomes its {@link legacyId}; anything else comes
 * back unchanged.
 */
export async function currentId(kind: IdKind, id: unknown): Promise<unknown> {
  const text = typeof id === 'number' ? String(id) : id;
  return typeof text === 'string' && isLegacyId(text) ? legacyId(kind, Number(text)) : id;
}

/**
 * `mood` as it is now: `custom:<digits>` from before v1.34 (kept inside an encrypted day note the server can't rewrite)
 * becomes `custom:<legacyId('mood', n)>`; anything else comes back unchanged.
 */
export async function currentMood<T extends string | null>(mood: T): Promise<T> {
  const digits = mood?.startsWith('custom:') ? mood.slice(7) : null;
  return digits !== null && isLegacyId(digits) ? (`custom:${await legacyId('mood', Number(digits))}` as T) : mood;
}
