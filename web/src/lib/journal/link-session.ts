import type { ApiClient } from '../api-client';
import type { JournalLink } from '../models';
import { asApiError } from '../problem';
import { toBase64 } from './crypto';
import {
  deriveLinkSecrets,
  linkCommitment,
  linkIdBytes,
  type LinkKeyPair,
  linkPublicKey,
  type LinkQr,
  linkQrText,
  linkRevealedKey,
  type LinkSecrets,
  newLinkKeyPair,
  openLinkKey,
  parseLinkQr,
  sealLinkKey,
} from './link';
import {
  JournalLockedError,
  LinkCodeError,
  LinkGoneError,
  type LinkReceiver,
  type LinkSender,
  type LinkStatus,
  LinkTakenError,
} from './types';

type Bytes = Uint8Array<ArrayBuffer>;

/** The device link endpoints (contract "Device link v1.49"). */
export type LinkApi = Pick<
  ApiClient,
  'createJournalLink' | 'getJournalLink' | 'offerJournalLink' | 'revealJournalLink' | 'sendJournalLinkKey' | 'deleteJournalLink'
>;

/** What the journal gives the new device's side of a link. */
export interface LinkReceiverPort {
  readonly api: LinkApi;
  /** The id of the server's current journal key (`recovery.salt`); null once Private mode is off (404). */
  currentKeyId(): Promise<string | null>;
  /**
   * Imports `raw` as the journal key and keeps it as an unlock does (the caller wipes `raw`). Rejects without keeping
   * anything with `LinkGoneError` once `wanted()` is false, `JournalLockedError` when the session changed since the
   * link started.
   */
  keep(raw: Bytes, keyId: string, remember: boolean, wanted: () => boolean): Promise<void>;
}

/** What the journal gives the sending device's side of a link. */
export interface LinkSenderPort {
  readonly api: LinkApi;
  /** The raw key bytes and their `keyId` this device can send now; `LinkUnavailableError` otherwise. */
  heldKey(): { keyId: string; bytes: Bytes };
}

const isGone = (error: unknown): boolean => asApiError(error).status === 404;

/** A device link request's 404 as `LinkGoneError` and 409 as `LinkTakenError`; anything else unchanged. */
function linkError(error: unknown): unknown {
  const status = asApiError(error).status;
  return status === 404 ? new LinkGoneError() : status === 409 ? new LinkTakenError() : error;
}

/**
 * The new device's side of a device link. Invariants: the first valid answer is pinned before this device reveals its
 * key and fixes the check code for good; a changed answer (even after a failed reveal) or a revealed key that isn't
 * this device's ends the link; once ended (here, or a 404) it stays ended; nothing is kept before `accept` reads the
 * sealed key afresh and it opens.
 */
export class LinkReceiverSession implements LinkReceiver {
  private readonly idBytes: Bytes;
  private readonly ownKey: string;
  /** The first valid answer, pinned before this device reveals its key. */
  private pinned: { offer: string; senderKey: Bytes } | null = null;
  private answer: LinkSecrets | null = null;
  private ended = false;
  private accepting: Promise<'unlocked' | 'waiting'> | null = null;

  private constructor(
    private readonly port: LinkReceiverPort,
    private readonly id: string,
    private readonly pair: LinkKeyPair,
    readonly qrText: string,
    readonly expiresAt: string,
  ) {
    this.idBytes = linkIdBytes(id);
    this.ownKey = toBase64(pair.publicKey);
  }

  /** Creates the link (`POST /api/me/journal-link`) with a fresh key pair. */
  static async start(port: LinkReceiverPort): Promise<LinkReceiverSession> {
    const pair = await newLinkKeyPair();
    const { id, expiresAt } = await port.api.createJournalLink();
    const qrText = linkQrText(id, await linkCommitment(pair.publicKey));
    return new LinkReceiverSession(port, id, pair, qrText, expiresAt);
  }

  async status(): Promise<LinkStatus> {
    const link = this.ended ? null : await this.read();
    if (!link) return { state: 'gone' };
    const secrets = await this.answered(link);
    if (secrets) return { state: 'code', code: secrets.code };
    return this.ended ? { state: 'gone' } : { state: 'waiting' };
  }

  accept(remember: boolean): Promise<'unlocked' | 'waiting'> {
    this.accepting ??= this.take(remember).finally(() => (this.accepting = null));
    return this.accepting;
  }

  async cancel(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    await this.port.api.deleteJournalLink(this.id).catch(() => undefined);
  }

  /** The link as the server has it now; null once it is gone (404). */
  private async read(): Promise<JournalLink | null> {
    try {
      return await this.port.api.getJournalLink(this.id);
    } catch (error) {
      if (!isGone(error)) throw error;
      this.ended = true;
      return null;
    }
  }

  /**
   * Reveals this device's public key once a device answered (`POST .../reveal`). True when it is revealed, false once
   * the link is gone; `LinkCodeError` when the link holds another key.
   */
  private async reveal(link: JournalLink): Promise<boolean> {
    if (link.reveal) {
      if (link.reveal.publicKey === this.ownKey) return true;
      throw new LinkCodeError();
    }
    try {
      await this.port.api.revealJournalLink(this.id, { publicKey: this.ownKey });
      return true;
    } catch (error) {
      if (isGone(error)) {
        this.ended = true;
        return false;
      }
      if (asApiError(error).status !== 409) throw error;
    }
    const again = await this.read();
    if (!again) return false;
    if (again.reveal?.publicKey !== this.ownKey) throw new LinkCodeError();
    return true;
  }

