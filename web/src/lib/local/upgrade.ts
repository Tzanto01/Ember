import type { ApiClient } from '../api-client';
import type { AuthService } from '../auth';
import type { DeviceStore } from '../device-store';
import type { DataDocument } from '../document/types';
import { deviceDocument } from '../document/write';
import type { JournalService } from '../journal/journal';
import { JournalLockedError } from '../journal/types';
import { type ApiError, asApiError, problemToMessage } from '../problem';
import { earliestStart } from './backend';
import type { LocalMode } from './mode';
import { habitStartDate } from './rules';
import type { LocalStore } from './store';
import type {
  LocalData,
  LocalHabitNote,
  LocalNote,
  UpgradeApi,
  UpgradeProgress,
  UpgradeResult,
  UpgradeSummary,
} from './types';
import { deviceLanguage, t } from '../i18n';

/** The `detail` of the API's 409 `conflict` when the account isn't empty (`ImportEndpoints.NotEmptyMessage`). */
export const notEmptyDetail =
  'Import only works into an account without habits, routines, moods or journal entries.';

/** The `detail` of the API's 409 `conflict` when a record of the file belongs to another account (`ImportEndpoints.ForeignIdMessage`). */
export const foreignIdDetail = "This file can't be imported into this account.";

function isConflict(error: ApiError, detail: string): boolean {
  return error.status === 409 && error.type === 'conflict' && error.problem?.detail === detail;
}

/**
 * Day notes and low days the account can't take (dated before the earliest habit start, or all of them without
 * habits), and habit notes dated before their habit's start.
 */
function leftOut(data: LocalData): {
  notes: LocalNote[];
  lowDays: string[];
  habitNotes: LocalHabitNote[];
} {
  const start = earliestStart(data);
  const before = (date: string) => start === null || date < start;
  const starts = new Map(data.habits.map((h) => [h.id, habitStartDate(h, data.profile.timezone)]));
  return {
    notes: data.notes.filter((n) => before(n.date)),
    lowDays: data.lowDays.filter(before),
    habitNotes: (data.habitNotes ?? []).filter(
      (n) => !starts.has(n.habitId) || n.date < starts.get(n.habitId)!,
    ),
  };
}

/** The import body: the device's data document, keeping its ids, without what the account can't take. */
function importDocument(data: LocalData): DataDocument {
  const out = leftOut(data);
  return deviceDocument({
    ...data,
    notes: data.notes.filter((n) => !out.notes.includes(n)),
    lowDays: data.lowDays.filter((d) => !out.lowDays.includes(d)),
    habitNotes: (data.habitNotes ?? []).filter((n) => !out.habitNotes.includes(n)),
  });
}

function failed(message: string): UpgradeResult {
  return { ok: false, reason: 'failed', message };
}

function holdsData(data: LocalData): boolean {
  return [
    data.habits,
    data.logs,
    data.lowDays,
    data.routines,
    data.moods,
    data.notes,
    data.habitNotes ?? [],
  ].some((list) => list.length > 0);
}

/**
 * "Create an account and keep my data": moves the device data into the signed-in account, then removes the device copy
 * (with a recovery code, all but the code until it is acknowledged). In order: an account holding habits of its own
 * stops the move before anything changes, the device settings and time zone go to the account (`PATCH /api/me`), the
 * private journal key is made when it is chosen, and one `POST /api/me/import`
 * sends the whole data document with the device's ids, its journal encrypted on the device whenever the account's
 * journal is private or the private journal was chosen in this move (if the account can't be read back with the key
 * then, it stops before sending). A retry after a lost answer sends the same records again, which the account stores once; nothing
 * local is deleted on any failure.
 */
export class UpgradeService implements UpgradeApi {
  constructor(
    private readonly store: LocalStore,
    private readonly api: Pick<ApiClient, 'importData' | 'listHabits' | 'updateMe'>,
    private readonly auth: Pick<AuthService, 'me'>,
    private readonly journal: Pick<JournalService, 'state' | 'enable' | 'sealRecords'>,
    private readonly device: Pick<DeviceStore, 'clearUser'>,
    private readonly localMode: Pick<LocalMode, 'mode' | 'finishUpgrade'>,
  ) {}

  async summary(): Promise<UpgradeSummary | null> {
    const data = await this.store.load().catch(() => null);
    if (!data || (data.upgrade?.finished && !holdsData(data))) return null;
    const out = leftOut(data);
    return {
      habits: data.habits.length,
      checkIns: data.logs.length,
      notes: data.notes.length + (data.habitNotes?.length ?? 0),
      moods: data.moods.length,
      leftOut: { notes: out.notes.length, habitNotes: out.habitNotes.length, lowDays: out.lowDays.length },
    };
  }

  async pendingRecoveryCode(): Promise<string | null> {
    const data = await this.store.load().catch(() => null);
    const progress = data?.upgrade;
    if (!data || !progress?.finished || holdsData(data)) return null;
    return progress.userId === this.auth.me.get()?.id ? progress.recoveryCode : null;
  }

