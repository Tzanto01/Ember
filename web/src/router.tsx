import { type ComponentType, type MouseEvent, useEffect, useRef } from 'react';
import {
  createBrowserRouter,
  type LoaderFunctionArgs,
  Outlet,
  redirect,
  type RouteObject,
  ScrollRestoration,
  useLocation,
  useMatches,
} from 'react-router';
import { AppShell } from '@/components/app-shell';
import { CenteredShell } from '@/components/centered-shell';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { UpdateRequired } from '@/components/update-required';
import { env } from '@/lib/env';
import { guest, signedIn } from '@/lib/guards';
import { type IdKind, isLegacyId, isRecordId, legacyId } from '@/lib/ids';
import type { en } from '@/lib/i18n';
import { localModeOn } from '@/lib/local/mode';
import { setNavigator } from '@/lib/navigation';
import { safeReturnUrl } from '@/lib/return-url';
import { auth, handOverIds, http } from '@/lib/services';
import { useStore } from '@/lib/store';
import { useTranslation } from 'react-i18next';

type TitleKey = Extract<keyof typeof en, `title.${string}`> | 'pitch.title';

interface RouteHandle {
  title?: TitleKey;
}

type LegalDoc = 'privacy' | 'terms' | 'imprint';

function page(title: TitleKey, load: () => Promise<{ default: ComponentType }>) {
  return {
    handle: { title } satisfies RouteHandle,
    lazy: { Component: async () => (await load()).default },
  };
}

function legal(doc: LegalDoc, title: TitleKey): RouteObject {
  return {
    path: `legal/${doc}`,
    handle: { title } satisfies RouteHandle,
    lazy: {
      element: async () => {
        const { default: LegalPage } = await import('./pages/legal');
        return <LegalPage doc={doc} />;
      },
    },
  };
}

/**
 * Sends a link that still names a habit or routine by its int id from before v1.34 (a push, a bookmark, a notification)
 * to the same page under its UUID: the `param` path segment, or without one Today's `habit` query. With an account
 * that is the derived one; in no-account mode the one the store's own record got ({@link handOverIds}).
 */
function currentIds(kind: IdKind, param?: string) {
  return async ({ params, request }: LoaderFunctionArgs) => {
    const url = new URL(request.url);
    const raw = param ? params[param] : url.searchParams.get('habit');
    if (!raw || !isLegacyId(raw)) return null;
    const id = localModeOn() ? await handOverIds(kind, raw) : await legacyId(kind, Number(raw));
    if (!isRecordId(id)) return null;
    if (param) url.pathname = url.pathname.replace(`/${raw}`, `/${id}`);
    else url.searchParams.set('habit', id);
    return redirect(url.pathname + url.search);
  };
}