  /** The secrets for the device that answered, once this device revealed its key; see the class invariants. */
  private async answered(link: JournalLink): Promise<LinkSecrets | null> {
    const offer = link.offer?.publicKey ?? null;
    const changed = this.pinned !== null && offer !== this.pinned.offer;
    if (changed || (this.answer && link.reveal?.publicKey !== this.ownKey)) {
      await this.cancel();
      throw new LinkCodeError();
    }
    if (this.answer) return this.answer;
    if (offer === null) return null;
    try {
      this.pinned ??= { offer, senderKey: await linkPublicKey(offer) };
      if (!(await this.reveal(link))) return null;
      const senderKey = this.pinned.senderKey;
      this.answer = await deriveLinkSecrets(this.pair.privateKey, senderKey, {
        idBytes: this.idBytes,
        newDeviceKey: this.pair.publicKey,
        senderKey,
      });
      return this.answer;
    } catch (error) {
      if (error instanceof LinkCodeError) await this.cancel();
      throw error;
    }
  }

  private async take(remember: boolean): Promise<'unlocked' | 'waiting'> {
    if (this.ended) throw new LinkGoneError();
    if (!this.answer) throw new Error('No check code to confirm yet.');
    const link = await this.read();
    if (!link) throw new LinkGoneError();
    const { key: linkKey } = (await this.answered(link))!;
    if (!link.key) return 'waiting';
    const keyId = await this.port.currentKeyId();
    if (keyId === null) {
      await this.cancel();
      throw new JournalLockedError();
    }
    let raw: Bytes | null = null;
    try {
      raw = await openLinkKey(linkKey, link.key, keyId);
      await this.port.keep(raw, keyId, remember, () => !this.ended);
    } finally {
      raw?.fill(0);
      await this.cancel();
    }
    return 'unlocked';
  }
}

/**
 * The sending device's side of a device link. Invariants: the first revealed key that matches the QR code's
 * commitment fixes the check code for good, and a mismatched or changed reveal ends the link without sending; the key
 * goes out once, only on `confirm` after a code (a 409 on a link that already holds a key means an earlier send
 * landed); once ended (here, or a 404) it stays ended.
 */
export class LinkSenderSession implements LinkSender {
  private answer: (LinkSecrets & { reveal: string }) | null = null;
  private ended = false;
  private sent = false;

  private constructor(
    private readonly port: LinkSenderPort,
    private readonly qr: LinkQr,
    private readonly pair: LinkKeyPair,
    readonly expiresAt: string,
  ) {}

  /** Answers the link in `qrText` (`POST .../offer`) with a fresh key pair. */
  static async start(port: LinkSenderPort, qrText: string): Promise<LinkSenderSession> {
    const qr = parseLinkQr(qrText);
    const pair = await newLinkKeyPair();
    const { expiresAt } = await port.api
      .offerJournalLink(qr.id, { publicKey: toBase64(pair.publicKey) })
      .catch((error: unknown) => Promise.reject(linkError(error)));
    return new LinkSenderSession(port, qr, pair, expiresAt);
  }

  async status(): Promise<LinkStatus> {
    if (this.ended) return { state: 'gone' };
    let link: JournalLink;
    try {
      link = await this.port.api.getJournalLink(this.qr.id);
    } catch (error) {
      if (!isGone(error)) throw error;
      this.ended = true;
      return { state: 'gone' };
    }
    const secrets = await this.revealed(link);
    return secrets ? { state: 'code', code: secrets.code } : { state: 'waiting' };
  }

  async confirm(): Promise<void> {
    if (this.ended) throw new LinkGoneError();
    if (!this.answer) throw new Error('No check code to confirm yet.');
    if (this.sent) return;
    const held = this.port.heldKey();
    const sealed = await sealLinkKey(this.answer.key, held.bytes, held.keyId);
    try {
      await this.port.api.sendJournalLinkKey(this.qr.id, sealed);
    } catch (error) {
      if (isGone(error)) this.ended = true;
      if (asApiError(error).status !== 409 || !(await this.keyPosted())) throw linkError(error);
    }
    this.sent = true;
  }

  /** Whether the link already holds a sealed key: an earlier send landed though its answer was lost. */
  private async keyPosted(): Promise<boolean> {
    try {
      return !!(await this.port.api.getJournalLink(this.qr.id)).key;
    } catch (error) {
      if (!isGone(error)) throw error;
      this.ended = true;
      throw new LinkGoneError();
    }
  }

  async cancel(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    await this.port.api.deleteJournalLink(this.qr.id).catch(() => undefined);
  }

  /** The secrets once the new device revealed the key its QR code committed to; see the class invariants. */
  private async revealed(link: JournalLink): Promise<LinkSecrets | null> {
    const reveal = link.reveal?.publicKey ?? null;
    if (this.answer) {
      if (reveal === this.answer.reveal) return this.answer;
      await this.cancel();
      throw new LinkCodeError();
    }
    if (reveal === null) return null;
    try {
      const newDeviceKey = await linkRevealedKey(reveal, this.qr.commitment);
      const secrets = await deriveLinkSecrets(this.pair.privateKey, newDeviceKey, {
        idBytes: this.qr.idBytes,
        newDeviceKey,
        senderKey: this.pair.publicKey,
      });
      this.answer = { ...secrets, reveal };
      return this.answer;
    } catch (error) {
      await this.cancel();
      throw error;
    }
  }
}
