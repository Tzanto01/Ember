import { type DayEdit, type NoteEdit, withDayEdit } from './device-store';
import type { HelpsBody, StoredHelps } from './helps/types';
import { type Http, longRequestTimeoutMs } from './http';
import { currentLanguage } from './i18n';
import { uuidv7 } from './ids';
import { derivedIds, type HandOverIds } from './local/legacy-ids';
import {
  type AnyHabit,
  type Credentials,
  type DayEntry,
  type DayNoteBody,
  type DayStat,
  type DeleteAccountRequest,
  type EncryptedBlob,
  type EmailCode,
  type ExportFormat,
  type FeedbackRequest,
  type Habit,
  isLetGo,
  type HabitNoteBody,
  type HabitPatch,
  type HabitTemplate,
  type JournalKey,
  type JournalKeyPut,
  type JournalLink,
  type JournalLinkCreated,
  type JournalLinkKey,
  type JournalLinkPublicKey,
  type LetGoHabit,
  type LocalDateString,
  type MadeItDay,
  type Me,
  type MePatch,
  type MergePreview,
  type MoodPatchBody,
  type NewHabit,
  type NewMoodBody,
  type NewRoutine,
  type PillSlotWas,
  type PushSubscriptionRequest,
  type ReminderDestination,
  type ResetPasswordRequest,
  type Routine,
  type RoutinePatch,
  type SlipDay,
  type SlipReason,
  type StoredDayNote,
  type StoredHabitNote,
  type StoredMood,
  type TipId,
  type TwoFactorSetup,
  type TwoFactorStatus,
  type WeeklyStats,
} from './models';
import type { OfflineQueue } from './offline-queue';
import { asApiError, problemToMessage } from './problem';

/** A downloaded export file. */
export interface ExportFile {
  blob: Blob;
  fileName: string;
}

/**
 * Reads and writes the pill slot text of habits kept in Private mode (contract "Private mode v1.43"); `JournalService`
 * provides it. A habit read here has its slots' names and notes filled in; a write that carries slot text leaves it
 * only sealed.
 */
export interface HabitCodec {
  /** `habit` with its sealed slot text read into `pillSlots`; `habit` itself when it holds none or the journal is locked. */
  openHabit<T extends AnyHabit>(habit: T): Promise<T>;
  /** `body` as the server takes it while Private mode is on: slot text sealed into `pillSlotText`, the slots' names and notes blank. */
  sealNewHabit(body: NewHabit): Promise<NewHabit>;
  sealHabitPatch(patch: HabitPatch): Promise<HabitPatch>;
}

const seg = encodeURIComponent;

/** `me` with a plain-journal `journal` when an API before v1.7 left it out. */
function withJournal(me: Me): Me {
  return me && !me.journal
    ? { ...me, journal: { encrypted: false, turningOff: false, plaintextLeft: 0, encryptedLeft: 0 } }
    : me;
}

/** No answer from the API: a network error (status 0), or the service worker's own 504 without a problem body. */
export function unreachable(error: unknown): boolean {
  const apiError = asApiError(error);
  return apiError.status === 0 || (apiError.status === 504 && !apiError.problem);
}

function range(from?: LocalDateString, to?: LocalDateString): Record<string, string | undefined> {
  return { from: from || undefined, to: to || undefined };
}

/**
 * One method per endpoint of API contract v1. Every method returns a Promise and rejects with an
 * `ApiError` (see `problem.ts`); use `problemToMessage` for the copy. Session state lives in `AuthService`;
 * the client only remembers the habits it last saw, so a day edit made offline can be queued (contract
 * "Offline day edits") and answered optimistically.
 */
export class ApiClient {
  private readonly known = new Map<string, Habit>();

  /** Called with every habit list loaded; set by the composition root. */
  onHabits: ((habits: AnyHabit[]) => void) | null = null;
  /**
   * Called after a day edit that added to a day's check-ins was sent or queued (on a day whose count isn't known, one
   * that reaches `timesPerDay`); set by the composition root.
   */
  onCheckIn: ((habitId: string, date: LocalDateString) => void) | null = null;
  /** Reads and seals pill slot text; set by the composition root. */
  habitCodec: HabitCodec | null = null;
  /** Resolves the old int ids that queued edits from before v1.34 carry; set by the composition root. */
  handOverIds: HandOverIds = derivedIds;

  constructor(
    private readonly http: Http,
    private readonly offline: OfflineQueue,
  ) {}

