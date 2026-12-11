import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PageHeader } from '@/components/page-header';
import { StraySpark } from '@/components/stray-spark';
import { Button } from '@/components/ui/button';

/** The `**` page: a spark that drifted off its dotted path, and a way back to Today. */
export default function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <div className="mx-auto flex w-full max-w-[40rem] flex-col items-center gap-6 text-center">
      <StraySpark />
      <PageHeader
        className="justify-center"
        title={t('notFound.title')}
        lede={t('notFound.lede')}
      />
      <Button asChild className="w-full sm:w-auto">
        <Link to="/today">{t('notFound.today')}</Link>
      </Button>
    </div>
  );
}
