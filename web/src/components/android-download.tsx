import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, type ButtonProps } from '@/components/ui/button';
import { downloads, loadPublishedApk, type PublishedApk } from '@/lib/downloads';
import { currentLanguage } from '@/lib/i18n';

/**
 * The published APK from `latest.json`; this build's version, with no size or hash, while it loads or when it can't be
 * read.
 */
export function usePublishedApk(): PublishedApk {
  const published = useQuery({
    queryKey: ['published-apk'],
    queryFn: loadPublishedApk,
    retry: false,
    staleTime: 5 * 60_000,
  });
  return published.data ?? { version: __EMBER_VERSION__, sizeMb: null, sha256: null };
}

/** The APK's one-line description: its version, its size when known, and the Android it needs. */
export function ApkMeta({ apk, className }: { apk: PublishedApk; className?: string }) {
  const { t } = useTranslation();
  const { version, sizeMb } = apk;
  return (
    <p className={className}>
      {sizeMb
        ? t('download.android.meta', {
            version,
            size: new Intl.NumberFormat(currentLanguage()).format(sizeMb),
          })
        : t('download.android.metaNoSize', { version })}
    </p>
  );
}

/** "Download for Android": a direct download of the beta APK. */
export function ApkDownloadButton({
  variant,
  className,
}: Pick<ButtonProps, 'variant' | 'className'>) {
  const { t } = useTranslation();
  return (
    <Button asChild variant={variant} className={className}>
      <a href={downloads.android.apkUrl} download>
        <Download aria-hidden />
        {t('download.android.button')}
      </a>
    </Button>
  );
}