  private async readHabit<T extends AnyHabit>(habit: T): Promise<T> {
    return this.habitCodec && habit.pillSlotText ? this.habitCodec.openHabit(habit) : habit;
  }

  private remember<T extends AnyHabit>(habit: T): T {
    const any: AnyHabit = habit;
    if (!isLetGo(any)) this.known.set(any.id, any);
    return habit;
  }

  /** `GET /api/auth/antiforgery`: sets the `XSRF-TOKEN` cookie. Prefer `AuthService.refreshAntiforgery()`. */
  antiforgery(): Promise<void> {
    return this.http.request('GET', '/api/auth/antiforgery');
  }

  /**
   * `POST /api/auth/register`: 200 for any well-formed input, whether or not the address is taken. `signupKey` goes in
   * `X-Ember-Signup-Key` and ties the emailed code to this device.
   */
  register(body: Credentials, signupKey: string): Promise<void> {
    return this.http.request('POST', '/api/auth/register', { body, headers: { 'X-Ember-Signup-Key': signupKey } });
  }

  /**
   * `POST /api/auth/login` with `useCookies` (stay signed in) or `useSessionCookies`. Prefer `AuthService.login()`.
   * A right password without a needed code answers 401 `RequiresTwoFactor`; send `twoFactorCode` or
   * `twoFactorRecoveryCode` in `body` then.
   */
  login(body: Credentials, staySignedIn: boolean): Promise<void> {
    const params = { [staySignedIn ? 'useCookies' : 'useSessionCookies']: 'true' };
    return this.http.request('POST', '/api/auth/login', { body, params });
  }

  /** `POST /api/auth/confirmEmail` (v1.2): needs the password chosen at sign-up; 401 for a bad or expired code or a wrong password. */
  confirmEmail(userId: string, code: string, password: string): Promise<void> {
    return this.http.request('POST', '/api/auth/confirmEmail', {
      body: { userId, code, password },
    });
  }

  /**
   * `POST /api/auth/confirm-email-code?useCookies=true`: confirms the email with the emailed 6-digit code and signs the
   * browser in with the cookie. Send `email` or `userId`, and this device's `signupKey`; another device needs the
   * `password` (401 `password_required`). Any other failure is 401 `invalid_code`. Prefer
   * `AuthService.confirmEmailCode()`.
   */
  confirmEmailCode(body: EmailCode): Promise<void> {
    return this.http.request('POST', '/api/auth/confirm-email-code', { body, params: { useCookies: 'true' } });
  }

  /** `POST /api/auth/resendConfirmationEmail`: always 200. Sends this device's `signupKey` for that address when given. */
  resendConfirmationEmail(email: string, signupKey?: string | null): Promise<void> {
    return this.http.request('POST', '/api/auth/resendConfirmationEmail', {
      body: { email },
      headers: { 'X-Ember-Signup-Key': signupKey ?? undefined },
    });
  }

  /** `POST /api/auth/forgotPassword`: always 200. */
  forgotPassword(email: string): Promise<void> {
    return this.http.request('POST', '/api/auth/forgotPassword', { body: { email } });
  }

  /** `POST /api/auth/resetPassword`: 400 validation with Identity codes on failure. */
  resetPassword(body: ResetPasswordRequest): Promise<void> {
    return this.http.request('POST', '/api/auth/resetPassword', { body });
  }

  /** `POST /api/auth/logout`. Prefer `AuthService.logout()`. */
  logout(): Promise<void> {
    return this.http.request('POST', '/api/auth/logout');
  }

  /** `POST /api/auth/logout-everywhere`: ends every session on every device. Prefer `AuthService.logout(true)`. */
  logoutEverywhere(): Promise<void> {
    return this.http.request('POST', '/api/auth/logout-everywhere');
  }

  /**
   * URL for a full-page navigation to Discord sign-in, with the shown language for a new account. `returnUrl` must already
   * be a safe local path.
   */
  discordLoginUrl(returnUrl: string): string {
    return `/api/auth/discord/login?returnUrl=${seg(returnUrl)}&language=${currentLanguage()}`;
  }

  /** `POST /api/auth/discord/2fa`: finishes a Discord sign-in that ended on `/login?step=2fa`. */
  discordTwoFactor(body: { code?: string; recoveryCode?: string }): Promise<void> {
    return this.http.request('POST', '/api/auth/discord/2fa', { body });
  }

  /** `POST /api/auth/discord/link/start`: checks the password and allows one link from this browser for five minutes. */
  startDiscordLink(password: string): Promise<void> {
    return this.http.request('POST', '/api/auth/discord/link/start', { body: { password } });
  }

