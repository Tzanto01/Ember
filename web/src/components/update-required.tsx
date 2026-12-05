import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BetaInstallAction, useBetaInstallText } from '@/components/beta-update';
import { FlameMark } from '@/components/flame-mark';
import { Button } from '@/components/ui/button';
import { env } from '@/lib/env';
import { betaUpdate, findUpdate, offerBetaUpdate, updaterAvailable } from '@/lib/native/updater';
import { reloadIntoCurrentBuild } from '@/lib/startup';
import { useStore } from '@/lib/store';

/** Ember's Google Play listing (`applicationId` in `mobile/android/app/build.gradle`). */
export const playStoreUrl = 'https://play.google.com/store/apps/details?id=app.ember.habits';

/**
 * Full screen for an app below the server's minimum version (`Http.updateRequired`), with the heading focused. The Play
 * build links its store listing. The sideloaded beta offers the newer build through the shared beta install once its
 * manifest names one, and links the download page until then. The web, whose server already serves the current build,
 * reloads into it ({@link reloadIntoCurrentBuild}).
 */
export function UpdateRequired() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const { update, phase } = useStore(betaUpdate);
  const beta = updaterAvailable();
  const installText = useBetaInstallText(phase, update?.versionName ?? '');
  const [reloading, setReloading] = useState(false);

  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    if (!beta) return;
    let active = true;
    void findUpdate().then((found) => {
      if (active && found) offerBetaUpdate(found);
    });
    return () => {
      active = false;
    };
  }, [beta]);

  const web = !env.native;
  const store = env.native && !beta;
  return (
    <main
      id="main"
      tabIndex={-1}
      className="grid min-h-dvh place-items-center p-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center focus:outline-none"
    >
      <div className="flex max-w-[28rem] flex-col items-center gap-4">
        <FlameMark className="size-[48px]" />
        <h1 ref={heading} tabIndex={-1} className="text-[1.75rem] focus:outline-none">
          {web ? t('updateRequired.webTitle') : t('updateRequired.title')}
        </h1>
        <p className="text-muted-foreground">
          {web ? t('updateRequired.webBody') : t('updateRequired.body')}
        </p>
        {web ? (
          <Button
            aria-disabled={reloading || undefined}
            onClick={() => {
              if (reloading) return;
              setReloading(true);
              void reloadIntoCurrentBuild();
            }}
          >
            {reloading ? t('update.reloading') : t('updateRequired.reload')}
          </Button>
        ) : beta && update ? (
          <>
            {(phase === 'permission' || phase === 'failed') && <p role="status">{installText}</p>}
            <BetaInstallAction />
          </>
        ) : (
          <Button asChild>
            <a
              href={store ? playStoreUrl : `${env.webOrigin}/download`}
              target="_blank"
              rel="noopener"
            >
              {store ? t('updateRequired.store') : t('updateRequired.download')}
            </a>
          </Button>
        )}
      </div>
    </main>
  );
}
