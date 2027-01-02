import { useQuery } from '@tanstack/react-query';
import { ChevronRight, type LucideIcon, Smartphone } from 'lucide-react';
import { Fragment, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { TapLink } from '@/components/auth/busy-button';
import { BackLink } from '@/components/back-link';
import { FiresideSettings } from '@/components/fireside/fireside-settings';
import { reminderDestinationsKey } from '@/components/habits/device-reminders';
import { MoodManager } from '@/components/journal/mood-manager';
import { CrisisLines } from '@/components/moment/crisis-lines';
import { LegalPagesLine } from '@/components/legal-links';
import { DeviceDataSettings } from '@/components/local/device-data-settings';
import { PageHeader } from '@/components/page-header';
import { AccountCard } from '@/components/settings/account-card';
import { AndroidAppCard } from '@/components/settings/android-app-card';
import { AppearanceCard } from '@/components/settings/appearance-card';
import { AppUpdatesSettings } from '@/components/settings/app-updates-settings';
import { ConsentCard } from '@/components/settings/consent-card';
import { DayEndRow } from '@/components/settings/day-end-row';
import { DeleteCard } from '@/components/settings/delete-card';
import { DiagnosticsCard } from '@/components/settings/diagnostics-card';
import { DiscordCard } from '@/components/settings/discord-card';
import { ExportCard } from '@/components/settings/export-card';
import { FeedbackForm } from '@/components/settings/feedback-form';
import { GraceRow } from '@/components/settings/grace-row';
import { HabitNotesRow } from '@/components/settings/habit-notes-row';
import { HabitPicturesRow } from '@/components/settings/habit-pictures-row';
import { HelpsSettings } from '@/components/settings/helps-settings';
import { JournalSettings } from '@/components/settings/journal-settings';
import { LanguageCard } from '@/components/settings/language-card';
import { PhoneRemindersRow } from '@/components/settings/phone-reminders-row';
import { WeeklyCheerRow } from '@/components/settings/weekly-cheer-row';
import { WeeklySummaryRow } from '@/components/settings/weekly-summary-row';
import { PushCard } from '@/components/settings/push-card';
import { SecondReminderRow } from '@/components/settings/second-reminder-row';
import { SettingsCard } from '@/components/settings/settings-card';
import { SettingsLinkRow, SettingsRows } from '@/components/settings/settings-row';
import {
  type SettingsMessage,
  SettingsStatusProvider,
  useSettingsStatusState,
} from '@/components/settings/settings-status';
import {
  type SettingsGroup,
  settingsBlocks,
  settingsCardId,
  settingsGroupOf,
  settingsGroups,
  settingsSlugAliases,
} from '@/components/settings/settings-groups';
import { StreaksRow } from '@/components/settings/streaks-row';
import { TimerRow } from '@/components/settings/timer-row';
import { TimezoneCard } from '@/components/settings/timezone-card';
import { TwoFactorSettings } from '@/components/settings/two-factor-settings';
import { UnitsRow } from '@/components/settings/units-row';
import { Notice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { useMePatchField } from '@/hooks/use-me-patch';
import { env } from '@/lib/env';
import { techReportAvailable } from '@/lib/native/diagnostics';
import { updaterAvailable } from '@/lib/native/updater';
import { api, auth, localMode, push } from '@/lib/services';
import type { Me, SecondReminderMinutes, UnitSystem } from '@/lib/models';
import { useStore } from '@/lib/store';
import { applyCalm, calmMode } from '@/lib/theme';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const discordOutcomes = {
  linked: 'success',
  conflict: 'notice',
  error: 'notice',
  password: 'notice',
} as const satisfies Record<string, SettingsMessage['tone']>;

type DiscordOutcome = keyof typeof discordOutcomes;

function discordMessage(outcome: DiscordOutcome): SettingsMessage {
  return { tone: discordOutcomes[outcome], text: t(`settings.discord.outcome.${outcome}`) };
}

const wideQuery = '(min-width: 48rem)';

function subscribeWide(change: () => void): () => void {
  const query = window.matchMedia(wideQuery);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
}

/** Whether the screen is `md` or wider, where Settings docks its groups in a side rail. */
function useWide(): boolean {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(wideQuery).matches);
}

/** Scrolls to a settings card and focuses its heading. */
function focusSection(id: string): void {
  document.getElementById(id)?.scrollIntoView();
  document.getElementById(`${id}-heading`)?.focus({ preventScroll: true });
}

const linkRows = {
  routines: { to: '/routines', hintKey: 'settings.routines.hint' },
  moments: { to: '/moments', hintKey: 'settings.moments.hint' },
  'whats-new': { to: '/whats-new', hintKey: 'settings.whatsNewSummary' },
  about: { to: '/about', hintKey: 'settings.aboutSummary' },
} as const;

/** Cards shown as rows; consecutive ones share one `SettingsRows` card. */
const rowCards = new Set<string>([
  'phone-reminders',
  'second-reminder',
  'timer',
  'weekly-summary',
  'weekly-cheer',
  'streaks',
  'habit-notes',
  'habit-pictures',
  'day-end',
  'units',
  ...Object.keys(linkRows),
]);

/** Cards shown inside another card's row: grace days under Show streaks. */
const nestedCards = new Set<string>(['grace']);

/** Splits a group's cards into runs: each card alone, consecutive rows together in one run. */
function runsOf(ids: string[]): { rows: boolean; ids: string[] }[] {
  const runs: { rows: boolean; ids: string[] }[] = [];
  for (const id of ids) {
    if (nestedCards.has(id)) continue;
    const rows = rowCards.has(id);
    const last = runs.at(-1);
    if (rows && last?.rows) last.ids.push(id);
    else runs.push({ rows, ids: [id] });
  }
  return runs;
}

const listItemClass =
  'flex min-h-[64px] items-center gap-4 px-4 py-3 no-underline focus-visible:-outline-offset-3';
const listClass =
  'flex flex-col divide-y divide-border overflow-hidden rounded-xl border-[length:var(--border-width)] border-border bg-card text-card-foreground shadow-card';
const helpListClass =
  'overflow-hidden rounded-xl border-[length:var(--border-width)] border-transparent bg-lowday text-lowday-foreground';
const helpHover = 'hover:bg-[color-mix(in_oklch,var(--lowday)_88%,var(--lowday-foreground))]';

/** One entry of the phone Settings list: icon, name and a one-line summary, linking to `to`. */
function ListLink({
  to,
  icon: Icon,
  name,
  summary,
  apart = false,
  fromList = false,
}: {
  to: string;
  icon: LucideIcon;
  name: string;
  summary: string;
  apart?: boolean;
  fromList?: boolean;
}) {
  return (
    <Link
      to={to}
      state={fromList ? { fromList: true } : undefined}
      className={cn(
        listItemClass,
        apart
          ? cn('text-lowday-foreground hover:text-lowday-foreground', helpHover)
          : 'text-card-foreground hover:bg-accent hover:text-accent-foreground',
      )}
    >
      <Icon aria-hidden className={cn('size-[22px] shrink-0', !apart && 'text-primary')} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-semibold">{name}</span>{' '}
        <span className={cn('text-[0.875rem]', !apart && 'text-muted-foreground')}>
          {summary}
        </span>
      </span>
      <ChevronRight aria-hidden className={cn('size-[18px] shrink-0', !apart && 'text-muted-foreground')} />
    </Link>
  );
}

/** One entry of the wide side rail; `apart` gives Help right now its own soft surface. */
function RailLink({
  to,
  icon: Icon,
  name,
  current = false,
  apart = false,
}: {
  to: string;
  icon: LucideIcon;
  name: string;
  current?: boolean;
  apart?: boolean;
}) {
  return (
    <Link
      to={to}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'flex min-h-[44px] items-center gap-3 rounded-md px-3 no-underline focus-visible:-outline-offset-3',
        apart
          ? cn(
              'bg-lowday text-lowday-foreground hover:text-lowday-foreground',
              helpHover,
              current && 'font-semibold ring-1 ring-lowday-foreground ring-inset',
            )
          : cn(
              'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
              current &&
                'bg-secondary font-semibold text-secondary-foreground hover:bg-secondary hover:text-secondary-foreground',
            ),
      )}
    >
      <Icon aria-hidden className="size-[18px] shrink-0" />
      {name}
    </Link>
  );
}