  /**
   * URL for a full-page navigation that links Discord to the signed-in account. An account with a password needs
   * `startDiscordLink` first, else it ends on `/settings?discord=password`.
   */
  discordLinkUrl(): string {
    return '/api/auth/discord/link';
  }

  /** `DELETE /api/me/discord`: 409 `conflict` without a password and confirmed email. */
  unlinkDiscord(): Promise<void> {
    return this.http.request('DELETE', '/api/me/discord');
  }

  /** `GET /api/account/merge`: 404 when no merge is pending. */
  getMergePreview(): Promise<MergePreview> {
    return this.http.request('GET', '/api/account/merge');
  }

  /** `POST /api/account/merge`: needs consent. */
  confirmMerge(): Promise<void> {
    return this.http.request('POST', '/api/account/merge');
  }

  /** `DELETE /api/account/merge`: cancels the pending merge. */
  cancelMerge(): Promise<void> {
    return this.http.request('DELETE', '/api/account/merge');
  }

  /** `GET /api/me`. Prefer `AuthService.me` for the cached value. */
  async getMe(): Promise<Me> {
    return withJournal(await this.http.request<Me>('GET', '/api/me'));
  }

  /** `PATCH /api/me`. Call `AuthService.setMe()` with the result. */
  async updateMe(patch: MePatch): Promise<Me> {
    return withJournal(await this.http.request<Me>('PATCH', '/api/me', { body: patch }));
  }

  /** `PUT /api/me/today-order`: null goes back to the automatic order; resolves the order the server kept. */
  async setTodayOrder(order: string[] | null): Promise<string[] | null> {
    return (await this.http.request<{ order: string[] | null }>('PUT', '/api/me/today-order', { body: { order } })).order;
  }

  /** `PUT /api/me/tips/{id}` → 204: marks the tip seen (idempotent). */
  markTipSeen(id: TipId): Promise<void> {
    return this.http.request('PUT', `/api/me/tips/${encodeURIComponent(id)}`);
  }

  /** `POST /api/me/consent`: 400 unless `policyVersion` is the current one and `ageConfirmed` is true. Cancels a withdrawal. */
  giveConsent(policyVersion: string, ageConfirmed: boolean): Promise<void> {
    return this.http.request('POST', '/api/me/consent', { body: { policyVersion, ageConfirmed } });
  }

  /** `POST /api/me/consent/withdraw` → 204 (idempotent): Ember saves nothing new and deletes the health data after 30 days. */
  withdrawConsent(): Promise<void> {
    return this.http.request('POST', '/api/me/consent/withdraw');
  }

  /** `POST /api/me/consent/decline` → 204: "No thanks" on the consent step, which starts the same 30 days. */
  declineConsent(): Promise<void> {
    return this.http.request('POST', '/api/me/consent/decline');
  }

  /** `POST /api/me/dm-reminders/resume`. */
  resumeDmReminders(): Promise<void> {
    return this.http.request('POST', '/api/me/dm-reminders/resume');
  }

  /** `POST /api/me/widget-key` (native build, bearer only): a new key for widget check-ins, replacing this session's earlier one. */
  createWidgetKey(): Promise<{ key: string }> {
    return this.http.request('POST', '/api/me/widget-key');
  }

  /** `GET /api/me/export`: the file as a blob. Pass the result to `saveFile()`. */
  async exportData(format: ExportFormat): Promise<ExportFile> {
    const { blob, headers } = await this.http.download('/api/me/export', { format }, longRequestTimeoutMs);
    const disposition = headers.get('Content-Disposition') ?? '';
    const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
    const fileName = match ? decodeURIComponent(match[1]) : `ember-export.${format}`;
    return { blob, fileName };
  }

  /**
   * `POST /api/me/import` (v1.7): moves device data (the JSON export format v2) into an account without habits. All or
   * nothing; 409 `conflict` when the account already has habits, 403 `consent_required` without consent.
   */
  importData(body: unknown): Promise<void> {
    return this.http.request('POST', '/api/me/import', { body, timeoutMs: longRequestTimeoutMs });
  }

  /** `POST /api/me/delete`: deletes everything and signs out. */
  deleteAccount(body: DeleteAccountRequest): Promise<void> {
    return this.http.request('POST', '/api/me/delete', { body, timeoutMs: longRequestTimeoutMs });
  }

