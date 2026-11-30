import { currentId, type IdKind, isLegacyId } from '../ids';
import type { LocalStore } from './store';

/**
 * Resolves an id handed over from before API v1.34 (an Android widget tap or notification, a link, a queued edit) that
 * may still be an old int, for the user it belongs to; `userId` undefined means the no-account user. Anything that is
 * not an old int comes back unchanged.
 */
export type HandOverIds = (kind: IdKind, id: unknown, userId?: string) => Promise<unknown>;

/** Every old int takes its derived {@link legacyId}: for a device without a no-account store. */
export const derivedIds: HandOverIds = (kind, id) => currentId(kind, id);

/**
 * The no-account user's old ints (`userId` the store profile's, or undefined) resolve through the store's
 * `profile.legacyIds` and stay as they are when it has no entry, since a derived id would point nowhere; every other
 * user's take the derived {@link legacyId}.
 */
export function storedIds(store: LocalStore): HandOverIds {
  return async (kind, id, userId) => {
    const text = typeof id === 'number' ? String(id) : id;
    if (typeof text !== 'string' || !isLegacyId(text)) return id;
    const profile = (await store.load().catch(() => null))?.profile;
    if (userId !== undefined && userId !== profile?.userId) return currentId(kind, id);
    return profile?.legacyIds?.[kind][text] ?? id;
  };
}
