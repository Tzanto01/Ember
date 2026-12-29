import { t } from '../i18n';
import { addDays, type DayClock, userDay, weekdayIndex } from '../local-date';
import type { LocalDateString, WeeklyStats } from '../models';
import { Store } from '../store';
import { weeklyCardText } from '../weekly';
import { capacitorWidget, type EmberWidgetPlugin, type WeeklyCheerText } from './widget';

const key = 'ember.weeklyCheer';

/**
 * Per-device setting "Weekly cheer" (Android app only), off by default and persisted in localStorage: on Sunday at
 * 9:00 in the account's zone, or when their day ends if that is later (the Discord weekly summary's hour), the phone posts the "Last 7 days" card's text.
 * Reset by `AuthService.wipeDevice()` (sign-out, account deletion); `DeviceSync` hands it to the phone when it changes.
 */
export const weeklyCheerOn = new Store<boolean>(localStorage.getItem(key) === '1');

weeklyCheerOn.subscribe(() => {
  if (weeklyCheerOn.get()) localStorage.setItem(key, '1');
  else localStorage.removeItem(key);
});

/** The Sundays whose cheer may still come at `now`: the user's today on a Sunday, and the next Sunday. */
export function cheerSundays(now: number, clock: DayClock): LocalDateString[] {
  const today = userDay(now, clock);
  const weekday = weekdayIndex(today);
  return weekday === 6 ? [today, addDays(today, 7)] : [addDays(today, 6 - weekday)];
}

/** Who the cheer is for: the account's clock, and whether the device data (no account) makes the text. */
export interface CheerTarget extends DayClock {
  local: boolean;
}

/**
 * Hands the weekly cheer to the phone. With an account the phone fetches the week itself at send time; without one
 * this makes the text for each coming Sunday from the device data ({@link cheerSundays}), only for a Sunday whose card
 * Today would show.
 */
export class WeeklyCheer {
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly week: (
      date: LocalDateString,
    ) => Promise<{ weekly: WeeklyStats; show: boolean }>,
    private readonly widget: () => Promise<{ EmberWidget: EmberWidgetPlugin }> = capacitorWidget,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Turns the phone's cheer off (`target` null, or the setting off) or on for `target`. Pushes run one after another,
   * each with the setting as it is then. Never throws.
   */
  push(target: CheerTarget | null): Promise<void> {
    this.chain = this.chain.then(() => this.run(target)).catch(() => undefined);
    return this.chain;
  }

  private async run(target: CheerTarget | null): Promise<void> {
    const { EmberWidget } = await this.widget();
    if (typeof EmberWidget.setWeeklyCheer !== 'function') return;
    if (!target || !weeklyCheerOn.get()) {
      await EmberWidget.setWeeklyCheer({ on: false });
      return;
    }
    const texts: WeeklyCheerText[] = [];
    if (target.local) {
      for (const date of cheerSundays(this.now(), target)) {
        const { weekly, show } = await this.week(date);
        if (show) texts.push({ date, title: t('weekly.heading'), body: weeklyCardText(weekly) });
      }
    }
    await EmberWidget.setWeeklyCheer({
      on: true,
      timeZone: target.timeZone,
      dayEndHour: target.dayEndHour,
      account: !target.local,
      texts,
    });
  }
}