  /** `GET /api/habits`. */
  async listHabits(): Promise<AnyHabit[]> {
    const habits = await this.http.request<AnyHabit[]>('GET', '/api/habits');
    const seen = (await Promise.all(habits.map((habit) => this.readHabit(habit)))).map((habit) => this.remember(habit));
    this.onHabits?.(seen);
    return seen;
  }

  /** The build habit `id` as the app last saw it, queued edits included; null when it didn't yet. */
  seen(id: string): Habit | null {
    return this.known.get(id) ?? null;
  }

  /** `GET /api/habits/{id}`. */
  async getHabit(id: string): Promise<AnyHabit> {
    return this.remember(await this.readHabit(await this.http.request<AnyHabit>('GET', `/api/habits/${id}`)));
  }

  /**
   * `POST /api/habits`: 409 `habit_limit`, 403 `consent_required`. Without a `body.id` it sends a new UUIDv7; pass one
   * kept across tries so a retried create stores the habit once. The same goes for routines and moods.
   */
  async createHabit(body: NewHabit): Promise<AnyHabit> {
    const sent = (await this.habitCodec?.sealNewHabit(body)) ?? body;
    return this.readHabit(await this.http.request<AnyHabit>('POST', '/api/habits', { body: { id: uuidv7(), ...sent } }));
  }

  /** `PATCH /api/habits/{id}`. */
  async updateHabit(id: string, patch: HabitPatch): Promise<AnyHabit> {
    const sent = (await this.habitCodec?.sealHabitPatch(patch)) ?? patch;
    return this.readHabit(await this.http.request<AnyHabit>('PATCH', `/api/habits/${id}`, { body: sent }));
  }

  /**
   * `POST /api/habits/{id}/pill-slot-text` (v1.43): seals the slot text of a habit that still holds it in plaintext.
   * `was` is the plaintext the client read and sealed; 409 `conflict` when it changed meanwhile or Private mode isn't on.
   */
  async sealPillSlotText(id: string, pillSlotText: EncryptedBlob, was: PillSlotWas[]): Promise<AnyHabit> {
    const body = { pillSlotText, pillSlotsWas: was };
    return this.readHabit(await this.http.request<AnyHabit>('POST', `/api/habits/${id}/pill-slot-text`, { body }));
  }

  /** `DELETE /api/habits/{id}`. */
  deleteHabit(id: string): Promise<void> {
    return this.http.request('DELETE', `/api/habits/${id}`);
  }

  /** `POST /api/habits/{id}/pause`: `until` null resumes. */
  async pauseHabit(id: string, until: LocalDateString | null): Promise<AnyHabit> {
    return this.readHabit(await this.http.request<AnyHabit>('POST', `/api/habits/${id}/pause`, { body: { until } }));
  }

  /** `GET /api/habits/{id}/days`, oldest first. Default: 14 days ending today; at most 366 per call. */
  getDays(id: string, from?: LocalDateString, to?: LocalDateString): Promise<DayEntry[]> {
    return this.http.request('GET', `/api/habits/${id}/days`, { params: range(from, to) });
  }

  /** `GET /api/habits/{id}/slips` (v1.21), oldest first, days with slips only; same range rules as `getDays`. */
  getSlips(id: string, from?: LocalDateString, to?: LocalDateString): Promise<SlipDay[]> {
    return this.http.request('GET', `/api/habits/${id}/slips`, { params: range(from, to) });
  }

  /** `POST /api/habits/{id}/slips` (v1.21): one more slip on `date` (start day to today), with an optional reason. */
  addSlip(id: string, date: LocalDateString, reason?: SlipReason): Promise<LetGoHabit> {
    return this.http.request('POST', `/api/habits/${id}/slips`, { body: reason ? { date, reason } : { date } });
  }

  /** `DELETE /api/habits/{id}/slips/{date}` (v1.21): removes every slip that day; fine when there are none. */
  clearSlips(id: string, date: LocalDateString): Promise<LetGoHabit> {
    return this.http.request('DELETE', `/api/habits/${id}/slips/${seg(date)}`);
  }

  /** `GET /api/habits/{id}/made-it` (v1.24), oldest first, marked days only; same range rules as `getSlips`. */
  getMadeIt(id: string, from?: LocalDateString, to?: LocalDateString): Promise<MadeItDay[]> {
    return this.http.request('GET', `/api/habits/${id}/made-it`, { params: range(from, to) });
  }

