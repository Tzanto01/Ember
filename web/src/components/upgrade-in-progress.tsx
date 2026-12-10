import type { TFunction } from 'i18next';
import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/spinner';
import { SupportEmailLink } from '@/components/support-email';
import { env } from '@/lib/env';
import { maintenanceRetryMs } from '@/lib/maintenance';
import { type ApiError, updateMinutes } from '@/lib/problem';

/** What a screen waits for: Ember finishing an update, or its server answering again. */
export type ServerWait = 'updating' | 'unreachable';

/**
 * Title, body and status line for `wait`. An update's body names the minutes the maintenance fallback sent with
 * `error`, or says "soon" without them; a server that can't be reached asks to be told at the support address.
 */
export function serverWaitText(
  t: TFunction,
  wait: ServerWait,
  error: ApiError | null,
): { title: string; body: ReactNode; status: string } {
  if (wait === 'unreachable') {
    return {
      title: t('unreachable.title'),
      body: (
        <>
          {t('unreachable.body')} <SupportEmailLink />.
        </>
      ),
      status: t('unreachable.waiting'),
    };
  }
  const minutes = error && updateMinutes(error);
  return {
    title: t('maintenance.title'),
    body: minutes ? t('maintenance.body', { count: minutes }) : t('maintenance.bodySoon'),
    status: t('maintenance.waiting'),
  };
}

/**
 * Shown while Ember is updating or its server can't be reached ({@link ServerWait}): a waiting status with no buttons,
 * and the only retry loop for it. Runs `retry` after {@link maintenanceRetryMs} of the latest `error()`'s
 * `Retry-After`, then again after each run settles, one run at a time. A timer that fires while the page is hidden
 * runs nothing; the return to the app (the page turning visible, and `resume` natively) and `online` run at once.
 * `withHeading` adds the title and body ({@link serverWaitText}) for a screen that has no heading of its own for it.
 */
export function UpgradeInProgress({
  wait,
  retry,
  error,
  withHeading = false,
}: {
  wait: ServerWait;
  retry: () => Promise<unknown>;
  error: () => ApiError | null;
  withHeading?: boolean;
}) {
  const { t } = useTranslation();
  const latest = useRef({ retry, error });
  const text = serverWaitText(t, wait, error());

  useEffect(() => {
    latest.current = { retry, error };
  });

  useEffect(() => {
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let listener: { remove: () => Promise<void> } | undefined;

    function schedule(): void {
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          if (document.visibilityState !== 'hidden') void run();
        },
        maintenanceRetryMs(latest.current.error()?.retryAfterSeconds ?? null),
      );
    }

    async function run(): Promise<void> {
      if (running) return;
      clearTimeout(timer);
      running = true;
      await latest.current.retry().catch(() => undefined);
      running = false;
      if (active) schedule();
    }

    function visible(): void {
      if (document.visibilityState === 'visible') void run();
    }

    function online(): void {
      void run();
    }

    schedule();
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    if (env.native) {
      void import('@capacitor/app')
        .then(({ App }) => App.addListener('resume', () => void run()))
        .then((handle) => {
          if (active) listener = handle;
          else void handle.remove();
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
      void listener?.remove();
    };
  }, []);

  return (
    <div className="flex flex-col gap-3">
      {withHeading && (
        <>
          <h2 className="text-[1.375rem]">{text.title}</h2>
          <p className="text-muted-foreground">{text.body}</p>
        </>
      )}
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        {text.status}
      </p>
    </div>
  );
}
