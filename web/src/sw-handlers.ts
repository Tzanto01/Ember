import { safeReturnUrl } from './lib/return-url';

/** Title shown when a push payload is missing or malformed: a push must always show a notification. */
export const fallbackTitle = 'Ember';

/**
 * The texts the worker writes itself, per language; the page keeps its language in the `ember-language` cache
 * (`lib/startup.ts`). The worker can't load the app's locale files.
 */
export const workerCopy = {
  en: { nudge: 'A gentle nudge from Ember', logged: 'Logged. Nice work. ✅' },
  de: { nudge: 'Ein sanfter Stupser von Ember', logged: 'Eingetragen. Schön gemacht. ✅' },
} as const;

/** The body of the notification shown after "Done" logged the check-in; names no habit. */
export const loggedBody = workerCopy.en.logged;

/** The worker's texts in the language the page last stored, English when none is stored or the cache fails. */
export async function workerTexts(): Promise<(typeof workerCopy)['en' | 'de']> {
  try {
    const stored = await (await caches.match('/language', { cacheName: 'ember-language' }))?.text();
    return stored === 'de' ? workerCopy.de : workerCopy.en;
  } catch {
    return workerCopy.en;
  }
}

/** A notification button; the DOM typings no longer declare `NotificationOptions.actions`. */
interface Action {
  action: string;
  title: string;
}

interface PushPayload {
  notification?: { title?: unknown; body?: unknown; actions?: unknown; data?: unknown; tag?: unknown } | null;
  clear?: { tag?: unknown } | null;
}

/**
 * Shows the notification for a push. Reads the bot's payload (contract v1.3, web push; v1.9 "Done"; v1.14 tag)
 * `{"notification":{"title","body","actions"?,"tag"?,"data":{"onActionClick":{"default":{"operation","url"}},"doneToken"?}}}`,
 * passes `data` through for the click, shows the well-formed `actions` and, with a `tag`, replaces the notification
 * under that tag and alerts again (`renotify`). Always shows one, with the title "Ember" when the payload is missing or
 * malformed. A v1.14 clear payload `{"clear":{"tag"}}` shows a silent notification under that tag (the payload's body,
 * "Logged" when it has none), then closes every notification with it, so the reminder goes away and nothing stays.
 */
export async function handlePush(
  data: { json(): unknown } | null,
  registration: Pick<ServiceWorkerRegistration, 'showNotification' | 'getNotifications'>,
): Promise<void> {
  let payload: PushPayload | null = null;
  try {
    const parsed = data?.json() as PushPayload | null | undefined;
    if (parsed && typeof parsed === 'object') payload = parsed;
  } catch {
    payload = null;
  }
  const clearTag = typeof payload?.clear === 'object' ? payload.clear?.tag : undefined;
  if (typeof clearTag === 'string' && clearTag) {
    const clearBody = typeof payload?.notification === 'object' ? payload.notification?.body : undefined;
    const body = typeof clearBody === 'string' && clearBody ? clearBody : (await workerTexts()).logged;
    await registration.showNotification(fallbackTitle, { tag: clearTag, body, silent: true });
    for (const shown of await registration.getNotifications({ tag: clearTag })) shown.close();
    return;
  }
  const notification = typeof payload?.notification === 'object' ? payload.notification : null;
  const title = notification?.title;
  const body = notification?.body;
  const tag = notification?.tag;
  const options: NotificationOptions = {
    body: typeof body === 'string' && body ? body : (await workerTexts()).nudge,
  };
  if (notification?.data !== undefined) options.data = notification.data;
  const actions = Array.isArray(notification?.actions)
    ? notification.actions.filter(
        (a: { action?: unknown; title?: unknown } | null | undefined): a is Action => typeof a?.action === 'string' && typeof a?.title === 'string',
      )
    : [];
  if (actions.length) (options as NotificationOptions & { actions: Action[] }).actions = actions;
  if (typeof tag === 'string' && tag) {
    options.tag = tag;
    (options as NotificationOptions & { renotify: boolean }).renotify = true;
  }
  return registration.showNotification(
    typeof title === 'string' && title ? title : fallbackTitle,
    options,
  );
}

/** The click target: the payload's `onActionClick.default.url` when it is a same-origin relative path, else `/today`. */
export function clickTarget(data: unknown): string {
  const url = (data as { onActionClick?: { default?: { url?: unknown } } } | null | undefined)
    ?.onActionClick?.default?.url;
  return safeReturnUrl(typeof url === 'string' ? url : null);
}

/**
 * Handles a notification click: closes it, then focuses an open window of this origin (navigating it to the target
 * when it shows another page) or opens a new window on the target.
 */