  /** `PUT /api/habits/{id}/made-it/{date}` (v1.24): marks a free day (start day to today) "made it"; marking again is fine. */
  markMadeIt(id: string, date: LocalDateString): Promise<LetGoHabit> {
    return this.http.request('PUT', `/api/habits/${id}/made-it/${seg(date)}`);
  }

  /** `DELETE /api/habits/{id}/made-it/{date}` (v1.24): removes that day's mark; fine when there is none. */
  clearMadeIt(id: string, date: LocalDateString): Promise<LetGoHabit> {
    return this.http.request('DELETE', `/api/habits/${id}/made-it/${seg(date)}`);
  }

  /**
   * `PUT /api/habits/{id}/days/{date}` `{ count }` (v1.6, absolute, 0 to `timesPerDay`): sets a multi-count day.
   * Offline, the edit is queued and answered optimistically.
   */
  setDayCount(id: string, date: LocalDateString, count: number): Promise<Habit> {
    return this.dayEdit({ habitId: id, date, completed: null, count });
  }

  /**
   * `PUT /api/habits/{id}/days/{date}` `{ slots }` (v1.42, absolute): sets exactly the slots the day's check-ins ticked, as many as its
   * count. Offline, the edit is queued and answered optimistically.
   */
  setDaySlots(id: string, date: LocalDateString, slots: number[]): Promise<Habit> {
    return this.dayEdit({ habitId: id, date, completed: null, slots });
  }

  /** `PUT /api/habits/{id}/days/{date}`: check-in or backfill. Offline, the edit is queued and answered optimistically. */
  setDay(id: string, date: LocalDateString, completed: boolean): Promise<Habit> {
    return this.dayEdit({ habitId: id, date, completed });
  }

  /** `DELETE /api/habits/{id}/days/{date}`: clears the day. Offline, the edit is queued and answered optimistically. */
  clearDay(id: string, date: LocalDateString): Promise<Habit> {
    return this.dayEdit({ habitId: id, date, completed: null });
  }

  /**
   * Sends one day edit (`completed` null clears) without the offline fallback; `replayOf` is the user whose queue a
   * replay sends, and an old int `habitId` there (queued before v1.34) goes out as its current id.
   */
  async sendDayEdit(edit: DayEdit, replayOf: string | null = null): Promise<Habit> {
    const replay = replayOf !== null;
    const habitId = replay ? String(await this.handOverIds('habit', edit.habitId, replayOf)) : edit.habitId;
    const url = `/api/habits/${habitId}/days/${seg(edit.date)}`;
    const habit =
      edit.slots !== undefined
        ? await this.http.request<Habit>('PUT', url, { body: { slots: edit.slots }, replay })
        : edit.count !== undefined
        ? await this.http.request<Habit>('PUT', url, { body: { count: edit.count }, replay })
        : edit.completed === null
          ? await this.http.request<Habit>('DELETE', url, { replay })
          : await this.http.request<Habit>('PUT', url, {
              body: { completed: edit.completed },
              replay,
            });
    return this.remember(await this.readHabit(habit));
  }

  private async dayEdit(edit: DayEdit): Promise<Habit> {
    const before = this.known.get(edit.habitId)?.today;
    const habit = await this.sendOrQueue(edit);
    const count = edit.slots?.length ?? edit.count ?? 0;
    const added = before?.date === edit.date ? count > before.count : count >= (habit.timesPerDay ?? 1);
    if (edit.completed || added) this.onCheckIn?.(edit.habitId, edit.date);
    return habit;
  }

  private async sendOrQueue(edit: DayEdit): Promise<Habit> {
    const known = this.known.get(edit.habitId);
    if (known && this.offline.pending.get() > 0 && (await this.offline.add(edit))) {
      return this.remember(withDayEdit(known, edit));
    }
    try {
      return await this.sendDayEdit(edit);
    } catch (error) {
      if (!unreachable(error) || !known || !(await this.offline.add(edit))) throw error;
      return this.remember(withDayEdit(known, edit));
    }
  }

  /** `GET /api/routines`. */
  listRoutines(): Promise<Routine[]> {
    return this.http.request('GET', '/api/routines');
  }

  /** `POST /api/routines`: 409 `conflict` at 10 routines; listing a habit moves it from its old routine. */
  createRoutine(body: NewRoutine): Promise<Routine> {
    return this.http.request('POST', '/api/routines', { body: { id: uuidv7(), ...body } });
  }

  /** `PATCH /api/routines/{id}`. */
  updateRoutine(id: string, patch: RoutinePatch): Promise<Routine> {
    return this.http.request('PATCH', `/api/routines/${id}`, { body: patch });
  }

