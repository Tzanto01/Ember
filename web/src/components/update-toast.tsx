import { X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { LiveRegion } from '@/components/live-region';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { unreachableKind } from '@/lib/problem';
import { publishHeight } from '@/lib/publish-height';
import { http } from '@/lib/services';
import { updateReady } from '@/lib/startup';
import { useStore } from '@/lib/store';
import { toast, toastActionMs, toastMs } from '@/lib/toast';

function Dismiss({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="ghost" size="icon" aria-label={t('update.dismiss')} className="-my-2 -mr-2 ml-auto" onClick={onClick}>
      <X aria-hidden />
    </Button>
  );
}

const publishStackHeight = publishHeight('--toast-stack');

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/**
 * App-wide toasts above the bottom tab bar, each dismissible: a short confirmation from `showToast` (announced
 * once through its own live region and gone after {@link toastMs}), "A new version is ready" with Reload when an update
 * waits ({@link updateReady}), and a note while a screen shows habits saved on this device (`Http.offlineData`),
 * saying whether the device is offline, Ember is updating or it can't reach its server (`Http.offlineError`). While any shows, the stack's height is `--toast-stack` on the root element, so the signed-in
 * shell can keep the end of a page clear of it and keyboard focus scrolls clear of it (`scroll-padding-bottom`).
 */
export function UpdateToast() {
  const { t } = useTranslation();
  const reload = useStore(updateReady);
  const offline = useStore(http.offlineData);
  const offlineError = useStore(http.offlineError);
  const deviceOffline = useSyncExternalStore(subscribeOnline, () => !navigator.onLine);
  const [updateHidden, setUpdateHidden] = useState(false);
  const [offlineHidden, setOfflineHidden] = useState(false);
  const [reloading, setReloading] = useState(false);
  const confirmation = useStore(toast);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the offline notice again when offline data changes
  useEffect(() => setOfflineHidden(false), [offline]);

  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!confirmation || held) return;
    const timer = setTimeout(() => toast.set(null), confirmation.action ? toastActionMs : toastMs);
    return () => clearTimeout(timer);
  }, [confirmation, held]);

  const showUpdate = !!reload && !updateHidden;
  const showOffline = offline && !offlineHidden;
  const announcer = <LiveRegion message={confirmation?.text ?? ''} />;
  if (!showUpdate && !showOffline && !confirmation) return announcer;
  return (
    <>
      {announcer}
      <div
        ref={publishStackHeight}
        className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 flex flex-col items-center gap-2 px-4 md:bottom-6 print:hidden"
      >
        {confirmation && (
          <Notice
            key={confirmation.id}
            tone="success"
            aria-live="off"
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
            className="pointer-events-auto w-full max-w-[28rem] shadow-md motion-safe:animate-[ember-arrive_var(--ember-dur-fast)_var(--ember-ease)_both]"
          >
            <div className="flex w-full items-start gap-2">
              <p>{confirmation.text}</p>
              {confirmation.action && (
                <Button
                  variant="secondary"
                  className="-my-1"
                  onClick={() => {
                    toast.set(null);
                    confirmation.action?.run();
                  }}
                >
                  {confirmation.action.label}
                </Button>
              )}
              <Dismiss onClick={() => toast.set(null)} />
            </div>
          </Notice>
        )}
        {showOffline && (
          <Notice tone="info" className="pointer-events-auto w-full max-w-[28rem] bg-card shadow-md">
            <div className="flex w-full items-start gap-2">
              <p>
                {t(
                  deviceOffline
                    ? 'update.offline'
                    : offlineError && unreachableKind(offlineError) === 'updating'
                      ? 'update.updating'
                      : 'update.unreachable',
                )}
              </p>
              <Dismiss onClick={() => setOfflineHidden(true)} />
            </div>
          </Notice>
        )}
        {showUpdate && (
          <Notice tone="info" className="pointer-events-auto w-full max-w-[28rem] bg-card shadow-md">
            <div className="flex w-full flex-wrap items-center gap-2">
              <p>{t('update.ready')}</p>
              <Button
                variant="secondary"
                aria-disabled={reloading || undefined}
                onClick={() => {
                  if (reloading) return;
                  setReloading(true);
                  reload();
                }}
              >
                {reloading ? t('update.reloading') : t('update.reload')}
              </Button>
              <Dismiss onClick={() => setUpdateHidden(true)} />
            </div>
          </Notice>
        )}
      </div>
    </>
  );
}