export async function handleNotificationClick(
  notification: Pick<Notification, 'close' | 'data'>,
  clients: Pick<Clients, 'matchAll' | 'openWindow'>,
  origin: string,
): Promise<void> {
  notification.close();
  const target = clickTarget(notification.data);
  const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = windows.find((c) => new URL(c.url).origin === origin);
  if (!client) {
    await clients.openWindow(target);
    return;
  }
  try {
    const focused = await client.focus();
    const shown = new URL(focused.url);
    if (shown.pathname + shown.search !== target) await focused.navigate(new URL(target, origin).href);
  } catch {
    await clients.openWindow(target);
  }
}

/**
 * Handles the "Done" action: closes the notification and posts its one-time `doneToken` to `/api/reminders/done`
 * without cookies. On success shows a short confirmation; without a token, or when the request fails, it opens the
 * app like a click ({@link handleNotificationClick}).
 */
export async function handleDoneAction(
  notification: Pick<Notification, 'close' | 'data'>,
  registration: Pick<ServiceWorkerRegistration, 'showNotification'>,
  clients: Pick<Clients, 'matchAll' | 'openWindow'>,
  origin: string,
  post: typeof fetch = fetch,
): Promise<void> {
  notification.close();
  const token = (notification.data as { doneToken?: unknown } | null | undefined)?.doneToken;
  if (typeof token === 'string' && token) {
    const response = await post('/api/reminders/done', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      credentials: 'omit',
    }).catch(() => null);
    if (response?.ok) {
      await registration.showNotification(fallbackTitle, { body: (await workerTexts()).logged });
      return;
    }
  }
  await handleNotificationClick(notification, clients, origin);
}

/**
 * The API wire format this build speaks: 2 is UUID ids (contract v1.34), 3 monthly and every-few-weeks habits (v1.44), which
 * older bundles read as daily or plain weekly ones; workers before 2 stored none, which counts as 1.
 * A worker that finds a lower one stored takes over without the update prompt and reloads every window, so no page keeps
 * running a bundle the API no longer understands. Bump it only for a release that breaks old bundles against the new API;
 * every other release keeps the prompt.
 */
export const WIRE_VERSION = 3;

const wireCache = 'ember-wire';
const wireKey = '/wire-version';

/** The wire version the worker before this one stored, 1 when none is stored or it can't be read. */
export async function storedWireVersion(storage: Pick<CacheStorage, 'match'>): Promise<number> {
  try {
    const stored = Number(await (await storage.match(wireKey, { cacheName: wireCache }))?.text());
    return Number.isInteger(stored) && stored > 0 ? stored : 1;
  } catch {
    return 1;
  }
}

async function storeWireVersion(storage: Pick<CacheStorage, 'open'>): Promise<void> {
  await (await storage.open(wireCache)).put(wireKey, new Response(String(WIRE_VERSION)));
}

/**
 * On install. With no active worker there is no older page to replace, so this worker only records {@link WIRE_VERSION}.
 * Otherwise, when the active worker's stored wire version is lower, this one skips waiting; else it waits for the prompt.
 */
export async function handleInstall(
  worker: Pick<ServiceWorkerGlobalScope, 'skipWaiting'> & { registration: Pick<ServiceWorkerRegistration, 'active'> },
  storage: Pick<CacheStorage, 'match' | 'open'>,
): Promise<void> {
  if (!worker.registration.active) await storeWireVersion(storage).catch(() => undefined);
  else if ((await storedWireVersion(storage)) < WIRE_VERSION) await worker.skipWaiting();
}

/**
 * On activate. When the stored wire version is lower than {@link WIRE_VERSION}, takes control of every open window and
 * reloads each one into this build; then records this build's version. The reloads aren't awaited: their requests wait for
 * this activation to finish, so by then the precache holds this build's files and has dropped only the old build's.
 */
export async function handleActivate(
  clients: Pick<Clients, 'claim' | 'matchAll'>,
  storage: Pick<CacheStorage, 'match' | 'open'>,
): Promise<void> {
  if ((await storedWireVersion(storage)) < WIRE_VERSION) {
    await clients.claim();
    for (const client of await clients.matchAll({ type: 'window' })) void client.navigate(client.url).catch(() => undefined);
  }
  await storeWireVersion(storage).catch(() => undefined);
}

/** Handles a page's message: `{ type: 'SKIP_WAITING' }` (sent by the update prompt's Reload) activates this worker. */
export function handleMessage(data: unknown, worker: Pick<ServiceWorkerGlobalScope, 'skipWaiting'>): Promise<void> {
  return (data as { type?: unknown } | null)?.type === 'SKIP_WAITING' ? worker.skipWaiting() : Promise.resolve();
}