  /** `PUT /api/routines/order`: `ids` lists every routine once, in the new order; 409 `conflict` when the routines changed meanwhile. */
  setRoutineOrder(ids: string[]): Promise<void> {
    return this.http.request('PUT', '/api/routines/order', { body: { ids } });
  }

  /** `DELETE /api/routines/{id}`: its habits stay, ungrouped. */
  deleteRoutine(id: string): Promise<void> {
    return this.http.request('DELETE', `/api/routines/${id}`);
  }

  /** `GET /api/day-notes`, oldest first (default and maximum: 366 days). Entries may be encrypted. */
  listDayNotes(from?: LocalDateString, to?: LocalDateString): Promise<StoredDayNote[]> {
    return this.http.request('GET', '/api/day-notes', { params: range(from, to) });
  }

  /**
   * `PUT /api/day-notes/{date}` (body null: `DELETE`). Offline, the edit is queued and resolves `queued: true`;
   * pass an already encrypted body while the private journal is on.
   */
  async saveDayNote(
    date: LocalDateString,
    body: DayNoteBody | null,
  ): Promise<{ note: StoredDayNote | null; queued: boolean }> {
    const edit: NoteEdit = { kind: 'note', date, body };
    if (this.offline.pending.get() > 0 && (await this.offline.add(edit))) return { note: null, queued: true };
    try {
      return { note: await this.sendNoteEdit(edit), queued: false };
    } catch (error) {
      if (!unreachable(error) || !(await this.offline.add(edit))) throw error;
      return { note: null, queued: true };
    }
  }

  /**
   * Sends one journal edit without the offline fallback; `replayOf` is the user whose queue a replay sends, and a
   * plaintext `custom:<int>` mood there (queued before v1.34) goes out as its current id.
   */
  async sendNoteEdit(edit: NoteEdit, replayOf: string | null = null): Promise<StoredDayNote | null> {
    const replay = replayOf !== null;
    const url = `/api/day-notes/${seg(edit.date)}`;
    if (edit.body === null) {
      await this.http.request('DELETE', url, { replay });
      return null;
    }
    let body = edit.body;
    if (replay && 'mood' in body && body.mood?.startsWith('custom:')) {
      const id = await this.handOverIds('mood', body.mood.slice(7), replayOf);
      body = { ...body, mood: `custom:${String(id)}` };
    }
    return this.http.request<StoredDayNote>('PUT', url, { body, replay });
  }

  /** `GET /api/habit-notes`, at most 366 days; `habitId` narrows it to one habit. Entries may be encrypted. */
  listHabitNotes(from?: LocalDateString, to?: LocalDateString, habitId?: string): Promise<StoredHabitNote[]> {
    return this.http.request('GET', '/api/habit-notes', {
      params: { ...range(from, to), habitId },
    });
  }

  /**
   * `PUT /api/habits/{id}/notes/{date}`, or `DELETE` for a null body. Online only: a failure rejects and nothing is
   * queued. Pass an already encrypted body while the private journal is on.
   */
  async saveHabitNote(habitId: string, date: LocalDateString, body: HabitNoteBody | null): Promise<StoredHabitNote | null> {
    const url = `/api/habits/${habitId}/notes/${seg(date)}`;
    if (body === null) {
      await this.http.request('DELETE', url);
      return null;
    }
    return this.http.request<StoredHabitNote>('PUT', url, { body });
  }

  /** `GET /api/moods`: the user's own moods, archived ones included. Moods may be encrypted. */
  listMoods(): Promise<StoredMood[]> {
    return this.http.request('GET', '/api/moods');
  }

  /** `POST /api/moods`: 409 `conflict` at 20 non-archived moods. */
  createMood(body: NewMoodBody): Promise<StoredMood> {
    return this.http.request('POST', '/api/moods', { body: { id: uuidv7(), ...body } });
  }

  /** `PATCH /api/moods/{id}` (archive instead of delete). */
  updateMood(id: string, patch: MoodPatchBody): Promise<StoredMood> {
    return this.http.request('PATCH', `/api/moods/${id}`, { body: patch });
  }

  /** `GET /api/stats/days`, oldest first (default: the 366 days ending today; at most 366). */
  dayStats(from?: LocalDateString, to?: LocalDateString): Promise<DayStat[]> {
    return this.http.request('GET', '/api/stats/days', { params: range(from, to) });
  }

