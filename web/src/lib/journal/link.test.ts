import { createHash, hkdfSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fromBase64, toBase64 } from './crypto';
import {
  deriveLinkSecrets,
  linkCommitment,
  linkIdBytes,
  linkPublicKey,
  linkQrText,
  linkRevealedKey,
  type LinkKeyPair,
  newLinkKeyPair,
  openLinkKey,
  parseLinkQr,
  sealLinkKey,
} from './link';
import { LinkCodeError, LinkKeyError } from './types';

const id = 'AAECAwQFBgcICQoLDA0ODw';
const idBytes = Uint8Array.from({ length: 16 }, (_, i) => i);
const keyId = toBase64(new Uint8Array(16).fill(3));
const journalKey = Uint8Array.from({ length: 32 }, (_, i) => 200 - i);

const base64Url = (bytes: Uint8Array) => toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Both sides of one link: the new device derives with the sender's key, the sender with the new device's. */
async function bothSides(newDevice: LinkKeyPair, sender: LinkKeyPair) {
  const link = { idBytes, newDeviceKey: newDevice.publicKey, senderKey: sender.publicKey };
  return {
    newDevice: await deriveLinkSecrets(newDevice.privateKey, sender.publicKey, link),
    sender: await deriveLinkSecrets(sender.privateKey, newDevice.publicKey, link),
  };
}

