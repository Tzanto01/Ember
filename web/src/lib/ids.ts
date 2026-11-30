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

/** True for an old int id written as text: a positive 32-bit int, digits only, no leading zero. */
export function isLegacyId(text: string): boolean {
  return /^[1-9]\d{0,9}$/.test(text) && Number(text) <= 2_147_483_647;
}

/**
 * `id` as it is now: an old int id (a number, or its digits as text) becomes its {@link legacyId}; anything else comes
 * back unchanged.
 */
export async function currentId(kind: IdKind, id: unknown): Promise<unknown> {
  if (typeof id === 'number' && Number.isInteger(id) && id > 0) return legacyId(kind, id);
  if (typeof id === 'string' && isLegacyId(id)) return legacyId(kind, Number(id));
  return id;
}