  /** `GET /api/me/journal-key`: 404 while the private journal is off. */
  getJournalKey(): Promise<JournalKey> {
    return this.http.request('GET', '/api/me/journal-key');
  }

  /** `PUT /api/me/journal-key`: create (no `ifVersion`) or replace (409 `conflict` on a version mismatch). */
  putJournalKey(body: JournalKeyPut): Promise<JournalKey> {
    return this.http.request('PUT', '/api/me/journal-key', { body });
  }

  /** `POST /api/me/journal-key/turn-off`: keeps the key, accepts plaintext writes again until the key is deleted. */
  turnOffJournal(body: { password?: string }): Promise<void> {
    return this.http.request('POST', '/api/me/journal-key/turn-off', { body });
  }

  /** `DELETE /api/me/journal-key`: 409 `conflict` while encrypted data remains, unless `discardEncrypted`. */
  deleteJournalKey(body: { password?: string; discardEncrypted: boolean }): Promise<void> {
    return this.http.request('DELETE', '/api/me/journal-key', { body });
  }

  /** `POST /api/me/journal-link` (v1.49): a new device link for 5 minutes; 404 while the private journal is off. */
  createJournalLink(): Promise<JournalLinkCreated> {
    return this.http.request('POST', '/api/me/journal-link', { body: {} });
  }

  /** `GET /api/me/journal-link/{id}` (v1.49): 404 once it expired or was cancelled. */
  getJournalLink(id: string): Promise<JournalLink> {
    return this.http.request('GET', `/api/me/journal-link/${seg(id)}`);
  }

  /** `POST /api/me/journal-link/{id}/offer` (v1.49): 404 when gone, 409 `conflict` when already answered. */
  offerJournalLink(id: string, body: JournalLinkPublicKey): Promise<JournalLink> {
    return this.http.request('POST', `/api/me/journal-link/${seg(id)}/offer`, { body });
  }

  /**
   * `POST /api/me/journal-link/{id}/reveal` (v1.49): the creating session's public key, after an offer; 404 when gone,
   * 409 `conflict` before an offer, when revealed already or from another session.
   */
  revealJournalLink(id: string, body: JournalLinkPublicKey): Promise<JournalLink> {
    return this.http.request('POST', `/api/me/journal-link/${seg(id)}/reveal`, { body });
  }

  /**
   * `POST /api/me/journal-link/{id}/key` (v1.49): 404 when gone, 409 `conflict` before the reveal, when sent already or
   * not from the answering session.
   */
  sendJournalLinkKey(id: string, body: JournalLinkKey): Promise<JournalLink> {
    return this.http.request('POST', `/api/me/journal-link/${seg(id)}/key`, { body });
  }

  /** `DELETE /api/me/journal-link/{id}` (v1.49): ends the link; 404 when gone. */
  deleteJournalLink(id: string): Promise<void> {
    return this.http.request('DELETE', `/api/me/journal-link/${seg(id)}`, { body: {} });
  }

  /** `GET /api/me/helps` (v1.46): the "What helps me" list, sealed or plaintext, or null when there is none (404). */
  async getHelps(): Promise<StoredHelps | null> {
    try {
      return await this.http.request<StoredHelps>('GET', '/api/me/helps');
    } catch (error) {
      if (asApiError(error).status === 404) return null;
      throw error;
    }
  }

  /**
   * `PUT /api/me/helps` (v1.46): `encrypted` while Private mode is on, `items` while it is off; `version` as last read
   * (0 for none). 409 `conflict` on a mismatch or for `encrypted` with Private mode off or turning off.
   */
  putHelps(body: HelpsBody): Promise<{ version: number }> {
    return this.http.request('PUT', '/api/me/helps', { body });
  }

  /** `GET /api/me/2fa`. */
  twoFactorStatus(): Promise<TwoFactorStatus> {
    return this.http.request('GET', '/api/me/2fa');
  }

  /** `POST /api/me/2fa/setup`: a new unconfirmed key (replaces an earlier unconfirmed one). */
  setupTwoFactor(): Promise<TwoFactorSetup> {
    return this.http.request('POST', '/api/me/2fa/setup');
  }

  /**
   * `POST /api/me/2fa/enable`: the ten recovery codes, shown once; wrong code → 400 on `code`. Accounts with a login
   * password send it (wrong or missing → 400 on `password`).
   */
  async enableTwoFactor(code: string, password?: string): Promise<string[]> {
    return (
      await this.http.request<{ recoveryCodes: string[] }>('POST', '/api/me/2fa/enable', { body: { code, password } })
    ).recoveryCodes;
  }

