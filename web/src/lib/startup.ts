import { registerSW } from 'virtual:pwa-register';
import { migrateDevice } from './device-migration';
import { type CachedHabits, type DeviceStore, withDayEdit } from './device-store';
import { env } from './env';
import { deviceToday, forgetUnreachable, rememberMe } from './guards';
import type { OfflineCache } from './http';
import { type AnyHabit, isLetGo, type Me, type Routine } from './models';
import { listenForMoment, takeMomentLaunch } from './native/moment-launch';
import { startResumeMark } from './native/resume-mark';
import { capacitorWidget } from './native/widget';
import { applyLanguage, currentLanguage, deviceLanguage, heldLanguage, isLanguage, type Language, onLanguageChange, rememberDeviceLanguage } from './i18n';
import { dayClock } from './local-date';
import { navigate } from './navigation';
import { refreshNoticesUnreachable, startNotices } from './notices';
import { auth, deviceStore, deviceSync, habitTimer, http, localMode, localStore, push } from './services';
import { Store } from './store';
import {
  applyCalm,
  calmMode,
  colorScheme,
  colorSchemeApplied,
  currentTheme,
  gentleMotion,
  themeApplied,
} from './theme';

const preloadReloadKey = 'ember.preloadReload';

/** Set when a new version of the app is installed and waiting; calling it activates that version and reloads. */
export const updateReady = new Store<(() => void) | null>(null);

/**
 * The habit list (`GET /api/habits`) and routines (`GET /api/routines`) kept per user in the device store for `me` (null
 * keeps and serves nothing), served offline only while the habit list's days are still today on this device, so a list
 * from another day never shows as current; the habits come with the user's queued edits applied. A save that lands after
 * `me` changed is deleted again. Routines are stored only with a habit list: routines that arrive before the first habit
 * list of a sign-in are held in memory until that list is saved. Routines are saved only when something loads them, so
 * the cached routines can trail the habit list by one change.
 */
export function habitsCache(
  store: Pick<DeviceStore, 'habits' | 'saveHabits' | 'saveRoutines' | 'deleteHabits' | 'edits'>,
  me: () => Me | null,
): OfflineCache {
  let kept: { userId: string; routines: Routine[] } | null = null;
  const settle = (user: Me, saved: Promise<void>) =>
    void saved
      .then(() => (me()?.id === user.id ? undefined : store.deleteHabits(user.id)))
      .catch(() => undefined);
  const usable = (cached: CachedHabits | null, user: Me): cached is CachedHabits => {
    const today = deviceToday(dayClock(user));
    return !!cached && !!today && !cached.habits.some((habit) => habit.today.date !== today);
  };
  return {
    save(url, body) {
      const user = me();
      if (!user || !Array.isArray(body)) return;
      if (url === '/api/routines') {
        kept = { userId: user.id, routines: body as Routine[] };
        settle(user, store.saveRoutines(user.id, kept.routines));
      } else if (url === '/api/habits') {
        const routines = kept?.userId === user.id ? kept.routines : undefined;
        kept = null;
        settle(user, store.saveHabits({ userId: user.id, habits: body as AnyHabit[], routines }));
      }
    },
    async load(url) {
      const user = me();
      if ((url !== '/api/habits' && url !== '/api/routines') || !user) return undefined;
      const cached = await store.habits(user.id);
      if (!usable(cached, user)) return undefined;
      if (url === '/api/routines') return cached.routines;
      const queued = await store.edits(user.id).catch(() => []);
      return cached.habits.map((habit) =>
        isLetGo(habit) ? habit : queued.reduce((current, edit) => withDayEdit(current, edit), habit),
      );
    },
  };
}

/** The signed-in user when they chose to stay signed in on this device ({@link AuthService.staySignedIn}), else null. */
function keptUser(): Me | null {
  const me = auth.me.get();
  return me && auth.staySignedIn.get() === me.id ? me : null;
}

/**
 * Tells the waiting service worker to take over, then reloads this page once it has (or after 3 seconds at most), so the
 * page also reloads when it was never controlled by the old worker and gets no `controllerchange` of its own.
 */
export async function activateUpdate(skipWaiting: () => Promise<void>, reload = () => location.reload()): Promise<void> {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    reload();
  };
  navigator.serviceWorker?.addEventListener('controllerchange', once, { once: true });
  setTimeout(once, 3000);
  await skipWaiting().catch(() => undefined);
}

/**
 * Moves a web build the server no longer answers (`Http.updateRequired`) to the current one: activates the version waiting
 * in {@link updateReady}, else has the browser look for a new service worker and activates it once it waits, else reloads.
 */
export async function reloadIntoCurrentBuild(reload = () => location.reload()): Promise<void> {
  const ready = updateReady.get();
  if (ready) {
    ready();
    return;
  }
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  await registration?.update().catch(() => undefined);
  const waiting = registration?.waiting;
  if (waiting) await activateUpdate(async () => waiting.postMessage({ type: 'SKIP_WAITING' }), reload);
  else reload();
}

function registerServiceWorker(): void {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh: () => updateReady.set(() => void activateUpdate(() => updateSW(true))),
    onRegisteredSW: (_url, registration) => {
      if (!registration) return;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void registration.update().catch(() => undefined);
      });
    },
  });
}

/** The cache the service worker reads the app's language from (`sw-handlers.ts`). */
export const languageCache = 'ember-language';

/** Tells the Android plugin (missing on older native builds) and the service worker which language the app shows. */
function shareLanguage(language: Language): void {
  if (env.native) {
    void capacitorWidget()
      .then(({ EmberWidget }) => EmberWidget.setLanguage?.({ language }))
      .catch(() => undefined);
    return;
  }
  if (typeof caches === 'undefined') return;
  void caches
    .open(languageCache)
    .then((cache) => cache.put('/language', new Response(language)))
    .catch(() => undefined);
}

