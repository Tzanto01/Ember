import type { ApiClient } from './api-client';
import type { AuthService } from './auth';
import { isDayEdit } from './device-store';
import { reminderNames } from './native/reminder-names';
import { checkInTarget, doneAction, type Reminders } from './native/reminders';
import { weeklyCheerOn, type WeeklyCheer } from './native/weekly-cheer';
import { capacitorWidget } from './native/widget';
import { localModeOn } from './local/mode';
import { browserTimeZone } from './local-date';
import { navigate } from './navigation';
import type { OfflineQueue } from './offline-queue';
import { Store } from './store';
import { themeApplied } from './theme';
import type { HabitTimer } from './timer/habit-timer';

/**
 * Keeps the device in step with the account: replays queued offline day edits when the user is known, when an
 * edit is queued, when the browser comes back online and (native) when the app resumes; in the native build
 * (`reminders` set) it also re-reads `me` on resume and rebuilds the local reminders after every sync and
 * whenever `me` holds a new time zone, second reminder setting or Today order, or the theme changes (the reminder icon follows
 * its colour). When a user is known whose zone was never set, it sends the device's zone (not UTC) once per user
 * on this device (a failure waits for the next app start). Native "Done" taps on a reminder this app issued, each accepted once ({@link Reminders.takeIssued}),
 * and widget row taps check in through {@link Reminders.checkIn} and open Today (a widget tap with `open: true` only opens Today
 * at that habit); a plain tap on a habit reminder opens Today
 * at that habit (`/today?habit=<id>`). With `cheer` set it hands the weekly cheer to the phone along with every
 * reminder rebuild, when the setting changes, on sign-out and whenever the app leaves the foreground.
 */
export class DeviceSync {
  private userId: string | null = null;
  private timeZone: string | null = null;
  private secondMinutes: number | null = null;
  private withdrawn = false;
  private todayOrder = 'null';

  /** The device's habit timer, re-read when the app resumes; set by the composition root. */
  timer: Pick<HabitTimer, 'check'> | null = null;
  /** Native build only: the weekly cheer, handed to the phone with the reminders and when the app leaves the foreground; set by the composition root. */
  cheer: Pick<WeeklyCheer, 'push'> | null = null;

  /** Bumps after a replay sent or dropped something, so screens can reload. */
  readonly synced = new Store(0);
  /** Queued edits dropped since the app started (404, a day outside the editable range, or a body the server refused). */
  readonly dropped = new Store(0);
  /** The habit just checked in from a reminder or the widget (native), for a short confirmation; null when none. */
  readonly nativeCheckIn = new Store<{ name: string } | null>(null);

  constructor(
    private readonly auth: AuthService,
    private readonly api: ApiClient,
    private readonly queue: OfflineQueue,
    private readonly reminders: Reminders | null,
  ) {
    auth.me.subscribe(() => this.follow());
    queue.added.subscribe(() => void this.sync());
    if (reminders) {
      themeApplied.subscribe(() => this.rebuildReminders());
      reminderNames.subscribe(() => this.rebuildReminders());
      weeklyCheerOn.subscribe(() => this.pushCheer());
    }
    this.follow();
  }

  /** Registers the online listener and, in the native build, the resume and notification-tap listeners. */
  start(): void {
    window.addEventListener('online', () => void this.sync());
    if (this.reminders) void this.listenNative();
  }

  /**
   * Replays the signed-in user's queue, then (native) the widget's pending check-ins ({@link Reminders.replayWidget}, after
   * the queue so a queued count can't lower one) and rebuilds the reminders, unless the user left meanwhile. Never throws.
   */
  async sync(): Promise<void> {
    const me = this.auth.me.get();
    if (!me || this.auth.leaving) return;
    const result = await this.queue
      .replay(me.id, (edit) =>
        isDayEdit(edit) ? this.api.sendDayEdit(edit, me.id) : this.api.sendNoteEdit(edit, me.id),
      )
      .catch(() => null);
    if (result?.dropped) this.dropped.update((count) => count + result.dropped);
    if (result && (result.sent || result.dropped)) this.synced.update((count) => count + 1);
    if (this.auth.leaving || this.auth.me.get()?.id !== me.id) return;
    await this.reminders?.replayWidget(me.id, me.timezone, this.queue);
    this.rebuildReminders();
  }