  /** `POST /api/me/2fa/disable`: the login password, or for Discord-only accounts a current code. */
  disableTwoFactor(body: { password?: string; code?: string }): Promise<void> {
    return this.http.request('POST', '/api/me/2fa/disable', { body });
  }

  /** `POST /api/me/2fa/recovery-codes`: ten new recovery codes, replacing the old ones. */
  async regenerateRecoveryCodes(code: string): Promise<string[]> {
    return (
      await this.http.request<{ recoveryCodes: string[] }>('POST', '/api/me/2fa/recovery-codes', { body: { code } })
    ).recoveryCodes;
  }

  /** `GET /api/habit-templates`. */
  listTemplates(): Promise<HabitTemplate[]> {
    return this.http.request('GET', '/api/habit-templates');
  }

  /** `GET /api/low-days`. Default: the last 366 days. */
  listLowDays(from?: LocalDateString, to?: LocalDateString): Promise<LocalDateString[]> {
    return this.http.request('GET', '/api/low-days', { params: range(from, to) });
  }

  /** `PUT /api/low-days/{date}`: 422 `in_future` / `before_habit_start`. */
  markLowDay(date: LocalDateString): Promise<void> {
    return this.http.request('PUT', `/api/low-days/${seg(date)}`);
  }

  /** `DELETE /api/low-days/{date}`. */
  clearLowDay(date: LocalDateString): Promise<void> {
    return this.http.request('DELETE', `/api/low-days/${seg(date)}`);
  }

  /** `GET /api/stats/weekly`: the 7 days ending yesterday. */
  weeklyStats(): Promise<WeeklyStats> {
    return this.http.request('GET', '/api/stats/weekly');
  }

  /** `GET /api/push/vapid-public-key`: 501 until the push slice lands (hide push settings then). */
  async getVapidPublicKey(): Promise<string> {
    const body = await this.http.request<{ key: string }>('GET', '/api/push/vapid-public-key');
    return body.key;
  }

  /**
   * `POST /api/feedback` (v1.15): reaches the server in no-account mode too, then anonymously; 429 `rate_limited`.
   * With `images` (signed in only) it first makes sure the session is fresh with `GET /api/me`, allows 120 s, and
   * retries once after another `GET /api/me` on 413 or the 400 `images` "Sign in to add pictures." (an expired token
   * reaches the server as anonymous).
   */
  async sendFeedback(body: FeedbackRequest): Promise<void> {
    if (!body.images?.length) return this.http.request('POST', '/api/feedback', { body, server: true });
    const send = () =>
      this.http.request<undefined>('POST', '/api/feedback', {
        body,
        server: true,
        timeoutMs: longRequestTimeoutMs,
      });
    await this.getMe();
    try {
      await send();
    } catch (error) {
      const apiError = asApiError(error);
      const anonymous =
        apiError.status === 413 ||
        (apiError.status === 400 && problemToMessage(apiError).fields['images'] === 'Sign in to add pictures.');
      if (!anonymous) throw apiError;
      await this.getMe();
      await send();
    }
  }

  /** `POST /api/me/push-subscriptions`. */
  addPushSubscription(body: PushSubscriptionRequest): Promise<void> {
    return this.http.request('POST', '/api/me/push-subscriptions', { body });
  }

  /** `DELETE /api/me/push-subscriptions?endpoint=`: only the caller's own. */
  removePushSubscription(endpoint: string): Promise<void> {
    return this.http.request('DELETE', '/api/me/push-subscriptions', { params: { endpoint } });
  }

  /** `GET /api/me/reminder-destinations` (v1.14): Discord first, then browsers, then phones. */
  listReminderDestinations(): Promise<ReminderDestination[]> {
    return this.http.request('GET', '/api/me/reminder-destinations');
  }

  /** `PATCH /api/me/reminder-destinations/{id}` (v1.14): turns one destination on or off; 404 when not the caller's. */
  setReminderDestination(id: string, enabled: boolean): Promise<ReminderDestination> {
    return this.http.request('PATCH', `/api/me/reminder-destinations/${encodeURIComponent(id)}`, {
      body: { enabled },
    });
  }

  /** `POST /api/me/phones` (v1.14): registers this phone for the caller's session; answers its destination (`current`). */
  registerPhone(installId: string, label: string): Promise<ReminderDestination> {
    return this.http.request('POST', '/api/me/phones', { body: { installId, label } });
  }
}
