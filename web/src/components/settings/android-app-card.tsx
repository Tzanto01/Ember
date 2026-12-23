import { useTranslation } from 'react-i18next';
import { ApkDownloadButton, ApkMeta, usePublishedApk } from '@/components/android-download';
import { TapLink } from '@/components/auth/busy-button';
import { SettingsCard } from '@/components/settings/settings-card';

/**
 * The web app's "Android app" Settings card: what the app adds, a direct download of the published APK with its
 * version, and the way to the install steps on `/download`.
 */
export function AndroidAppCard({ title }: { title: string }) {
  const { t } = useTranslation();
  const apk = usePublishedApk();
  return (
    <SettingsCard id="android-app" title={title}>
      <p>{t('settings.androidApp.text')}</p>
      <div className="flex flex-col items-start gap-1">
        <ApkDownloadButton variant="secondary" />
        <ApkMeta apk={apk} className="text-[0.875rem] text-muted-foreground" />
      </div>
      <p>
        <TapLink to="/download">{t('settings.androidApp.install')}</TapLink>
      </p>
    </SettingsCard>
  );
}
