import { deviceToday } from '@/lib/guards';
import { dayClock } from '@/lib/local-date';
import type { Me } from '@/lib/models';
import { auth } from '@/lib/services';

const maxAgeMs = 5 * 60_000;
let seen: { me: Me; at: number } | null = null;

/**
 * Loads `me` again only when it isn't loaded yet, its `localToday` is no longer the user's day, or it was
 * first seen here more than five minutes ago, so changes from other devices show up.
 */
export function loadFreshMe(): Promise<Me | null> {
  const me = auth.me.get();
  if (me && seen?.me !== me) seen = { me, at: Date.now() };
  const stale = !me || me.localToday !== deviceToday(dayClock(me)) || Date.now() - (seen?.at ?? 0) > maxAgeMs;
  return auth.loadMe(stale);
}