async function requireSignedIn({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const target = await signedIn(url.pathname + url.search);
  return target ? redirect(target) : null;
}

async function requireGuest({ request }: LoaderFunctionArgs) {
  const reason = new URL(request.url).searchParams.get('reason');
  if (reason === 'offline' || reason === 'maintenance' || reason === 'unreachable') return null;
  const target = await guest();
  return target ? redirect(target) : null;
}

async function requireGuestAtLogin(args: LoaderFunctionArgs) {
  const answer = await requireGuest(args);
  return answer && redirect(safeReturnUrl(new URL(args.request.url).searchParams.get('returnUrl')));
}

async function loadSession() {
  await Promise.race([auth.loadMe().catch(() => null), new Promise((resolve) => setTimeout(resolve, 1500))]);
  return null;
}

/** Shell for pages open to everyone: the app shell when signed in or in no-account mode, else the public centred one. */
function OpenShell() {
  return useStore(auth.me) ? <AppShell /> : <CenteredShell />;
}

function landingOrToday(args: LoaderFunctionArgs) {
  return env.native ? redirect('/today') : requireGuest(args);
}

function focusPageHeading(): void {
  const heading = document.querySelector<HTMLElement>('#main h1');
  if (!heading) return;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

function skipToMain(event: MouseEvent<HTMLAnchorElement>): void {
  event.preventDefault();
  document.getElementById('main')?.focus();
}

/**
 * Root: skip link, scroll restoration, the page title, and focus on the page `h1` after each route change. Once the
 * server asks this app to update, the update screen replaces every page.
 */
function Root() {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const updateRequired = useStore(http.updateRequired);
  const title = useMatches()
    .map((match) => (match.handle as RouteHandle | undefined)?.title)
    .filter(Boolean)
    .at(-1);
  const previousPath = useRef<string | null>(null);

  useEffect(() => {
    if (title) document.title = t('app.titleSuffix', { title: t(title) });
  }, [title, t, i18n.language]);

  useEffect(() => {
    if (previousPath.current !== null && previousPath.current !== pathname) focusPageHeading();
    previousPath.current = pathname;
  }, [pathname]);

  return (
    <>
      <a
        href="#main"
        onClick={skipToMain}
        className="sr-only z-50 rounded-md bg-background px-4 py-3 font-medium text-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2 print:hidden"
      >
        {t('app.skipToContent')}
      </a>
      <ScrollRestoration />
      {updateRequired ? <UpdateRequired /> : <Outlet />}
    </>
  );
}

function StartingUp() {
  const { t } = useTranslation();
  return (
    <div role="status" className="grid min-h-dvh place-items-center text-muted-foreground">
      <Spinner className="size-[28px]" />
      <span className="sr-only">{t('app.loading')}</span>
    </div>
  );
}

function RouteError() {
  const { t } = useTranslation();
  return (
    <main id="main" className="grid min-h-dvh place-items-center p-6 text-center">
      <div className="flex max-w-[28rem] flex-col items-center gap-4">
        <h1 className="text-[1.75rem]">{t('app.error.title')}</h1>
        <p className="text-muted-foreground">{t('app.error.body')}</p>
        <Button asChild>
          <a href="/today">{t('app.error.today')}</a>
        </Button>
      </div>
    </main>
  );
}

/** Every route of the app with its page title; guards run as loaders. */
export const routes: RouteObject[] = [
  {
    path: '/',
    Component: Root,
    HydrateFallback: StartingUp,
    ErrorBoundary: RouteError,
    children: [
      {
        index: true,
        loader: landingOrToday,
        ...page('pitch.title', () => import('./pages/landing')),
      },
      {
        element: <CenteredShell variant="auth" />,
        children: [
          { path: 'signup', loader: requireGuest, ...page('title.signup', () => import('./pages/signup')) },
          { path: 'login', loader: requireGuestAtLogin, ...page('title.login', () => import('./pages/login')) },
          {
            path: 'forgot-password',
            loader: requireGuest,
            ...page('title.forgotPassword', () => import('./pages/forgot-password')),
          },
          { path: 'confirm-email', ...page('title.confirmEmail', () => import('./pages/confirm-email')) },
          { path: 'reset-password', ...page('title.resetPassword', () => import('./pages/reset-password')) },
          { path: 'consent', loader: requireSignedIn, ...page('title.consent', () => import('./pages/consent')) },
          {
            path: 'local',
            loader: requireGuest,
            ...page('title.local', () => import('./pages/local-start')),
          },
          { path: 'keep-data', loader: requireSignedIn, ...page('title.keepData', () => import('./pages/keep-data')) },
        ],
      },
      {
        element: <CenteredShell />,
        children: [
          legal('privacy', 'title.privacy'),
          legal('terms', 'title.terms'),
          legal('imprint', 'title.imprint'),
          { path: 'download', ...page('title.download', () => import('./pages/download')) },
          { path: 'moment', ...page('title.moment', () => import('./pages/moment')) },
          { path: 'about', ...page('title.about', () => import('./pages/about')) },
          {
            path: 'delete-account',
            loader: loadSession,
            ...page('title.deleteAccount', () => import('./pages/delete-account')),
          },
        ],
      },
      {
        element: <OpenShell />,
        loader: loadSession,
        children: [
          { path: 'feedback', ...page('title.feedback', () => import('./pages/feedback')) },
          { path: 'help', ...page('title.help', () => import('./pages/help')) },
          { path: '*', ...page('title.notFound', () => import('./pages/not-found')) },
        ],
      },
      {
        Component: AppShell,
        loader: requireSignedIn,
        shouldRevalidate: ({ currentUrl, nextUrl, defaultShouldRevalidate }) =>
          defaultShouldRevalidate ||
          (currentUrl.pathname !== nextUrl.pathname && !!auth.me.get()?.consent.withdrawnAt),
        children: [
          { path: 'today', loader: currentIds('habit'), ...page('title.today', () => import('./pages/today')) },
          { path: 'history', ...page('title.history', () => import('./pages/history')) },
          { path: 'history/export', ...page('title.pdfExport', () => import('./pages/pdf-export')) },
          { path: 'history/:habitId', loader: currentIds('habit', 'habitId'), ...page('title.history', () => import('./pages/history')) },
          { path: 'habits/new', ...page('title.habitNew', () => import('./pages/habit-new')) },
          { path: 'habits/:id/edit', loader: currentIds('habit', 'id'), ...page('title.habitEdit', () => import('./pages/habit-edit')) },
          { path: 'history/year', ...page('title.year', () => import('./pages/year')) },
          { path: 'year', loader: () => redirect('/history/year') },
          { path: 'routines', ...page('title.routines', () => import('./pages/routines')) },
          { path: 'routines/new', ...page('title.routineNew', () => import('./pages/routine-edit')) },
          { path: 'routines/:id/edit', loader: currentIds('routine', 'id'), ...page('title.routineEdit', () => import('./pages/routine-edit')) },
          { path: 'settings/:group?', ...page('title.settings', () => import('./pages/settings')) },
          { path: 'whats-new', ...page('title.whatsNew', () => import('./pages/whats-new')) },
          { path: 'moments', ...page('title.moments', () => import('./pages/moments')) },
          { path: 'link/merge', ...page('title.linkMerge', () => import('./pages/link-merge')) },
          { path: 'fireside', ...page('title.fireside', () => import('./pages/fireside')) },
          { path: 'fireside/:id', ...page('title.fireside', () => import('./pages/fireside-friend')) },
        ],
      },
    ],
  },
];

/** Creates the browser router and registers it as the app's navigator (call once). */
export function createAppRouter() {
  const router = createBrowserRouter(routes);
  setNavigator((path) => void router.navigate(path));
  return router;
}
