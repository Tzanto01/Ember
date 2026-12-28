import { matchPath } from 'react-router';
import type { en } from '../i18n';
import { firesideLimits } from '../fireside-limits';
import { limits } from '../local/limits';
import { diagnosticsKeepDays, diagnosticsWindowDays } from '../native/diagnostics';
import { graceOptions } from '../models';

type Key = keyof typeof en;
type GuideKey = Extract<Key, `guide.${string}`>;

/** One question of a screen's guide. */
export interface GuideEntry {
  /** Unique across all guides; also the key in `guide-fingerprints.json`. */
  id: string;
  questionKey: GuideKey;
  answerKey: GuideKey;
  /** Interpolated into the answer, taken from the code's own constants. */
  values?: Record<string, number>;
  /** "Show me": an element id, else a `data-guide` value, on the screen the guide explains. */
  target?: string;
  /** The 1 to 3 repository files (paths from the repository root) whose behavior the answer describes. */
  covers: string[];
}

/** The guide for one screen: "{name}, explained", a one-line lede and its questions. */
export interface Guide {
  nameKey: Key;
  ledeKey: GuideKey;
  entries: GuideEntry[];
}

const core = 'src/Ember.Core/Services/HabitService.cs';
const rules = 'src/Ember.Core/Rules/HabitRules.cs';
const letGoRules = 'src/Ember.Core/Rules/LetGoRules.cs';
const dispatch = 'src/Ember.Bot/Jobs/ReminderDispatchJob.cs';
const policy = 'src/Ember.Core/Rules/ReminderPolicy.cs';
const plan = 'web/src/lib/native/reminder-plan.ts';
const settingsPage = 'web/src/pages/settings.tsx';
const groups = 'web/src/components/settings/settings-groups.ts';
const accountCard = 'web/src/components/settings/account-card.tsx';
const crisisLines = 'web/src/components/moment/crisis-lines.tsx';
const appearanceCard = 'web/src/components/settings/appearance-card.tsx';
const deviceData = 'web/src/components/local/device-data-settings.tsx';
const journalSettings = 'web/src/components/settings/journal-settings.tsx';
const languageCard = 'web/src/components/settings/language-card.tsx';
const timezoneCard = 'web/src/components/settings/timezone-card.tsx';
const timeZones = 'src/Ember.Core/Rules/TimeZones.cs';

/** The screens with a guide. */
export type GuideScreen =
  | 'today'
  | 'history'
  | 'pdfExport'
  | 'habit'
  | 'routines'
  | 'settings'
  | 'account'
  | 'support'
  | 'help'
  | 'reminders'
  | 'habitsDays'
  | 'languageTime'
  | 'journal'
  | 'appearance'
  | 'privacy'
  | 'fireside';

