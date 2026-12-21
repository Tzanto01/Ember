import { fromBase64, toBase64 } from './crypto';
import { LinkCodeError, LinkKeyError } from './types';

/**
 * Device link v1 (contract "Device link v1.49"): a new device shows `ember-link:1:<id>:<SHA-256 of its public key>` as
 * a QR code, an unlocked device scans it and answers with its own public key, and only then does the new device reveal
 * its key, which the answering device checks against the QR code. Both show the same 6-digit check code, and only after
 * both users confirm it does the journal key travel. The code and the sealing key both come from the ECDH P-256 secret
 * of the two devices (HKDF-SHA256 salted with the transcript id || new device's key || sending device's key), which the
 * server never learns; the commitment keeps a server that read the QR code from choosing a key to match a code.
 */

const qrPrefix = 'ember-link:1:';
const codeInfo = 'ember-journal-link-code-v1';
const keyInfo = 'ember-journal-link-key-v1';
const keyAad = 'ember-journal-link:v1:';
const idLength = 16;
const publicKeyLength = 65;
const commitmentLength = 32;
const curve = { name: 'ECDH', namedCurve: 'P-256' } as const;

type Bytes = Uint8Array<ArrayBuffer>;

const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

/** One device's side of a link: a non-extractable ECDH P-256 private key and its 65-byte uncompressed public key. */
export interface LinkKeyPair {
  privateKey: CryptoKey;
  publicKey: Bytes;
}

/** A parsed link QR code: the link id as the API takes it, its 16 bytes, and the commitment to the new device's key. */
export interface LinkQr {
  id: string;
  idBytes: Bytes;
  commitment: Bytes;
}

/** What both devices derive for one link: the check code to compare and the key that seals the journal key. */
export interface LinkSecrets {
  code: string;
  key: CryptoKey;
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Bytes of unpadded base64url `text` of exactly `length` bytes in its one canonical spelling; null otherwise. */
function fromBase64Url(text: string, length: number): Bytes | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  let bytes: Bytes;
  try {
    bytes = fromBase64(text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '='));
  } catch {
    return null;
  }
  return bytes.length === length && toBase64Url(bytes) === text ? bytes : null;
}

function importPublicKey(bytes: Bytes): Promise<CryptoKey> {
  if (bytes.length !== publicKeyLength || bytes[0] !== 4) return Promise.reject(new LinkCodeError());
  return crypto.subtle.importKey('raw', bytes, curve, true, []).catch(() => {
    throw new LinkCodeError();
  });
}

/** A fresh key pair for one link; the private key never leaves WebCrypto. */
export async function newLinkKeyPair(): Promise<LinkKeyPair> {
  const pair = await crypto.subtle.generateKey(curve, false, ['deriveBits']);
  return { privateKey: pair.privateKey, publicKey: new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)) };
}

/** The 16 bytes of a link id from the API; `LinkCodeError` for anything else. */
export function linkIdBytes(id: string): Bytes {
  const bytes = fromBase64Url(id, idLength);
  if (!bytes) throw new LinkCodeError();
  return bytes;
}

/** The commitment to the new device's public key that the QR code carries: its SHA-256. */
export async function linkCommitment(publicKey: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey));
}

/** The QR text the new device shows: `ember-link:1:<id>:<commitment as base64url>`. */
export function linkQrText(id: string, commitment: Bytes): string {
  linkIdBytes(id);
  return `${qrPrefix}${id}:${toBase64Url(commitment)}`;
}

/**
 * The link in a scanned QR text. Throws `LinkCodeError` unless it is exactly `ember-link:1:<id>:<commitment>` with a
 * 16-byte id and a 32-byte commitment.
 */
export function parseLinkQr(text: string): LinkQr {
  if (!text.startsWith(qrPrefix)) throw new LinkCodeError();
  const parts = text.slice(qrPrefix.length).split(':');
  if (parts.length !== 2) throw new LinkCodeError();
  const [id, hash] = parts as [string, string];
  const idBytes = fromBase64Url(id, idLength);
  const commitment = fromBase64Url(hash, commitmentLength);
  if (!idBytes || !commitment) throw new LinkCodeError();
  return { id, idBytes, commitment };
}

