import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { publishHeight } from '@/lib/publish-height';
import { http } from '@/lib/services';
import { updateReady } from '@/lib/startup';
import { useStore } from '@/lib/store';

function Dismiss({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <Button variant="ghost" size="icon" aria-label={t('update.dismiss')} className="-my-2 -mr-2 ml-auto" onClick={onClick}>
      <X aria-hidden />
    </Button>
  );
}

const publishStackHeight = publishHeight('--toast-stack');

/**
 * App-wide toasts above the bottom tab bar, each dismissible: "A new version is ready" with Reload when an update
 * waits ({@link updateReady}), and an offline note while a screen shows habits saved on this device
 * (`Http.offlineData`). While any shows, the stack's height is `--toast-stack` on the root element, so the signed-in
 * shell can keep the end of a page clear of it and keyboard focus scrolls clear of it (`scroll-padding-bottom`).
 */
export function UpdateToast() {
  const { t } = useTranslation();
  const reload = useStore(updateReady);
  const offline = useStore(http.offlineData);
  const [updateHidden, setUpdateHidden] = useState(false);
  const [offlineHidden, setOfflineHidden] = useState(false);
  const [reloading, setReloading] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the offline notice again when offline data changes
  useEffect(() => setOfflineHidden(false), [offline]);

  const showUpdate = !!reload && !updateHidden;
  const showOffline = offline && !offlineHidden;
  if (!showUpdate && !showOffline) return null;
  return (
    <div
      ref={publishStackHeight}
      className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 flex flex-col items-center gap-2 px-4 md:bottom-6"
    >
      {showOffline && (
        <Notice tone="info" className="pointer-events-auto w-full max-w-[28rem] bg-card shadow-md">
          <div className="flex w-full items-start gap-2">
            <p>{t('update.offline')}</p>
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
  );
}