/** Every guide, by screen. */
export const guides: Record<GuideScreen, Guide> = {
  today: {
    nameKey: 'title.today',
    ledeKey: 'guide.today.lede',
    entries: [
      {
        id: 'today-check-in',
        questionKey: 'guide.today.checkIn.q',
        answerKey: 'guide.today.checkIn.a',
        target: 'check-in',
        covers: ['web/src/components/today/check-button.tsx', 'web/src/pages/today.tsx'],
      },
      {
        id: 'today-weekly',
        questionKey: 'guide.today.weekly.q',
        answerKey: 'guide.today.weekly.a',
        covers: [rules, 'web/src/components/today/habit-row.tsx'],
      },
      {
        id: 'today-low-day',
        questionKey: 'guide.today.lowDay.q',
        answerKey: 'guide.today.lowDay.a',
        target: 'low-day-toggle',
        covers: [rules, policy, plan],
      },
      {
        id: 'today-reminders',
        questionKey: 'guide.today.reminders.q',
        answerKey: 'guide.today.reminders.a',
        covers: [policy, plan, rules],
      },
      {
        id: 'today-timer',
        questionKey: 'guide.today.timer.q',
        answerKey: 'guide.today.timer.a',
        values: { max: limits.timerMinutes },
        target: 'timer',
        covers: [
          'web/src/lib/timer/habit-timer.ts',
          'web/src/lib/native/timer-notification.ts',
          'web/src/lib/timer/page-notification.ts',
        ],
      },
      {
        id: 'today-moment',
        questionKey: 'guide.today.moment.q',
        answerKey: 'guide.today.moment.a',
        target: 'moment',
        covers: [
          'web/src/pages/moment.tsx',
          'web/src/components/moment/reflect.tsx',
          'web/src/components/moment/reflect-questions.tsx',
        ],
      },
    ],
  },
  history: {
    nameKey: 'title.history',
    ledeKey: 'guide.history.lede',
    entries: [
      {
        id: 'history-fill-in',
        questionKey: 'guide.history.fillIn.q',
        answerKey: 'guide.history.fillIn.a',
        target: 'calendar',
        covers: ['web/src/lib/calendar.ts', core],
      },
      {
        id: 'history-low-day',
        questionKey: 'guide.history.lowDay.q',
        answerKey: 'guide.history.lowDay.a',
        covers: ['web/src/components/history/day-panel.tsx', core],
      },
      {
        id: 'history-kept',
        questionKey: 'guide.history.kept.q',
        answerKey: 'guide.history.kept.a',
        target: 'stats',
        covers: ['web/src/components/history/kept-days.ts', 'web/src/components/history/stat-tiles.tsx'],
      },
      {
        id: 'history-streaks',
        questionKey: 'guide.history.streaks.q',
        answerKey: 'guide.history.streaks.a',
        covers: [rules, 'web/src/components/history/stat-tiles.tsx'],
      },
      {
        id: 'history-year',
        questionKey: 'guide.history.year.q',
        answerKey: 'guide.history.year.a',
        target: 'month-picker',
        covers: ['web/src/components/history/month-picker.tsx', 'web/src/components/history/month-calendar.tsx'],
      },
    ],
  },
  pdfExport: {
    nameKey: 'title.pdfExport',
    ledeKey: 'guide.pdfExport.lede',
    entries: [
      {
        id: 'pdf-export-make',
        questionKey: 'guide.pdfExport.make.q',
        answerKey: 'guide.pdfExport.make.a',
        target: 'pdf-form',
        covers: ['web/src/pages/pdf-export.tsx', 'web/src/lib/native/print-page.ts'],
      },
      {
        id: 'pdf-export-counts',
        questionKey: 'guide.pdfExport.counts.q',
        answerKey: 'guide.pdfExport.counts.a',
        covers: ['web/src/lib/pdf-export/build.ts', rules],
      },
      {
        id: 'pdf-export-includes',
        questionKey: 'guide.pdfExport.includes.q',
        answerKey: 'guide.pdfExport.includes.a',
        covers: ['web/src/components/pdf-export/report.tsx', 'web/src/lib/pdf-export/load.ts'],
      },
    ],
  },
  habit: {
    nameKey: 'guide.habit.name',
    ledeKey: 'guide.habit.lede',
    entries: [
      {
        id: 'habit-frequency',
        questionKey: 'guide.habit.frequency.q',
        answerKey: 'guide.habit.frequency.a',
        target: 'frequency',
        values: { weeks: limits.periodWeeks },
        covers: ['web/src/components/habits/habit-fields.tsx', rules],
      },
      {
        id: 'habit-times-a-day',
        questionKey: 'guide.habit.timesADay.q',
        answerKey: 'guide.habit.timesADay.a',
        values: { max: limits.timesPerDay },
        covers: [
          'web/src/components/habits/habit-fields.tsx',
          'web/src/components/today/check-button.tsx',
          'src/Ember.Core/Services/HabitService.cs',
        ],
      },
      {
        id: 'habit-limits',
        questionKey: 'guide.habit.limits.q',
        answerKey: 'guide.habit.limits.a',
        values: { habits: limits.habits, name: limits.habitName, weekly: limits.weeklyTarget, weeks: limits.periodWeeks },
        covers: ['web/src/lib/local/limits.ts', 'web/src/components/habits/habit-fields.tsx', 'src/Ember.Core/Rules/Limits.cs'],
      },
      {
        id: 'habit-pause',
        questionKey: 'guide.habit.pause.q',
        answerKey: 'guide.habit.pause.a',
        target: 'pause',
        covers: ['web/src/components/habits/habit-edit-sections.tsx', rules, plan],
      },
      {
        id: 'habit-let-go',
        questionKey: 'guide.habit.letGo.q',
        answerKey: 'guide.habit.letGo.a',
        covers: [
          'web/src/components/letgo/letgo-section.tsx',
          'web/src/components/habits/habit-fields.tsx',
          letGoRules,
        ],
      },
      {
        id: 'habit-pictures',
        questionKey: 'guide.habit.pictures.q',
        answerKey: 'guide.habit.pictures.a',
        covers: [
          'web/src/components/habit-visuals/form/picture-field.tsx',
          'web/src/components/habit-visuals/form/pill-slots-field.tsx',
          'web/src/lib/habit-visuals/keywords.ts',
        ],
      },
    ],
  },
  routines: {
    nameKey: 'title.routines',
    ledeKey: 'guide.routines.lede',
    entries: [
      {
        id: 'routines-what',
        questionKey: 'guide.routines.what.q',
        answerKey: 'guide.routines.what.a',
        covers: ['web/src/pages/routines.tsx', 'web/src/pages/today.tsx'],
      },
      {
        id: 'routines-reminder',
        questionKey: 'guide.routines.reminder.q',
        answerKey: 'guide.routines.reminder.a',
        covers: [dispatch, policy, plan],
      },
      {
        id: 'routines-one',
        questionKey: 'guide.routines.one.q',
        answerKey: 'guide.routines.one.a',
        covers: ['web/src/components/routines/routine-habits.tsx', 'src/Ember.Core/Services/HabitService.Routines.cs'],
      },
      {
        id: 'routines-limits',
        questionKey: 'guide.routines.limits.q',
        answerKey: 'guide.routines.limits.a',
        values: { routines: limits.routines, name: limits.routineName },
        covers: [
          'web/src/lib/local/limits.ts',
          'src/Ember.Core/Services/HabitService.Routines.cs',
          'src/Ember.Core/Data/EmberDbContext.cs',
        ],
      },
      {
        id: 'routines-order',
        questionKey: 'guide.routines.order.q',
        answerKey: 'guide.routines.order.a',
        covers: ['web/src/lib/today-plan.ts', 'web/src/pages/today.tsx', 'web/src/components/today/use-reorder.ts'],
      },
    ],
  },
  settings: {
    nameKey: 'title.settings',
    ledeKey: 'guide.settings.lede',
    entries: [
      {
        id: 'settings-streaks',
        questionKey: 'guide.settings.streaks.q',
        answerKey: 'guide.settings.streaks.a',
        covers: [groups, settingsPage, 'web/src/components/settings/streaks-row.tsx'],
      },
      {
        id: 'settings-looks',
        questionKey: 'guide.settings.looks.q',
        answerKey: 'guide.settings.looks.a',
        covers: [groups, appearanceCard, languageCard],
      },
      {
        id: 'settings-sign-out',
        questionKey: 'guide.settings.signOut.q',
        answerKey: 'guide.settings.signOut.a',
        covers: ['web/src/components/app-shell.tsx', accountCard, groups],
      },
    ],
  },
  account: {
    nameKey: 'settings.group.account',
    ledeKey: 'guide.account.lede',
    entries: [
      {
        id: 'account-sign-out',
        questionKey: 'guide.account.signOut.q',
        answerKey: 'guide.account.signOut.a',
        target: 'account',
        covers: [accountCard, 'web/src/lib/auth.ts'],
      },
      {
        id: 'account-lost-phone',
        questionKey: 'guide.account.lostPhone.q',
        answerKey: 'guide.account.lostPhone.a',
        covers: ['web/src/components/settings/two-factor-settings.tsx', 'web/src/pages/login.tsx'],
      },
      {
        id: 'settings-sync',
        questionKey: 'guide.settings.sync.q',
        answerKey: 'guide.settings.sync.a',
        covers: ['web/src/lib/local/mode.ts', deviceData],
      },
    ],
  },
  support: {
    nameKey: 'settings.group.support',
    ledeKey: 'guide.support.lede',
    entries: [
      {
        id: 'support-anonymous',
        questionKey: 'guide.support.anonymous.q',
        answerKey: 'guide.support.anonymous.a',
        covers: ['web/src/components/settings/feedback-form.tsx', 'src/Ember.Core/Services/FeedbackService.cs'],
      },
      {
        id: 'settings-down',
        questionKey: 'guide.settings.down.q',
        answerKey: 'guide.settings.down.a',
        covers: ['web/src/lib/notices.ts', 'web/src/lib/problem.ts', 'web/src/lib/offline-queue.ts'],
      },
      {
        id: 'settings-tech-report',
        questionKey: 'guide.settings.techReport.q',
        answerKey: 'guide.settings.techReport.a',
        values: { window: diagnosticsWindowDays, keep: diagnosticsKeepDays },
        covers: ['web/src/components/settings/diagnostics-sheet.tsx', 'web/src/lib/native/diagnostics.ts', groups],
      },
    ],
  },
  help: {
    nameKey: 'settings.group.help',
    ledeKey: 'guide.help.lede',
    entries: [
      {
        id: 'help-region',
        questionKey: 'guide.help.region.q',
        answerKey: 'guide.help.region.a',
        covers: ['web/src/lib/moment/region.ts', 'web/src/content/crisis-zones.json', crisisLines],
      },
      {
        id: 'help-calls',
        questionKey: 'guide.help.calls.q',
        answerKey: 'guide.help.calls.a',
        covers: [crisisLines],
      },
      {
        id: 'settings-help-right-now',
        questionKey: 'guide.settings.helpRightNow.q',
        answerKey: 'guide.settings.helpRightNow.a',
        covers: [groups, crisisLines],
      },
    ],
  },
  reminders: {
    nameKey: 'settings.group.reminders',
    ledeKey: 'guide.reminders.lede',
    entries: [
      {
        id: 'reminders-when',
        questionKey: 'guide.reminders.when.q',
        answerKey: 'guide.reminders.when.a',
        covers: [policy, plan, dispatch],
      },
      {
        id: 'reminders-where',
        questionKey: 'guide.reminders.where.q',
        answerKey: 'guide.reminders.where.a',
        target: 'push',
        covers: ['src/Ember.Core/Services/ReminderDestinations.cs', plan],
      },
      {
        id: 'reminders-tap',
        questionKey: 'guide.reminders.tap.q',
        answerKey: 'guide.reminders.tap.a',
        covers: [
          'web/src/lib/device-sync.ts',
          'web/src/lib/native/reminders.ts',
          'src/Ember.Bot/Notifications/WebPushReminderChannel.cs',
        ],
      },
      {
        id: 'reminders-second',
        questionKey: 'guide.reminders.second.q',
        answerKey: 'guide.reminders.second.a',
        target: 'second-reminder',
        covers: [policy, dispatch, plan],
      },
      {
        id: 'reminders-weekly',
        questionKey: 'guide.reminders.weekly.q',
        answerKey: 'guide.reminders.weekly.a',
        values: { days: 7 },
        covers: [
          'src/Ember.Bot/Jobs/WeeklySummaryJob.cs',
          'web/src/lib/native/weekly-cheer.ts',
          'mobile/android/app/src/main/kotlin/app/ember/habits/WeeklyCheer.kt',
        ],
      },
    ],
  },
  habitsDays: {
    nameKey: 'settings.group.habits',
    ledeKey: 'guide.habitsDays.lede',
    entries: [
      {
        id: 'habits-days-streaks',
        questionKey: 'guide.habitsDays.streaks.q',
        answerKey: 'guide.habitsDays.streaks.a',
        target: 'streaks',
        covers: ['web/src/components/today/habit-row.tsx', 'web/src/components/history/stat-tiles.tsx', rules],
      },
      {
        id: 'habits-days-grace',
        questionKey: 'guide.habitsDays.grace.q',
        answerKey: 'guide.habitsDays.grace.a',
        values: { max: Math.max(...graceOptions) },
        target: 'grace',
        covers: [rules, 'web/src/lib/models.ts', 'web/src/components/settings/grace-row.tsx'],
      },
      {
        id: 'habits-days-kinds',
        questionKey: 'guide.habitsDays.kinds.q',
        answerKey: 'guide.habitsDays.kinds.a',
        covers: [rules],
      },
      {
        id: 'habits-days-slip',
        questionKey: 'guide.habitsDays.slip.q',
        answerKey: 'guide.habitsDays.slip.a',
        covers: [
          'web/src/components/letgo/slip-sheet.tsx',
          'web/src/components/letgo/try-instead.tsx',
          letGoRules,
        ],
      },
    ],
  },
  languageTime: {
    nameKey: 'settings.group.language',
    ledeKey: 'guide.languageTime.lede',
    entries: [
      {
        id: 'language-time-language',
        questionKey: 'guide.languageTime.language.q',
        answerKey: 'guide.languageTime.language.a',
        target: 'language',
        covers: [languageCard, 'web/src/components/settings/language-picker.tsx'],
      },
      {
        id: 'habits-days-timezone',
        questionKey: 'guide.habitsDays.timezone.q',
        answerKey: 'guide.habitsDays.timezone.a',
        target: 'timezone',
        covers: [timeZones, plan],
      },
      {
        id: 'language-time-day-start',
        questionKey: 'guide.languageTime.dayStart.q',
        answerKey: 'guide.languageTime.dayStart.a',
        covers: [timeZones, timezoneCard, 'web/src/components/settings/time-zone-select.tsx'],
      },
    ],
  },
  journal: {
    nameKey: 'settings.group.journal',
    ledeKey: 'guide.journal.lede',
    entries: [
      {
        id: 'privacy-journal',
        questionKey: 'guide.privacy.journal.q',
        answerKey: 'guide.privacy.journal.a',
        target: 'journal',
        covers: [journalSettings, 'web/src/lib/journal/journal.ts', 'web/src/components/today/note-sheet.tsx'],
      },
      {
        id: 'privacy-passphrase',
        questionKey: 'guide.privacy.passphrase.q',
        answerKey: 'guide.privacy.passphrase.a',
        covers: [journalSettings],
      },
      {
        id: 'privacy-helps',
        questionKey: 'guide.privacy.helps.q',
        answerKey: 'guide.privacy.helps.a',
        target: 'helps',
        covers: [
          'web/src/components/settings/helps-settings.tsx',
          'src/Ember.Core/Services/JournalService.Helps.cs',
          'web/src/pages/moment.tsx',
        ],
      },
    ],
  },
  appearance: {
    nameKey: 'settings.group.appearance',
    ledeKey: 'guide.appearance.lede',
    entries: [
      {
        id: 'appearance-themes',
        questionKey: 'guide.appearance.themes.q',
        answerKey: 'guide.appearance.themes.a',
        target: 'appearance',
        covers: ['web/src/lib/theme.ts', appearanceCard],
      },
      {
        id: 'appearance-light-dark',
        questionKey: 'guide.appearance.lightDark.q',
        answerKey: 'guide.appearance.lightDark.a',
        target: 'color-scheme',
        covers: ['web/src/components/settings/color-scheme-picker.tsx', 'web/src/lib/theme.ts'],
      },
      {
        id: 'appearance-calm',
        questionKey: 'guide.appearance.calm.q',
        answerKey: 'guide.appearance.calm.a',
        target: 'calm-mode',
        covers: ['web/src/calm.css', 'web/src/components/moment/breathing-player.tsx', appearanceCard],
      },
    ],
  },
  privacy: {
    nameKey: 'settings.group.privacy',
    ledeKey: 'guide.privacy.lede',
    entries: [
      {
        id: 'privacy-consent',
        questionKey: 'guide.privacy.consent.q',
        answerKey: 'guide.privacy.consent.a',
        target: 'consent',
        covers: ['web/src/components/settings/consent-card.tsx', 'web/src/pages/consent.tsx'],
      },
      {
        id: 'privacy-export',
        questionKey: 'guide.privacy.export.q',
        answerKey: 'guide.privacy.export.a',
        target: 'export',
        covers: ['web/src/components/settings/export-card.tsx', deviceData, 'src/Ember.Core/Document/DataDocumentBuilder.cs'],
      },
      {
        id: 'privacy-delete',
        questionKey: 'guide.privacy.delete.q',
        answerKey: 'guide.privacy.delete.a',
        target: 'delete',
        covers: ['web/src/components/settings/delete-card.tsx', 'web/src/components/settings/consent-card.tsx', deviceData],
      },
    ],
  },
  fireside: {
    nameKey: 'fireside.title',
    ledeKey: 'guide.fireside.lede',
    entries: [
      {
        id: 'fireside-what',
        questionKey: 'guide.fireside.what.q',
        answerKey: 'guide.fireside.what.a',
        values: { friends: firesideLimits.friends },
        covers: [
          'web/src/pages/fireside.tsx',
          'web/src/components/fireside/fireside-settings.tsx',
          'web/src/lib/fireside-limits.ts',
        ],
      },
      {
        id: 'fireside-sees',
        questionKey: 'guide.fireside.sees.q',
        answerKey: 'guide.fireside.sees.a',
        covers: ['web/src/pages/fireside-friend.tsx', 'src/Ember.Core/Services/FiresideService.cs'],
      },
      {
        id: 'fireside-codes',
        questionKey: 'guide.fireside.codes.q',
        answerKey: 'guide.fireside.codes.a',
        values: { length: firesideLimits.codeLength, minutes: firesideLimits.codeMinutes },
        covers: ['web/src/components/fireside/add-friend.tsx', 'src/Ember.Core/Services/FiresideService.cs'],
      },
    ],
  },
};

