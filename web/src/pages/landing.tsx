import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { TapLink } from '@/components/auth/busy-button';
import { BetaBadge } from '@/components/beta-badge';
import { FlameMark } from '@/components/flame-mark';
import { Campfire } from '@/components/fire/campfire';
import { LegalLinks } from '@/components/legal-links';
import { MomentDoor } from '@/components/moment/moment-door';
import { useDayPhase } from '@/components/scene/day-phase';
import { DayScene } from '@/components/scene/day-scene';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { pitch } from '@/content/pitch';

/**
 * `/` for signed-out visitors on the web: a start screen with the three ways in, the app download, and "I need a
 * moment" as a calm card beside them (below them on phones), with the crisis lines.
 */
export default function LandingPage() {
  const { t } = useTranslation();
  const phase = useDayPhase();
  return (
    <div data-phase={phase} className="flex min-h-dvh flex-col">
      <DayScene
        variant="page"
        phase={phase}
        fire={<Campfire state="full" glow={false} />}
        className="flex-1 pt-[env(safe-area-inset-top)]"
      >
        <header className="scene-text mx-auto flex w-full max-w-[72rem] px-4 pt-4 lg:px-6">
          <span className="inline-flex min-h-[44px] items-center gap-2 font-display text-[1.375rem] font-bold text-foreground">
            <FlameMark />
            Ember
            <BetaBadge />
          </span>
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-[72rem] flex-1 flex-col px-4 pt-8 pb-[13rem] focus:outline-none lg:px-6 lg:pt-14"
        >
          <section className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="flex flex-col gap-6 lg:col-span-7">
              <div className="scene-text flex flex-col gap-3">
                <h1 tabIndex={-1} className="text-[2.25rem] hyphens-auto focus:outline-none md:text-[3rem]">
                  {t('landing.title')}
                </h1>
                <p className="max-w-[36rem] text-[1.125rem] text-muted-foreground">{pitch.description}</p>
                <p className="max-w-[36rem] text-[1.125rem] text-muted-foreground">{t('landing.habits')}</p>
              </div>
              <div className="scene-controls flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Button asChild>
                  <Link to="/local">{t('landing.cta.local')}</Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link to="/signup">{t('landing.cta.signup')}</Link>
                </Button>
                <Button asChild variant="secondary">
                  <Link to="/login">{t('landing.cta.login')}</Link>
                </Button>
              </div>
              <div className="scene-text flex flex-col items-start gap-1">
                <TapLink to="/download">{t('landing.cta.download')}</TapLink>
                <p className="text-muted-foreground">{t('landing.madeBy')}</p>
              </div>
            </div>
            <Card className="lg:col-span-5">
              <MomentDoor variant="today" />
              <p className="text-muted-foreground">{t('landing.momentText')}</p>
              <p className="text-muted-foreground">
                {t('landing.talk')} <TapLink to="/help">{t('landing.crisisLine')}</TapLink>
              </p>
            </Card>
          </section>
        </main>
      </DayScene>
      <footer className="scene-ground scene-ground-text px-4 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <LegalLinks />
      </footer>
    </div>
  );
}