/**
 * Shows the account's language when signed in (`Me.language`, also remembered on the device for pages that don't load the
 * account), else the device's, and follows every change of `me`. A change rebuilds the phone's reminders so their texts follow.
 */
function followLanguage(): void {
  const show = () => {
    const account = auth.me.get()?.language;
    if (isLanguage(account) && !heldLanguage() && localMode.mode.get() !== 'local') rememberDeviceLanguage(account);
    applyLanguage(heldLanguage() ?? (isLanguage(account) ? account : deviceLanguage()));
  };
  auth.me.subscribe(show);
  show();
  shareLanguage(currentLanguage());
  onLanguageChange((language) => {
    shareLanguage(language);
    if (env.native) deviceSync.rebuildReminders();
  });
}

/**
 * Android app only: tells the widget the theme, colour scheme and motion (gentle motion on and calm mode off) now and
 * after every change of one of them.
 */
export function followWidgetStyle(native = env.native, widget = capacitorWidget): void {
  if (!native) return;
  let sent = '';
  let wanted = '';
  const share = () => {
    const style = { theme: currentTheme(), motion: gentleMotion.get() && !calmMode.get(), colorScheme: colorScheme() };
    const key = JSON.stringify(style);
    if (key === sent) return;
    wanted = key;
    void widget()
      .then(({ EmberWidget }) => EmberWidget.setStyle?.(style))
      .then(() => {
        if (wanted === key) sent = key;
      })
      .catch(() => undefined);
  };
  for (const store of [themeApplied, calmMode, colorSchemeApplied, gentleMotion]) store.subscribe(share);
  share();
}

/**
 * Shows calm mode as the signed-in account (or the device profile in no-account mode) has it, and turns it off once the
 * user is signed out; before the first `me` the device keeps what `/theme-init.js` showed. While it is on, Motion's
 * animations jump to their end.
 */
function followCalm(): void {
  let seen = false;
  const show = () => {
    const me = auth.me.get();
    if (me) seen = true;
    if (me || seen) applyCalm(me?.calmMode === true);
  };
  let motionTouched = false;
  const still = () => {
    const on = calmMode.get();
    if (!on && !motionTouched) return;
    motionTouched = true;
    void import('motion/react')
      .then(({ MotionGlobalConfig }) => {
        MotionGlobalConfig.skipAnimations = calmMode.get();
      })
      .catch(() => undefined);
  };
  auth.me.subscribe(show);
  calmMode.subscribe(still);
  show();
  still();
}

/**
 * App start, called once by `main.tsx` before the first render: brings device data to UUID ids ({@link migrateDevice}), restores no-account mode, asks for the antiforgery
 * token without waiting for it (web, not in no-account mode; `Http` refreshes and retries on a 403 `antiforgery`),
 * starts the device sync, the habit timer and the live notices (`notices.ts`, fetched again whenever the API is unreachable), and on the web keeps `me`, the habit list and the routines on the device for an offline cold
 * start (only for a user who chose to stay signed in; the habit list and routines are deleted when the user signs out or
 * the session ends, and each sign-in starts a fresh {@link habitsCache}, whose routines can trail by one change), registers the service worker once the page
 * has loaded (offering a reload when a new version waits), reloads (at most once a minute, and never while the browser is
 * offline) when a lazy chunk of a replaced version fails to load, and re-claims this browser's push subscription for whoever
 * signs in to an account. In the Android app, a moment door's launch opens `/moment` before the router exists and a
 * warm start navigates there, and each return from the background marks what the page showed (`resume-mark.ts`).
 * Never throws.
 */
export async function startApp(): Promise<void> {
  await migrateDevice(deviceStore, localStore);
  await localMode.init();
  followLanguage();
  followCalm();
  followWidgetStyle();
  if (localMode.mode.get() !== 'local') void auth.refreshAntiforgery();
  deviceSync.start();
  habitTimer.listen();
  http.onUnreachable = refreshNoticesUnreachable;
  startNotices(env.native);
  startResumeMark();
  await takeMomentLaunch(env.native);
  void listenForMoment(env.native, () => navigate('/moment'));
  if (env.native) return;
  http.offlineCache = habitsCache(deviceStore, keptUser);
  let shownUser = auth.me.get()?.id ?? null;
  const keep = () => {
    const id = auth.me.get()?.id ?? null;
    if (id !== shownUser) {
      http.clearOfflineData();
      http.offlineCache = habitsCache(deviceStore, keptUser);
    }
    if (shownUser && !id) void deviceStore.deleteHabits(shownUser).catch(() => undefined);
    shownUser = id;
    if (localMode.mode.get() !== 'local') rememberMe(keptUser());
  };
  auth.me.subscribe(keep);
  auth.staySignedIn.subscribe(keep);
  window.addEventListener('online', () => {
    http.clearOfflineData();
    forgetUnreachable();
  });
  window.addEventListener('vite:preloadError', (event) => {
    if (!navigator.onLine) return;
    if (Date.now() - Number(sessionStorage.getItem(preloadReloadKey) ?? 0) < 60_000) return;
    sessionStorage.setItem(preloadReloadKey, String(Date.now()));
    event.preventDefault();
    location.reload();
  });
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
  let claimedFor: string | null = null;
  const claim = () => {
    const id = auth.me.get()?.id ?? null;
    if (id && id !== claimedFor && localMode.mode.get() !== 'local') void push.claim(id);
    claimedFor = id;
  };
  auth.me.subscribe(claim);
  claim();
}
