import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/spinner';
import { env } from '@/lib/env';
import { maintenanceRetryMs } from '@/lib/maintenance';

/**
 * Shown while the maintenance fallback answers: "upgrade in progress" with a waiting status and no buttons, and the
 * only retry loop for it. Runs `retry` after {@link maintenanceRetryMs} of the latest `retryAfterSeconds()`, then
 * again after each run settles, one run at a time. A timer that fires while the page is hidden runs nothing; the
 * return to the app (`resume` natively, the page turning visible on the web) and `online` run at once. `withHeading`
 * adds the title and body for a screen that has no heading of its own for it.
 */
export function UpgradeInProgress({
  retry,
  retryAfterSeconds,
  withHeading = false,
}: {
  retry: () => Promise<unknown>;
  retryAfterSeconds: () => number | null;
  withHeading?: boolean;
}) {
  const { t } = useTranslation();
  const latest = useRef({ retry, retryAfterSeconds });

  useEffect(() => {
    latest.current = { retry, retryAfterSeconds };
  });

  useEffect(() => {
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let listener: { remove: () => Promise<void> } | undefined;

    function schedule(): void {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState !== 'hidden') void run();
      }, maintenanceRetryMs(latest.current.retryAfterSeconds()));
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
    if (env.native) {
      void import('@capacitor/app')
        .then(({ App }) => App.addListener('resume', () => void run()))
        .then((handle) => {
          if (active) listener = handle;
          else void handle.remove();
        })
        .catch(() => undefined);
    } else {
      document.addEventListener('visibilitychange', visible);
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
          <h2 className="text-[1.375rem]">{t('maintenance.title')}</h2>
          <p className="text-muted-foreground">{t('maintenance.body')}</p>
        </>
      )}
      <p role="status" className="flex items-center gap-2 text-muted-foreground">
        <Spinner />
        {t('maintenance.waiting')}
      </p>
    </div>
  );
}