describe('device link crypto', () => {
  it('makes a key pair whose private key stays inside WebCrypto and whose public key is an uncompressed point', async () => {
    const pair = await newLinkKeyPair();

    expect(pair.privateKey.extractable).toBe(false);
    expect(pair.publicKey).toHaveLength(65);
    expect(pair.publicKey[0]).toBe(4);
  });

  it('gives both devices the same check code and a key that carries the journal key across', async () => {
    const { newDevice, sender } = await bothSides(await newLinkKeyPair(), await newLinkKeyPair());

    expect(newDevice.code).toMatch(/^\d{6}$/);
    expect(sender.code).toBe(newDevice.code);
    const sealed = await sealLinkKey(sender.key, journalKey.slice(), keyId);
    expect(fromBase64(sealed.iv)).toHaveLength(12);
    expect(fromBase64(sealed.ct)).toHaveLength(48);
    expect(await openLinkKey(newDevice.key, sealed, keyId)).toEqual(journalKey);
  });

  it('derives the check code as HKDF-SHA256 over the ECDH secret, salted with the transcript', async () => {
    const newDevice = await newLinkKeyPair();
    const sender = await newLinkKeyPair();
    const peer = await crypto.subtle.importKey('raw', sender.publicKey, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, newDevice.privateKey, 256));
    const transcript = Buffer.concat([idBytes, newDevice.publicKey, sender.publicKey]);
    const bits = Buffer.from(hkdfSync('sha256', shared, transcript, 'ember-journal-link-code-v1', 4));
    const expected = String(bits.readUInt32BE(0) % 1_000_000).padStart(6, '0');

    const { newDevice: derived } = await bothSides(newDevice, sender);

    expect(derived.code).toBe(expected);
  });

  it('shows another code and derives another key when a different device answers', async () => {
    const newDevice = await newLinkKeyPair();
    const real = await bothSides(newDevice, await newLinkKeyPair());
    const other = await bothSides(newDevice, await newLinkKeyPair());

    expect(other.sender.code).not.toBe(real.newDevice.code);
    const sealed = await sealLinkKey(other.sender.key, journalKey.slice(), keyId);
    await expect(openLinkKey(real.newDevice.key, sealed, keyId)).rejects.toBeInstanceOf(LinkKeyError);
  });

  it('opens the journal key only for the same server key and untouched fields', async () => {
    const { newDevice, sender } = await bothSides(await newLinkKeyPair(), await newLinkKeyPair());
    const sealed = await sealLinkKey(sender.key, journalKey.slice(), keyId);
    const flip = (text: string) => {
      const bytes = fromBase64(text);
      bytes[0]! ^= 1;
      return toBase64(bytes);
    };

    await expect(openLinkKey(newDevice.key, sealed, toBase64(new Uint8Array(16).fill(4)))).rejects.toBeInstanceOf(LinkKeyError);
    await expect(openLinkKey(newDevice.key, { ...sealed, ct: flip(sealed.ct) }, keyId)).rejects.toBeInstanceOf(LinkKeyError);
    await expect(openLinkKey(newDevice.key, { ...sealed, iv: flip(sealed.iv) }, keyId)).rejects.toBeInstanceOf(LinkKeyError);
    await expect(openLinkKey(newDevice.key, { ...sealed, ct: null }, keyId)).rejects.toBeInstanceOf(LinkKeyError);
    await expect(openLinkKey(newDevice.key, { ...sealed, iv: 'not base64!' }, keyId)).rejects.toBeInstanceOf(LinkKeyError);
  });

  it('puts the SHA-256 of the public key in the QR text, never the key, and reads back id and commitment', async () => {
    const pair = await newLinkKeyPair();
    const commitment = new Uint8Array(createHash('sha256').update(pair.publicKey).digest());

    const text = linkQrText(id, await linkCommitment(pair.publicKey));

    expect(text).toBe(`ember-link:1:${id}:${base64Url(commitment)}`);
    expect(text).not.toContain(base64Url(pair.publicKey).slice(0, 20));
    expect(parseLinkQr(text)).toEqual({ id, idBytes, commitment });
    expect(linkIdBytes(id)).toEqual(idBytes);
  });

  it('rejects any scanned text that is not exactly a v1 link with a 16-byte id and a 32-byte commitment', () => {
    const hash = base64Url(new Uint8Array(32).fill(5));
    const texts = [
      `ember-link:2:${id}:${hash}`,
      `https://ember.test/link:1:${id}:${hash}`,
      `ember-link:1:${id}:${hash}:extra`,
      `ember-link:1:${id}`,
      `ember-link:1:${base64Url(new Uint8Array(15))}:${hash}`,
      `ember-link:1:${id}==:${hash}`,
      `ember-link:1:AAECAwQFBgcICQoLDA0ODx:${hash}`,
      `ember-link:1:${id}:${base64Url(new Uint8Array(31).fill(5))}`,
      `ember-link:1:${id}:${base64Url(new Uint8Array(65).fill(4))}`,
      `ember-link:1:${id}:${toBase64(new Uint8Array(32).fill(5))}`,
      ` ember-link:1:${id}:${hash}`,
    ];

    for (const text of texts) expect(() => parseLinkQr(text), text).toThrow(LinkCodeError);
    expect(() => linkIdBytes('short')).toThrow(LinkCodeError);
  });

  it("accepts the new device's revealed key only when it matches the QR code's commitment and is a valid point", async () => {
    const pair = await newLinkKeyPair();
    const other = await newLinkKeyPair();
    const commitment = await linkCommitment(pair.publicKey);
    const offCurve = Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : 1));

    expect(await linkRevealedKey(toBase64(pair.publicKey), commitment)).toEqual(pair.publicKey);
    await expect(linkRevealedKey(toBase64(other.publicKey), commitment)).rejects.toBeInstanceOf(LinkCodeError);
    await expect(linkRevealedKey(toBase64(offCurve), await linkCommitment(offCurve))).rejects.toBeInstanceOf(LinkCodeError);
    await expect(linkRevealedKey(null, commitment)).rejects.toBeInstanceOf(LinkCodeError);
  });

  it("rejects an answering device's key that is not a valid point", async () => {
    const pair = await newLinkKeyPair();

    expect(await linkPublicKey(toBase64(pair.publicKey))).toEqual(pair.publicKey);
    await expect(linkPublicKey(toBase64(pair.publicKey.slice(0, 64)))).rejects.toBeInstanceOf(LinkCodeError);
    await expect(linkPublicKey(toBase64(new Uint8Array(65).fill(4)))).rejects.toBeInstanceOf(LinkCodeError);
    await expect(linkPublicKey(42)).rejects.toBeInstanceOf(LinkCodeError);
  });
});