  /**
   * Native build only: rebuilds the local reminders for the signed-in user, or pauses them while the consent is withdrawn;
   * does nothing while the device is being wiped ({@link AuthService.leaving}).
   */
  rebuildReminders(): void {
    this.pushCheer();
    const me = this.auth.me.get();
    if (!this.reminders || !me || this.auth.leaving) return;
    void (me.consent?.withdrawnAt
      ? this.reminders.pause()
      : this.reminders.rebuild(me.id, me.timezone, me.secondReminderMinutes, me.todayOrder ?? null));
  }

  /**
   * Native build only: hands the weekly cheer to the phone for the signed-in user (no-account mode makes its text
   * from the device data now), or turns it off when the setting is off, nobody is signed in for certain or the
   * consent is withdrawn. While `me` hasn't loaded (an offline start) and while the device is being wiped (which
   * clears the cheer with the widget) it leaves the phone's cheer as it is. Never throws.
   */
  pushCheer(): void {
    if (!this.cheer || this.auth.leaving) return;
    const me = this.auth.me.get();
    if (!me && weeklyCheerOn.get() && !this.auth.knownSignedOut()) return;
    void this.cheer.push(me && !me.consent?.withdrawnAt ? { timeZone: me.timezone, local: localModeOn() } : null);
  }

  private follow(): void {
    const me = this.auth.me.get();
    const id = me?.id ?? null;
    if (id !== this.userId) {
      this.userId = id;
      this.queue.userId.set(id);
      this.nativeCheckIn.set(null);
      this.dropped.set(0);
      if (id) void this.queue.refreshCount(id).then(() => this.sync());
      if (id && !me?.timezoneSet) void this.claimTimeZone(id);
      if (!id) this.pushCheer();
    }
    const timeZone = me?.timezone ?? null;
    const secondMinutes = me?.secondReminderMinutes ?? null;
    const withdrawn = !!me?.consent?.withdrawnAt;
    const todayOrder = JSON.stringify(me?.todayOrder ?? null);
    if (timeZone !== this.timeZone || secondMinutes !== this.secondMinutes || withdrawn !== this.withdrawn || todayOrder !== this.todayOrder) {
      this.timeZone = timeZone;
      this.secondMinutes = secondMinutes;
      this.withdrawn = withdrawn;
      this.todayOrder = todayOrder;
      this.rebuildReminders();
    }
  }

  private async claimTimeZone(id: string): Promise<void> {
    const timezone = browserTimeZone();
    const claimed = `ember.tzClaimed.${id}`;
    if (!timezone || timezone === 'UTC' || timezone === 'Etc/UTC' || localStorage.getItem(claimed)) return;
    const me = await this.api.updateMe({ timezone }).catch(() => null);
    if (!me) return;
    localStorage.setItem(claimed, '1');
    if (this.auth.me.get()?.id === id) this.auth.setMe(me);
  }

  private async listenNative(): Promise<void> {
    const { App } = await import('@capacitor/app');
    await App.addListener('pause', () => this.pushCheer());
    await App.addListener('resume', () => {
      this.timer?.check();
      void (async () => {
        await this.auth.loadMe(true).catch(() => null);
        await this.sync();
      })();
    });
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    await LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      const { id } = event.notification;
      const extra: unknown = event.notification.extra;
      const done = event.actionId === doneAction && !!this.reminders?.takeIssued(id, extra);
      void this.checkIn(done ? extra : null, event.actionId === doneAction ? null : extra);
    });
    const { EmberWidget } = await capacitorWidget();
    await EmberWidget.addListener('widgetTap', (tap) =>
      (tap as { open?: unknown } | null)?.open === true ? void this.checkIn(null, tap) : void this.checkIn(tap),
    );
  }

  /**
   * Checks in `extra` (validated by {@link Reminders.checkIn}) for the signed-in user, then opens Today, at the
   * habit of `tapped` when that is one of the user's habit reminders.
   */
  private async checkIn(extra: unknown, tapped: unknown = null): Promise<void> {
    const me = this.auth.me.get() ?? (await this.auth.loadMe().catch(() => null));
    const name = me && extra ? await this.reminders?.checkIn(me.id, me.timezone, extra, this.queue) : null;
    const habitId = me && tapped ? (await checkInTarget(tapped, me.id, this.reminders?.handOverIds))?.habitId : undefined;
    const letGo = !!habitId && (tapped as { letGo?: unknown }).letGo === true;
    navigate(letGo ? `/history/${habitId}` : habitId ? `/today?habit=${habitId}` : '/today');
    if (name) this.nativeCheckIn.set({ name });
  }
}