/**
 * The app routes with a guide, in match order (`/history/export` before `/history/:habitId`, which would take it for a
 * habit). A route not listed here, like `/history/year`, gets none. Every
 * Settings group page has its own guide; the Settings overview guide is for the group list at `/settings`, which only
 * phones show (wider screens open the first group). The older `/settings/feedback` gets none; it moves on to
 * `/settings/support`.
 */
export const guideRoutes: { path: string; screen: GuideScreen | null }[] = [
  { path: '/today', screen: 'today' },
  { path: '/history', screen: 'history' },
  { path: '/history/year', screen: null },
  { path: '/history/export', screen: 'pdfExport' },
  { path: '/history/:habitId', screen: 'history' },
  { path: '/habits/new', screen: 'habit' },
  { path: '/habits/:id/edit', screen: 'habit' },
  { path: '/routines', screen: 'routines' },
  { path: '/settings', screen: 'settings' },
  { path: '/settings/account', screen: 'account' },
  { path: '/settings/language', screen: 'languageTime' },
  { path: '/settings/privacy', screen: 'privacy' },
  { path: '/settings/reminders', screen: 'reminders' },
  { path: '/settings/habits', screen: 'habitsDays' },
  { path: '/settings/journal', screen: 'journal' },
  { path: '/settings/appearance', screen: 'appearance' },
  { path: '/settings/support', screen: 'support' },
  { path: '/settings/people', screen: 'fireside' },
  { path: '/settings/help', screen: 'help' },
  { path: '/fireside', screen: 'fireside' },
  { path: '/fireside/:id', screen: 'fireside' },
];

/** The guide for the screen at `pathname`, or null when that screen has none. */
export function guideFor(pathname: string): Guide | null {
  const screen = guideRoutes.find((route) => matchPath(route.path, pathname))?.screen;
  return screen ? guides[screen] : null;
}