/** Splits the shown groups into the labelled blocks, in order, and the groups shown apart after them. */
function blocksOf<T extends Pick<SettingsGroup, 'block'>>(groups: T[]) {
  return {
    blocks: settingsBlocks
      .map((block) => ({ ...block, groups: groups.filter((group) => group.block === block.id) }))
      .filter((block) => block.groups.length > 0),
    apart: groups.filter((group) => group.block === null),
  };
}

/**
 * `/settings` and `/settings/:group`: every settings card, in the groups of `settingsGroups`. On phones `/settings`
 * lists the groups in their blocks, Help right now apart after them and, on the web, a link to the Android app card at
 * the end, and `/settings/:group` shows one with a way back;
 * from `md` a side rail picks the group and `/settings` opens the first. A `#card-id` in the address (also the older
 * `/settings#card-id`) opens that card's group, scrolls to the card and focuses its heading, and an older card id
 * becomes the id of the card that took its place; an older group slug opens
 * the group that took its cards; `?discord=` opens the Discord card's group. Reloads `me` on entry. Every
 * `PATCH /api/me` runs one at a time, in order.
 */
export default function SettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const wide = useWide();
  const me = useStore(auth.me);
  const local = useStore(localMode.mode) === 'local';
  const pushAvailable = useStore(push.available);
  const status = useSettingsStatusState();
  const { fail, patch } = status;

  const scrolled = useRef<string | null>(null);
  const claimed = useRef<Promise<void> | null>(null);

  const [discordOutcome] = useState<DiscordOutcome | null>(() => {
    const outcome = new URLSearchParams(location.search).get('discord');
    return outcome && Object.hasOwn(discordOutcomes, outcome) ? (outcome as DiscordOutcome) : null;
  });
  const discordNotice = discordOutcome && discordMessage(discordOutcome);

  const [claimOnEntry] = useState(!local);

  useEffect(() => {
    const linked = discordOutcome === 'linked';
    void (linked ? auth.refreshAntiforgery() : Promise.resolve()).then(() => auth.loadMe(true)).catch(() => null);
  }, [discordOutcome]);

  useEffect(() => {
    if (claimOnEntry) claimed.current = push.claim();
  }, [claimOnEntry]);

  const [streaks, changeStreaks] = useMePatchField((value: boolean) => patch('streaks', { showStreaks: value }), {
    onError: (error) => fail('streaks', error),
  });
  const [calm, changeCalm] = useMePatchField((value: boolean) => patch('calm', { calmMode: value }), {
    onError: (error) => fail('calm', error),
    apply: (value) => {
      const before = calmMode.get();
      applyCalm(value);
      return () => applyCalm(before);
    },
  });
  const [offerNote, changeOfferNote] = useMePatchField(
    (value: boolean) => patch('habitNotes', { offerHabitNote: value }),
    { onError: (error) => fail('habitNotes', error) },
  );
  const [suggestPictures, changeSuggestPictures] = useMePatchField(
    (value: boolean) => patch('suggestPictures', { suggestPictures: value }),
    { onError: (error) => fail('suggestPictures', error) },
  );
  const [weeklySummary, changeWeeklySummary] = useMePatchField(
    (value: boolean) => patch('weeklySummary', { discordWeeklySummary: value }),
    { onError: (error) => fail('weeklySummary', error) },
  );
  const [units, changeUnits] = useMePatchField((value: UnitSystem) => patch('units', { units: value }), {
    onError: (error) => fail('units', error),
  });
  const [grace, changeGrace] = useMePatchField((value: number) => patch('grace', { graceDaysPerWeek: value }), {
    onError: (error) => fail('grace', error),
  });
  const [zone, changeZone] = useMePatchField((timezone: string) => patch('timezone', { timezone }), {
    onError: (error) => fail('timezone', error),
  });
  const [dayEnd, changeDayEnd] = useMePatchField((value: number) => patch('dayEnd', { dayEndHour: value }), {
    onError: (error) => fail('dayEnd', error),
  });
  const [second, changeSecond] = useMePatchField(
    (value: SecondReminderMinutes) => patch('second', { secondReminderMinutes: value }),
    { onError: (error) => fail('second', error) },
  );

  const showSecond = !local || env.native;
  const streaksShown = streaks ?? me?.showStreaks !== false;
  const sections = [
    ...(local
      ? [{ id: 'device', title: t('settings.card.device') }]
      : [
          { id: 'account', title: t('settings.card.account') },
          { id: 'two-factor', title: t('settings.card.twoFactor') },
          { id: 'discord', title: t('settings.card.discord') },
        ]),
    { id: 'language', title: t('language.label') },
    { id: 'timezone', title: t('settings.card.timezone') },
    { id: 'day-end', title: t('settings.card.dayEnd') },
    { id: 'units', title: t('habitVisuals.settings.units.label') },
    ...(local
      ? []
      : [
          { id: 'consent', title: t('settings.card.privacy') },
          { id: 'export', title: t('settings.card.export') },
        ]),
    { id: 'delete', title: local ? t('settings.card.deleteDevice') : t('settings.card.deleteAccount') },
    ...(local ? [] : [{ id: 'push', title: t('settings.card.push') }]),
    ...(env.native ? [{ id: 'phone-reminders', title: t('settings.card.phoneReminders') }] : []),
    ...(showSecond ? [{ id: 'second-reminder', title: t('settings.card.secondReminder') }] : []),
    { id: 'timer', title: t('settings.card.timer') },
    ...(!local && me?.discord.linked ? [{ id: 'weekly-summary', title: t('settings.weeklySummary.label') }] : []),
    ...(env.native ? [{ id: 'weekly-cheer', title: t('settings.weeklyCheer.label') }] : []),
    { id: 'streaks', title: t('settings.card.streaks') },
    ...(streaksShown ? [{ id: 'grace', title: t('settings.card.grace') }] : []),
    { id: 'habit-notes', title: t('settings.card.habitNotes') },
    { id: 'habit-pictures', title: t('habitVisuals.settings.suggest.label') },
    { id: 'routines', title: t('settings.card.routines') },
    ...(local ? [] : [{ id: 'journal', title: t('settings.card.journal') }]),
    { id: 'moods', title: t('settings.card.moods') },
    { id: 'helps', title: t('settings.card.helps') },
    ...(local ? [] : [{ id: 'moments', title: t('settings.card.moments') }]),
    { id: 'appearance', title: local ? t('settings.card.everywhereLocal') : t('settings.card.everywhere') },
    ...(local ? [] : [{ id: 'fireside', title: t('fireside.title') }]),
    { id: 'feedback', title: t('settings.card.feedback') },
    ...(techReportAvailable() ? [{ id: 'diagnostics', title: t('settings.card.diagnostics') }] : []),
    ...(updaterAvailable() ? [{ id: 'app-updates', title: t('settings.card.appUpdates') }] : []),
    ...(env.native ? [] : [{ id: 'android-app', title: t('settings.card.androidApp') }]),
    { id: 'whats-new', title: t('title.whatsNew') },
    { id: 'about', title: t('title.about') },
    { id: 'help', title: t('settings.card.help') },
  ];
  const title = (id: string) => sections.find((section) => section.id === id)?.title ?? '';
  const groups = settingsGroups
    .map((group) => ({
      ...group,
      cards: group.cards.flatMap((id) => sections.filter((section) => section.id === id)),
    }))
    .filter((group) => group.cards.length > 0);
  const listed = blocksOf(groups);
  const summaryOf = (group: Omit<SettingsGroup, 'cards'>) =>
    t((local && ((!env.native && group.localWebSummaryKey) || group.localSummaryKey)) || group.summaryKey);
  const visibleGroup = (slug?: string) => groups.find((group) => group.slug === slug);
  const query = new URLSearchParams(location.search);
  const discordPending = !!discordNotice && query.has('discord');
  const slug = params['group'];
  const cardId = settingsCardId(location.hash.slice(1));
  const hash = cardId ? `#${cardId}` : '';
  const current =
    visibleGroup(settingsGroupOf(cardId)?.slug) ??
    visibleGroup(slug && (settingsSlugAliases[slug] ?? slug)) ??
    (discordPending ? visibleGroup(settingsGroupOf('discord')?.slug) : undefined) ??
    (wide ? groups[0] : undefined);
  const shown = (id: string) => !!current?.cards.some((card) => card.id === id);
  const destinations = useQuery({
    queryKey: reminderDestinationsKey,
    queryFn: async () => {
      await claimed.current;
      return api.listReminderDestinations();
    },
    enabled: shown('push'),
  });
  query.delete('discord');
  const pathname = current ? `/settings/${current.slug}` : '/settings';
  const search = query.toString();
  const redirect =
    pathname !== location.pathname || discordPending || hash !== location.hash
      ? `${pathname}${search ? `?${search}` : ''}${hash}`
      : null;
  const androidAppLink = {
    to: '/settings/support#android-app',
    icon: Smartphone,
    name: t('settings.card.androidApp'),
  };
  const fromList = (location.state as { fromList?: boolean } | null)?.fromList === true;

  function renderCard(id: string, me: Me): ReactNode {
    switch (id) {
      case 'device':
        return (
          <SettingsCard id="device" title={title('device')}>
            <DeviceDataSettings />
          </SettingsCard>
        );
      case 'account':
        return <AccountCard title={title('account')} me={me} />;
      case 'two-factor':
        return (
          <SettingsCard id="two-factor" title={title('two-factor')}>
            <TwoFactorSettings me={me} />
          </SettingsCard>
        );
      case 'discord':
        return <DiscordCard title={title('discord')} me={me} />;
      case 'language':
        return <LanguageCard title={title('language')} local={local} />;
      case 'timezone':
        return (
          <TimezoneCard title={title('timezone')} me={me} value={zone ?? me.timezone} onChange={changeZone} />
        );
      case 'day-end':
        return <DayEndRow value={dayEnd ?? me.dayEndHour ?? 0} onChange={changeDayEnd} />;
      case 'consent':
        return <ConsentCard title={title('consent')} me={me} />;
      case 'export':
        return <ExportCard title={title('export')} />;
      case 'delete':
        return (
          <DeleteCard
            title={title('delete')}
            me={me}
            local={local}
            more={
              !local && (
                <p>
                  <TapLink to="/delete-account">{t('deleteAccount.settingsLink')}</TapLink>
                </p>
              )
            }
          />
        );
      case 'push':
        return <PushCard title={title('push')} me={me} destinations={destinations} />;
      case 'phone-reminders':
        return <PhoneRemindersRow local={local} />;
      case 'second-reminder':
        return <SecondReminderRow value={second ?? me.secondReminderMinutes} onChange={changeSecond} />;
      case 'timer':
        return <TimerRow />;
      case 'weekly-summary':
        return (
          <WeeklySummaryRow
            checked={weeklySummary ?? me.discordWeeklySummary}
            onCheckedChange={changeWeeklySummary}
          />
        );
      case 'weekly-cheer':
        return <WeeklyCheerRow />;
      case 'streaks':
        return (
          <StreaksRow
            checked={streaksShown}
            onCheckedChange={changeStreaks}
            nested={shown('grace') && <GraceRow value={grace ?? me.graceDaysPerWeek} onChange={changeGrace} />}
          />
        );
      case 'habit-notes':
        return <HabitNotesRow checked={offerNote ?? me.offerHabitNote} onCheckedChange={changeOfferNote} />;
      case 'habit-pictures':
        return (
          <HabitPicturesRow
            checked={suggestPictures ?? me.suggestPictures}
            onCheckedChange={changeSuggestPictures}
          />
        );
      case 'units':
        return <UnitsRow value={units ?? me.units ?? 'metric'} onChange={changeUnits} />;
      case 'routines':
      case 'moments':
      case 'whats-new':
      case 'about':
        return <SettingsLinkRow id={id} to={linkRows[id].to} label={title(id)} hint={t(linkRows[id].hintKey)} />;
      case 'journal':
        return (
          <SettingsCard id="journal" title={title('journal')}>
            <JournalSettings me={me} />
          </SettingsCard>
        );
      case 'moods':
        return (
          <SettingsCard id="moods" title={title('moods')}>
            <MoodManager />
          </SettingsCard>
        );
      case 'helps':
        return (
          <SettingsCard id="helps" title={title('helps')}>
            <HelpsSettings />
          </SettingsCard>
        );
      case 'appearance':
        return (
          <AppearanceCard
            title={title('appearance')}
            local={local}
            calm={calm ?? me.calmMode}
            onCalmChange={changeCalm}
          />
        );
      case 'fireside':
        return (
          <SettingsCard id="fireside" title={title('fireside')}>
            <FiresideSettings />
          </SettingsCard>
        );
      case 'feedback':
        return (
          <SettingsCard id="feedback" title={title('feedback')}>
            <FeedbackForm />
          </SettingsCard>
        );
      case 'diagnostics':
        return <DiagnosticsCard title={title('diagnostics')} />;
      case 'app-updates':
        return (
          <SettingsCard id="app-updates" title={title('app-updates')}>
            <AppUpdatesSettings />
          </SettingsCard>
        );
      case 'android-app':
        return <AndroidAppCard title={title('android-app')} />;
      case 'help':
        return (
          <SettingsCard id="help" title={title('help')}>
            <CrisisLines />
          </SettingsCard>
        );
      default:
        return null;
    }
  }

  useEffect(() => {
    if (redirect) void navigate(redirect, { replace: true });
  }, [navigate, redirect]);

  useEffect(() => {
    const id = location.hash.slice(1);
    if (redirect || !me || !id || scrolled.current === location.key || !document.getElementById(`${id}-heading`)) return;
    const frame = requestAnimationFrame(() => {
      scrolled.current = location.key;
      focusSection(id);
    });
    return () => cancelAnimationFrame(frame);
  }, [me, pushAvailable, location.hash, location.key, redirect]);

  const notice = discordNotice && (
    <Notice tone={discordNotice.tone}>
      <p>{discordNotice.text}</p>
    </Notice>
  );

  if (!current) {
    return (
      <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-6">
        <PageHeader title={t('title.settings')} />
        {notice}
        <nav aria-label={t('settings.groupsLabel')} className="flex flex-col gap-6">
          {listed.blocks.map((block) => (
            <div key={block.id} className="flex flex-col gap-2">
              <h2
                id={`settings-block-${block.id}`}
                className="px-1 text-[0.875rem] font-semibold text-muted-foreground"
              >
                {t(block.nameKey)}
              </h2>
              <ul aria-labelledby={`settings-block-${block.id}`} className={listClass}>
                {block.groups.map((group) => (
                  <li key={group.slug}>
                    <ListLink
                      to={`/settings/${group.slug}`}
                      icon={group.icon}
                      name={t(group.nameKey)}
                      summary={summaryOf(group)}
                      fromList
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {listed.apart.length > 0 && (
            <ul className={helpListClass}>
              {listed.apart.map((group) => (
                <li key={group.slug}>
                  <ListLink
                    to={`/settings/${group.slug}`}
                    icon={group.icon}
                    name={t(group.nameKey)}
                    summary={summaryOf(group)}
                    apart
                    fromList
                  />
                </li>
              ))}
            </ul>
          )}
          {!env.native && (
            <div className={listClass}>
              <ListLink {...androidAppLink} summary={t('settings.androidApp.summary')} fromList />
            </div>
          )}
        </nav>
        <LegalPagesLine className="px-1" />
      </div>
    );
  }

  return (
    <SettingsStatusProvider status={status}>
      <div className={cn('flex flex-col gap-6', wide && 'grid grid-cols-[16rem_minmax(0,40rem)] items-start gap-8 mx-auto')}>
        {wide && (
          <div className="sticky top-[calc(56px+env(safe-area-inset-top)+var(--shell-notice,0px)+1.5rem)] flex max-h-[calc(100dvh-56px-env(safe-area-inset-top)-var(--shell-notice,0px)-3rem)] flex-col gap-3 overflow-y-auto">
            <nav aria-labelledby="settings-rail-label" className="flex flex-col gap-2">
              {/* The line box of the page's 36px h1 around the small label puts both on one baseline. */}
              <h2 id="settings-rail-label" className="px-3 text-[2.25rem]">
                <span className="text-[1rem] font-semibold">{t('title.settings')}</span>
              </h2>
              {listed.blocks.map((block) => (
                <div key={block.id} className="flex flex-col gap-1">
                  <h3
                    id={`settings-rail-block-${block.id}`}
                    className="px-3 pt-2 text-[0.8125rem] font-semibold text-muted-foreground"
                  >
                    {t(block.nameKey)}
                  </h3>
                  <ul aria-labelledby={`settings-rail-block-${block.id}`} className="flex flex-col gap-1">
                    {block.groups.map((group) => (
                      <li key={group.slug}>
                        <RailLink
                          to={`/settings/${group.slug}`}
                          icon={group.icon}
                          name={t(group.nameKey)}
                          current={group.slug === current.slug}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {listed.apart.length > 0 && (
                <ul className="mt-3 flex flex-col gap-1">
                  {listed.apart.map((group) => (
                    <li key={group.slug}>
                      <RailLink
                        to={`/settings/${group.slug}`}
                        icon={group.icon}
                        name={t(group.nameKey)}
                        current={group.slug === current.slug}
                        apart
                      />
                    </li>
                  ))}
                </ul>
              )}
              {!env.native && <RailLink {...androidAppLink} />}
            </nav>
            <LegalPagesLine stacked className="px-3" />
          </div>
        )}

        <div className="flex min-w-0 flex-col gap-6">
          {!wide && (
            <BackLink to="/settings" label={t('title.settings')} name={t('settings.backToList')} viaHistory={fromList} />
          )}
          <PageHeader title={t(current.nameKey)} />
          {notice}
          {me ? (
            <>
              {runsOf(current.cards.map((card) => card.id)).map(({ rows, ids }) => {
                const cards = ids.map((id) => <Fragment key={id}>{renderCard(id, me)}</Fragment>);
                return rows ? (
                  <SettingsRows key={ids[0]}>{cards}</SettingsRows>
                ) : (
                  <Fragment key={ids[0]}>{cards}</Fragment>
                );
              })}
            </>
          ) : (
            <>
              <p role="status" className="sr-only">
                {t('settings.loading')}
              </p>
              <Skeleton className="h-[12rem] rounded-xl" />
              <Skeleton className="h-[8rem] rounded-xl" />
            </>
          )}
        </div>
      </div>
    </SettingsStatusProvider>
  );
}