  async acknowledge(): Promise<void> {
    const userId = (await this.store.load())?.profile.userId;
    await this.store.clear();
    if (userId) await this.device.clearUser(userId).catch(() => undefined);
    this.localMode.finishUpgrade();
  }

  async run(
    options: { privateJournal?: { passphrase: string | null; remember: boolean; password?: string } } = {},
  ): Promise<UpgradeResult> {
    const me = this.auth.me.get();
    if (this.localMode.mode.get() !== 'upgrading' || !me) return failed(t('upgrade.error.signIn'));
    const data = await this.store.load().catch(() => null);
    if (!data) return failed(t('upgrade.error.nothing'));
    const secret = options.privateJournal;
    if (data.upgrade?.finished && data.upgrade.userId !== me.id)
      return failed(t('upgrade.error.movedElsewhere'));

    let progress: UpgradeProgress =
      data.upgrade?.userId === me.id
        ? data.upgrade
        : { userId: me.id, journalEnabled: false, recoveryCode: null };
    if (progress.finished) {
      if (holdsData(data)) {
        return failed(t('upgrade.error.recoveryFirst'));
      }
      return { ok: true, recoveryCode: progress.recoveryCode };
    }
    const save = async (change: Partial<UpgradeProgress>) => {
      progress = { ...progress, ...change };
      const next = progress;
      await this.store.update((d) => ({ ...d, upgrade: next }));
    };

    let importing = false;
    try {
      const own = new Set(data.habits.map((h) => h.id));
      if ((await this.api.listHabits()).some((h) => !own.has(h.id))) {
        return { ok: false, reason: 'conflict', message: t('upgrade.error.conflict') };
      }
      const { profile } = data;
      const updated = await this.api.updateMe({
        timezone: profile.timezone,
        graceDaysPerWeek: profile.graceDaysPerWeek,
        showStreaks: profile.showStreaks ?? true,
        calmMode: profile.calmMode ?? false,
        offerHabitNote: profile.offerHabitNote ?? false,
        suggestPictures: profile.suggestPictures ?? true,
        units: profile.units ?? 'metric',
        dayEndHour: profile.dayEndHour ?? 0,
        language: deviceLanguage(),
        ...(profile.theme ? { theme: profile.theme } : {}),
      });
      const current = this.auth.me.get();
      if (updated?.language && current && updated.id === current.id)
        this.auth.me.set({ ...current, language: updated.language, calmMode: updated.calmMode });

      if (secret && !progress.journalEnabled) {
        let recoveryCode: string | null = null;
        if (!this.auth.me.get()?.journal.encrypted) {
          ({ recoveryCode } = await this.journal.enable(
            secret.passphrase,
            secret.remember,
            secret.password,
          ));
        }
        await save({ journalEnabled: true, recoveryCode });
      }

      let doc = importDocument(data);
      const journal = this.auth.me.get()?.journal;
      const sealed = journal?.encrypted ? !journal.turningOff : !!secret || progress.journalEnabled;
      if (sealed) {
        if (this.journal.state.get() !== 'unlocked') throw new JournalLockedError();
        doc = {
          ...doc,
          ...(await this.journal.sealRecords({
            moods: doc.moods ?? [],
            dayNotes: doc.dayNotes ?? [],
            habitNotes: doc.habitNotes ?? [],
            habits: doc.habits ?? [],
          })),
        };
      }
      importing = true;
      await this.api.importData(doc);
      importing = false;

      if (progress.recoveryCode) {
        const finished = { ...progress, finished: true };
        await this.store.update((d) => ({
          ...d,
          habits: [],
          logs: [],
          slips: [],
          madeIt: [],
          lowDays: [],
          routines: [],
          moods: [],
          notes: [],
          habitNotes: [],
          upgrade: finished,
        }));
        await this.device.clearUser(data.profile.userId).catch(() => undefined);
        return { ok: true, recoveryCode: progress.recoveryCode };
      }
      await this.store.clear();
      await this.device.clearUser(data.profile.userId).catch(() => undefined);
      this.localMode.finishUpgrade();
      return { ok: true, recoveryCode: null };
    } catch (error) {
      if (error instanceof JournalLockedError) return failed(t('upgrade.error.locked'));
      if (error instanceof RangeError) return failed(error.message);
      const apiError = asApiError(error);
      if (importing && isConflict(apiError, notEmptyDetail))
        return { ok: false, reason: 'conflict', message: t('upgrade.error.conflict') };
      if (importing && isConflict(apiError, foreignIdDetail))
        return failed(t('upgrade.error.movedElsewhere'));
      if (apiError.status === 403 && apiError.type === 'consent_required') {
        return { ok: false, reason: 'consent', message: problemToMessage(apiError).message };
      }
      return failed(problemToMessage(apiError).message);
    }
  }
}