function decodePublicKey(text: unknown): Bytes {
  if (typeof text !== 'string') throw new LinkCodeError();
  try {
    return fromBase64(text);
  } catch {
    throw new LinkCodeError();
  }
}

/** A 65-byte public key from the API's standard base64; `LinkCodeError` unless it is a valid P-256 point. */
export async function linkPublicKey(text: unknown): Promise<Bytes> {
  const bytes = decodePublicKey(text);
  await importPublicKey(bytes);
  return bytes;
}

/**
 * The new device's public key as revealed through the API, once it matches the QR code's `commitment` (all 32 bytes
 * compared, no early exit) and is a valid P-256 point; `LinkCodeError` otherwise.
 */
export async function linkRevealedKey(text: unknown, commitment: Bytes): Promise<Bytes> {
  const bytes = decodePublicKey(text);
  const hash = await linkCommitment(bytes);
  let difference = hash.length ^ commitment.length;
  for (let i = 0; i < hash.length; i++) difference |= hash[i]! ^ (commitment[i] ?? 0);
  if (difference !== 0) throw new LinkCodeError();
  await importPublicKey(bytes);
  return bytes;
}

/**
 * The check code and sealing key of a link, the same on both devices. With shared = ECDH(own private key, peer's
 * public key) and transcript = id (16) || new device's key (65) || sending device's key (65), both are HKDF-SHA256
 * over shared salted with the transcript: the code is the first 4 bytes (info `ember-journal-link-code-v1`) as a
 * big-endian number mod 1,000,000 in 6 digits, the key an AES-GCM-256 key (info `ember-journal-link-key-v1`),
 * non-extractable. `LinkCodeError` when the peer's key isn't a valid point.
 */
export async function deriveLinkSecrets(
  privateKey: CryptoKey,
  peerKey: Bytes,
  link: { idBytes: Bytes; newDeviceKey: Bytes; senderKey: Bytes },
): Promise<LinkSecrets> {
  const peer = await importPublicKey(peerKey);
  const { idBytes, newDeviceKey, senderKey } = link;
  const transcript = new Uint8Array(idBytes.length + newDeviceKey.length + senderKey.length);
  transcript.set(idBytes);
  transcript.set(newDeviceKey, idBytes.length);
  transcript.set(senderKey, idBytes.length + newDeviceKey.length);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, privateKey, 256));
  try {
    const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits', 'deriveKey']);
    const hkdf = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: transcript, info: utf8(info) });
    const bits = new DataView(await crypto.subtle.deriveBits(hkdf(codeInfo), base, 32));
    const key = await crypto.subtle.deriveKey(hkdf(keyInfo), base, { name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    return { code: String(bits.getUint32(0) % 1_000_000).padStart(6, '0'), key };
  } finally {
    shared.fill(0);
  }
}

/** Seals the 32 raw journal key bytes for the link; the AAD binds them to the server key `keyId` (`recovery.salt`). */
export async function sealLinkKey(linkKey: CryptoKey, raw: Bytes, keyId: string): Promise<{ iv: string; ct: string }> {
  if (raw.length !== 32) throw new RangeError('A journal key has 32 bytes.');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(keyAad + keyId) }, linkKey, raw),
  );
  return { iv: toBase64(iv), ct: toBase64(ct) };
}

/**
 * The 32 raw journal key bytes from a sealed link key; the caller wipes them. Rejects with `LinkKeyError` for malformed
 * fields, another link key or `keyId`, tampering, or a plaintext that isn't 32 bytes.
 */
export async function openLinkKey(linkKey: CryptoKey, sealed: { iv: unknown; ct: unknown }, keyId: string): Promise<Bytes> {
  let raw: Bytes;
  try {
    if (typeof sealed.iv !== 'string' || typeof sealed.ct !== 'string') throw new LinkKeyError();
    const iv = fromBase64(sealed.iv);
    const ct = fromBase64(sealed.ct);
    if (iv.length !== 12 || ct.length !== 48) throw new LinkKeyError();
    raw = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: utf8(keyAad + keyId) }, linkKey, ct),
    );
  } catch {
    throw new LinkKeyError();
  }
  if (raw.length !== 32) {
    raw.fill(0);
    throw new LinkKeyError();
  }
  return raw;
}
