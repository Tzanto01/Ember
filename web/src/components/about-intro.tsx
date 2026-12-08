import { useTranslation } from 'react-i18next';

/** A short "what Ember is" line for sign-in and `/local`; About Ember is in the footer. */
export function AboutIntro() {
  const { t } = useTranslation();
  return <p className="text-center text-muted-foreground">{t('about.intro')}</p>;
}
