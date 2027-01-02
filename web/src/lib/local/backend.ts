import { validSlots } from '../day-slots';
import { deviceDocument } from '../document/write';
import type { Method } from '../http';
import { compareIds, isNewId, isRecordId, uuidv7 } from '../ids';
import { addDays, dayClock, daysBetween, isLocalDate, isValidTimeZone, startOfWeek } from '../local-date';
import { defaultWeeklyTarget, isPeriodic } from '../periods';
import {
  builtinMoods,
  type DayNote,
  earliestStartDate,
  type Frequency,
  type HabitNote,
  type LocalDateString,
  type Me,
  type MoodKey,
  type OwnMood,
  type PillSlot,
  type ReminderChannel,
  reminderTimesOf,
  type Routine,
  isDayEndHour,
  maxDayEndHour,
  secondReminderChoices,
  type SecondReminderMinutes,
  type SlipReason,
  slipReasons,
  type TimeOfDay,
  type TipId,
  tipIds,
  type Weekday,
  weekdays,
  type WeeklyStats,
} from '../models';
import { deviceLanguage, isLanguage, rememberDeviceLanguage } from '../i18n';
import { themes } from '../theme';
import {
  calendarToday,
  creationDay,
  dayStats,
  habitDays,
  habitStartDate,
  habitView,
  isLocalLetGo,
  isPausedOn,
  localToday,
  pause,
  retarget,
  weeklySummary,
  writeDay,
} from './rules';
import type { LocalStore } from './store';
import { habitTemplates } from './templates';
import type { LocalData, LocalHabit, LocalMadeItDay, LocalRoutine } from './types';
import { limits } from './limits';
import {
  applyPillSlots,
  defaultPortions,
  isHabitPicture,
  normalizePillSlots,
  pictureError,
  pillSlotTimesSent,
  type PillSlotWrite,
} from './picture-rules';

export { limits };

/** The consent policy version no-account mode reports: consent is implied by keeping the data on the device. */
export const devicePolicyVersion = 'device';

type Errors = Record<string, string[]>;
type Body = Record<string, unknown>;

class Problem {
  constructor(
    readonly status: number,
    readonly type: string | null,
    readonly detail?: string,
    readonly errors?: Errors,
  ) {}
}

const invalid = (errors: Errors) => new Problem(400, 'validation', undefined, errors);
const invalidField = (field: string, message: string) => invalid({ [field]: [message] });
const notFound = () => new Problem(404, 'not_found');
const dateMessage = 'Must be a date as yyyy-MM-dd.';
const frequencyMessage = 'Must be daily, weekly, weekdays or monthly.';
const letGoOnly = 'Only for let-go habits.';
const noCheckIns = 'Let-go habits record slips, not check-ins.';
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const channelNames: readonly ReminderChannel[] = ['discord', 'webpush', 'mobile'];
const themeIds: readonly string[] = themes.map((theme) => theme.id);
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The trimmed name when `value` is a string of 1 to `max` characters after trimming, else null. */
export function validName(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length >= 1 && trimmed.length <= max ? trimmed : null;
}

/** True for a time of day as `HH:mm`. */
export function isTime(value: unknown): value is TimeOfDay {
  return typeof value === 'string' && timePattern.test(value);
}

/** True for a real calendar day as `yyyy-MM-dd`. */
export function isDate(value: unknown): value is string {
  return typeof value === 'string' && isLocalDate(value);
}

/** True for one emoji grapheme (the API's rule). */
export function isEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 32) return false;
  if ([...graphemes.segment(value)].length !== 1) return false;
  if (/^[0-9#*]/.test(value) && value.endsWith('⃣')) return true;
  return /^[\p{So}\p{Sk}]/u.test(value);
}

/** The frequency, or null when `value` isn't one. */
export function parseFrequency(value: unknown): Frequency | null {
  return value === 'daily' || value === 'weekly' || value === 'weekdays' || value === 'monthly' ? value : null;
}

/** 1 to 6 distinct weekdays, Monday first, or null when `value` isn't that. */
export function parseWeekdays(value: unknown): Weekday[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return null;
  if (!value.every((day) => weekdays.includes(day as Weekday)) || new Set(value).size !== value.length) return null;
  return weekdays.filter((day) => value.includes(day));
}

/** Distinct reminder channels, or null when `value` isn't an array of channel names. */
function parseChannels(value: unknown): ReminderChannel[] | null {
  if (!Array.isArray(value) || !value.every((c) => channelNames.includes(c as ReminderChannel))) return null;
  return channelNames.filter((c) => value.includes(c));
}

function withoutMark(data: LocalData, habitId: string, date: string): LocalMadeItDay[] {
  return (data.madeIt ?? []).filter((mark) => mark.habitId !== habitId || mark.date !== date);
}

function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function empty(status = 204): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

function problemResponse(problem: Problem): Response {
  return new Response(
    JSON.stringify({
      type: problem.type ?? undefined,
      status: problem.status,
      detail: problem.detail,
      errors: problem.errors,
    }),
    { status: problem.status, headers: { 'Content-Type': 'application/problem+json', 'Cache-Control': 'no-store' } },
  );
}

function bodyOf(input: unknown): Body {
  if (input === null || input === undefined) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw invalidField('body', 'Must be a JSON object.');
  return input as Body;
}

function reminderField(value: unknown, errors: Errors): TimeOfDay | null {
  if (value === null || value === undefined) return null;
  if (isTime(value)) return value;
  errors['reminderTime'] = ['Must be a time as HH:mm.'];
  return null;
}

function reminderTimesField(value: unknown, limit: number, errors: Errors): TimeOfDay[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || !value.every(isTime)) {
    errors['reminderTimes'] = ['Each must be a time as HH:mm.'];
    return null;
  }
  const times = [...new Set(value)].sort();
  if (times.length < value.length) errors['reminderTimes'] = ['Each time can only be listed once.'];
  else if (times.length > limit) errors['reminderTimes'] = [`At most ${limit}, one per check-in.`];
  else return times;
  return null;
}

function channelsField(value: unknown, errors: Errors): ReminderChannel[] | null {
  if (value === null || value === undefined) return null;
  const channels = parseChannels(value);
  if (!channels) errors['reminderChannels'] = ['Each must be discord, webpush or mobile.'];
  return channels;
}

/** A sent weekly target: for weekly habits due every week only (`periodWeeks` null), 1 to the limit. */
function weeklyTargetField(value: unknown, frequency: Frequency | null, periodWeeks: number | null, errors: Errors): void {
  if (value === null || value === undefined) return;
  if (frequency !== 'weekly') errors['weeklyTarget'] = ['Only for weekly habits.'];
  else if (periodWeeks !== null) errors['weeklyTarget'] = ['Only for weekly habits due every week.'];
  else if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > limits.weeklyTarget)
    errors['weeklyTarget'] = [`Must be between 1 and ${limits.weeklyTarget}.`];
}

/** A sent `periodWeeks` as stored: 2 to the limit, null for every week (1) and after an error. */
function periodWeeksField(value: unknown, frequency: Frequency | null, errors: Errors): number | null {
  if (value === null || value === undefined) return null;
  if (frequency !== 'weekly') errors['periodWeeks'] = ['Only for weekly habits.'];
  else if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > limits.periodWeeks)
    errors['periodWeeks'] = [`Must be between 1 and ${limits.periodWeeks}.`];
  else return (value as number) >= 2 ? (value as number) : null;
  return null;
}

/** A sent reminder day: for weekly habits the weekday 1 (Monday) to 7, for monthly ones the day of the month 1 to 31. */
function reminderDayField(value: unknown, frequency: Frequency | null, errors: Errors): void {
  if (value === null || value === undefined) return;
  const max = frequency === 'weekly' ? 7 : frequency === 'monthly' ? 31 : 0;
  if (!max) errors['reminderDay'] = ['Only for weekly and monthly habits.'];
  else if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > max)
    errors['reminderDay'] = [`Must be between 1 and ${max}.`];
}

function daysField(
  value: unknown,
  frequency: Frequency | null,
  current: Weekday[] | null,
  errors: Errors,
): Weekday[] | null {
  if (!frequency) return null;
  if (value === null || value === undefined) {
    if (frequency !== 'weekdays') return null;
    if (current?.length) return current;
    errors['days'] = ['Required for weekdays habits.'];
    return null;
  }
  const days = parseWeekdays(value);
  if (frequency !== 'weekdays') errors['days'] = ['Only for weekdays habits.'];
  else if (Array.isArray(value) && value.length === 7 && new Set(value).size === 7)
    errors['days'] = ['All seven days: use daily instead.'];
  else if (Array.isArray(value) && value.length === 0) errors['days'] = ['Pick 1 to 6 days.'];
  else if (!days) errors['days'] = ['Each must be one of mon, tue, wed, thu, fri, sat, sun, without repeats.'];
  else return days;
  return null;
}

function timesPerDayField(value: unknown, frequency: Frequency | null, errors: Errors): number {
  const times = value as number;
  if (isPeriodic(frequency) && times !== 1) errors['timesPerDay'] = ['Always 1 for weekly and monthly habits.'];
  else if (!Number.isInteger(value) || times < 1 || times > limits.timesPerDay)
    errors['timesPerDay'] = [`Must be between 1 and ${limits.timesPerDay}.`];
  return times;
}

function given(value: unknown): boolean {
  return value !== null && value !== undefined;
}

/** A sent `startDate` checked like Core `ValidateStartDate`, or null when none was sent or it broke a rule. */
function startDateField(value: unknown, today: string, errors: Errors): LocalDateString | null {
  if (!given(value)) return null;
  if (!isDate(value)) errors['startDate'] = [dateMessage];
  else if (value > today) errors['startDate'] = ["Can't be after today."];
  else if (value < earliestStartDate) errors['startDate'] = [`Can't be before ${earliestStartDate}.`];
  else return value;
  return null;
}

function earliestOf(dates: string[]): string | null {
  return dates.reduce<string | null>((min, date) => (min === null || date < min ? date : min), null);
}

/**
 * The entry that would lie before `date` if `habit` started on it (Core `SetStartDateAsync`): the habit's earliest
 * check-in, slip, made-it day or note, or else the earliest low day or day note no other habit's start covers; null when none.
 */
function entryBeforeStart(data: LocalData, habit: LocalHabit, date: string): string | null {
  const own = (entries: { habitId: string; date: string }[]) => entries.filter((e) => e.habitId === habit.id).map((e) => e.date);
  const first = earliestOf([
    ...own(data.logs),
    ...own(data.slips ?? []),
    ...own(data.madeIt ?? []),
    ...own(data.habitNotes ?? []),
  ]);
  if (first !== null && first < date) return first;
  const accountDay = earliestOf([...data.lowDays, ...data.notes.map((n) => n.date)]);
  const otherStart = earliestOf(
    data.habits.filter((h) => h.id !== habit.id).map((h) => habitStartDate(h, data.profile.timezone)),
  );
  return accountDay !== null && accountDay < date && (otherStart === null || accountDay < otherStart) ? accountDay : null;
}

function timerField(value: unknown, letGo: boolean, errors: Errors): number | null {
  if (!given(value)) return null;
  const minutes = value as number;
  if (letGo) errors['timerMinutes'] = ['Never set for let-go habits.'];
  else if (!Number.isInteger(value) || minutes < 1 || minutes > limits.timerMinutes)
    errors['timerMinutes'] = [`Must be between 1 and ${limits.timerMinutes}.`];
  return minutes;
}

/** The sent `offerNote`, or null when missing or null (create: on, update: unchanged). */
function offerNoteField(value: unknown, errors: Errors): boolean | null {
  if (!given(value)) return null;
  if (typeof value !== 'boolean') errors['offerNote'] = ['Must be true or false.'];
  return value === true;
}

type PictureFields = Pick<LocalHabit, 'picture' | 'portionAmount' | 'portionUnit'>;

/**
 * The picture and portion a create (`current` null) or patch body stores, or null when it leaves them unchanged.
 * Without a portion the current picture keeps its portion and another one gets its default.
 */
function pictureFields(b: Body, letGo: boolean, current: LocalHabit | null, errors: Errors): PictureFields | null {
  const picture = given(b['picture']) ? b['picture'] : null;
  const amount = given(b['portionAmount']) ? b['portionAmount'] : null;
  const unit = given(b['portionUnit']) ? b['portionUnit'] : null;
  const portionGiven = amount !== null || unit !== null;
  if (picture === null && !portionGiven) return null;
  const stored = {
    picture: picture ?? current?.picture ?? null,
    portionAmount: amount,
    portionUnit: unit,
  } as PictureFields;
  if (picture !== null && !portionGiven) {
    const kept = current?.picture === picture ? current : isHabitPicture(picture) ? defaultPortions[picture] : null;
    stored.portionAmount = kept?.portionAmount ?? null;
    stored.portionUnit = kept?.portionUnit ?? null;
  }
  const error = pictureError(letGo ? 'letGo' : 'build', stored.picture, stored.portionAmount, stored.portionUnit);
  if (error) errors[error.field] = [error.message];
  return stored;
}

/** Sent pill slots normalized, with an error on an unreadable list or a time that isn't HH:mm; null when none were sent. */
function pillSlotsField(value: unknown, errors: Errors): PillSlot[] | null {
  if (!given(value)) return null;
  const slots = normalizePillSlots(value);
  if (!slots) {
    errors['pillSlots'] = ['Must be a list of slots with a name and a note.'];
    return null;
  }
  const sent = value as ({ time?: string | null } | null)[];
  if (sent.some((s) => typeof s?.time === 'string' && !isTime(s.time)))
    errors['pillSlots'] = ['Each time must be a time as HH:mm.'];
  return slots;
}

/** Adds the rule a pill slot write breaks, unless its field or the count it was checked against already has an error. */
function pillSlotWriteError(write: PillSlotWrite, errors: Errors): void {
  if (write.error && !errors['timesPerDay']) errors[write.error.field] ??= [write.error.message];
}

function letGoFields(b: Body, errors: Errors): void {
  if (given(b['frequency']) && b['frequency'] !== 'daily') errors['frequency'] = ['Let-go habits are always daily.'];
  if (given(b['timesPerDay']) && b['timesPerDay'] !== 1) errors['timesPerDay'] = ['Always 1 for let-go habits.'];
  if (given(b['weeklyTarget'])) errors['weeklyTarget'] = ['Only for weekly habits.'];
  if (given(b['days'])) errors['days'] = ['Only for weekdays habits.'];
  if (Array.isArray(b['reminderTimes']) && new Set(b['reminderTimes']).size > 1)
    errors['reminderTimes'] = ['At most 1 for let-go habits.'];
}

function habitIdsField(value: unknown, errors: Errors): string[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string')) {
    errors['habitIds'] = ['Must be a list of habit ids.'];
    return null;
  }
  if (new Set(value).size !== value.length) errors['habitIds'] = ['Each habit can be listed once.'];
  return value as string[];
}

/** The id a create asks for (v1.34): its own UUIDv7, or a new one when it names none; anything else is 422 `invalid_id`. */
function createdId(b: Body): string {
  const id = b['id'];
  if (id === undefined || id === null) return uuidv7();
  if (!isNewId(id)) throw new Problem(422, 'invalid_id');
  return id;
}

function rangeOf(
  query: URLSearchParams,
  today: string,
  backDays: number,
  options: { notAfterToday: boolean },
): { from: string; to: string } {
  const errors: Errors = {};
  const toParam = query.get('to');
  const fromParam = query.get('from');
  let to = today;
  if (toParam !== null) {
    if (isDate(toParam)) to = toParam;
    else errors['to'] = [dateMessage];
  }
  let from = addDays(to, -backDays);
  if (fromParam !== null) {
    if (isDate(fromParam)) from = fromParam;
    else errors['from'] = [dateMessage];
  }
  if (!Object.keys(errors).length) {
    if (options.notAfterToday && to > today) errors['to'] = ["Can't be after today."];
    else if (from > to) errors['from'] = ["Can't be after to."];
    else if (daysBetween(from, to) + 1 > limits.rangeDays) errors['from'] = [`At most ${limits.rangeDays} days per request.`];
  }
  if (Object.keys(errors).length) throw invalid(errors);
  return { from, to };
}

function moodDto(mood: OwnMood): OwnMood {
  return { id: mood.id, label: mood.label, emoji: mood.emoji, archived: mood.archived };
}

function routineDto(data: LocalData, routine: LocalRoutine): Routine {
  return {
    id: routine.id,
    name: routine.name,
    reminderTime: routine.reminderTime,
    reminderChannels: routine.reminderChannels,
    habitIds: data.habits
      .filter((h) => h.routineId === routine.id)
      .sort((a, b) => (a.routinePosition ?? 0) - (b.routinePosition ?? 0) || compareIds(a.id, b.id))
      .map((h) => h.id),
    reminderExclusions: [],
    serverReminders: false,
  };
}

function setMembers(data: LocalData, routineId: string, habitIds: string[]): void {
  if (habitIds.some((id) => !data.habits.some((h) => h.id === id))) throw notFound();
  if (data.habits.some((h) => isLocalLetGo(h) && habitIds.includes(h.id)))
    throw invalidField('habitIds', "Let-go habits can't be part of a routine.");
  for (const habit of data.habits) {
    const position = habitIds.indexOf(habit.id);
    if (position >= 0) {
      habit.routineId = routineId;
      habit.routinePosition = position;
    } else if (habit.routineId === routineId) {
      habit.routineId = null;
      habit.routinePosition = null;
    }
  }
}

/** The earliest start day of the device's habits, or null without habits. */
export function earliestStart(data: LocalData): string | null {
  const starts = data.habits.map((h) => habitStartDate(h, data.profile.timezone)).sort();
  return starts[0] ?? null;
}

function journalDayCheck(data: LocalData, date: string, today: string, todayWithoutHabits = false): void {
  if (date > today) throw new Problem(422, 'in_future');
  if (todayWithoutHabits && date === today && data.habits.length === 0) return;
  const start = earliestStart(data);
  if (start === null || date < start) throw new Problem(422, 'before_habit_start');
}

/** When the saved Today order went live; devices with a habit made before it get their earlier order once. */
export const beta4LiveAt = '2026-11-20T02:24:00Z';

/**
 * The one-time Today order backfill, matching the server migration: data without its own order and with a habit made
 * before {@link beta4LiveAt} gets `r:<id>` for each routine with members in routine order, then `h:<id>` for each habit
 * outside a routine in habit order. Either way the profile is marked, and marked data comes back unchanged.
 */
export function restoreTodayOrder(data: LocalData): LocalData {
  if (data.profile.todayOrderRestored) return data;
  const profile = { ...data.profile, todayOrderRestored: true };
  const before = Date.parse(beta4LiveAt);
  if (!profile.todayOrder && data.habits.some((h) => Date.parse(h.createdAt) < before)) {
    profile.todayOrder = [
      ...data.routines.filter((r) => data.habits.some((h) => h.routineId === r.id)).map((r) => `r:${r.id}`),
      ...data.habits.filter((h) => h.routineId === null).map((h) => `h:${h.id}`),
    ];
  }
  return { ...data, profile };
}

/** The device's seen tips; a missing list reads as `streaks` once the profile has habits (as `showStreaks` reads true). */
export function deviceTipsSeen(data: LocalData): TipId[] {
  return data.profile.tipsSeen ?? (data.habits.length > 0 ? ['streaks'] : []);
}

function withTipSeen(data: LocalData, tip: TipId): LocalData {
  const seen = deviceTipsSeen(data);
  data.profile.tipsSeen = seen.includes(tip) ? seen : [...seen, tip];
  return data;
}

type Handler = (match: RegExpExecArray, query: URLSearchParams, body: unknown) => Promise<Response>;

/**
 * No-account mode's in-process API: answers the app's own `/api/*` requests from the device data with the API contract's
 * shapes, validation and problem types, so the screens and services work unchanged. Private journal, two-factor sign-in,
 * Discord, merge, import and the auth endpoints (apart from antiforgery and logout) answer 404; push answers 501.
 */
export class LocalBackend {
  private readonly routes: [Method, RegExp, Handler][];
  private readonly now: () => Date;

  constructor(
    private readonly store: LocalStore,
    private readonly options: { native: boolean; now?: () => Date },
  ) {
    this.now = options.now ?? (() => new Date());
    const id = (m: RegExpExecArray) => m[1]!;
    const date = (m: RegExpExecArray, index: number) => {
      try {
        return decodeURIComponent(m[index]);
      } catch {
        throw invalidField('date', dateMessage);
      }
    };
    this.routes = [
      ['GET', /^\/api\/auth\/antiforgery$/, async () => empty()],
      ['POST', /^\/api\/auth\/logout$/, async () => empty()],
      ['GET', /^\/api\/me$/, async () => json(200, this.me(await this.data()))],
      ['PATCH', /^\/api\/me$/, (_m, _q, b) => this.patchMe(bodyOf(b))],
      ['PUT', /^\/api\/me\/tips\/([^/]+)$/, (m) => this.markTip(m[1])],
      ['PUT', /^\/api\/me\/today-order$/, (_m, _q, b) => this.setTodayOrder(bodyOf(b))],
      ['POST', /^\/api\/me\/consent$/, (_m, _q, b) => this.consent(bodyOf(b))],
      ['POST', /^\/api\/me\/dm-reminders\/resume$/, async () => empty()],
      ['GET', /^\/api\/me\/export$/, (_m, q) => this.exportFile(q)],
      ['GET', /^\/api\/push\/vapid-public-key$/, async () => empty(501)],
      ['POST', /^\/api\/me\/push-subscriptions$/, async () => empty(501)],
      ['DELETE', /^\/api\/me\/push-subscriptions$/, async () => empty(501)],
      ['GET', /^\/api\/habit-templates$/, async () => json(200, habitTemplates)],
      ['GET', /^\/api\/habits$/, () => this.listHabits()],
      ['POST', /^\/api\/habits$/, (_m, _q, b) => this.createHabit(bodyOf(b))],
      ['GET', /^\/api\/habits\/([0-9a-f-]{36})$/, async (m) => this.habitResult(await this.data(), id(m))],
      ['PATCH', /^\/api\/habits\/([0-9a-f-]{36})$/, (m, _q, b) => this.patchHabit(id(m), bodyOf(b))],
      ['DELETE', /^\/api\/habits\/([0-9a-f-]{36})$/, (m) => this.deleteHabit(id(m))],
      ['POST', /^\/api\/habits\/([0-9a-f-]{36})\/pause$/, (m, _q, b) => this.pauseHabit(id(m), bodyOf(b))],
      ['GET', /^\/api\/habits\/([0-9a-f-]{36})\/days$/, (m, q) => this.habitDays(id(m), q)],
      ['GET', /^\/api\/habits\/([0-9a-f-]{36})\/slips$/, (m, q) => this.listSlips(id(m), q)],
      ['POST', /^\/api\/habits\/([0-9a-f-]{36})\/slips$/, (m, _q, b) => this.addSlip(id(m), bodyOf(b))],
      ['DELETE', /^\/api\/habits\/([0-9a-f-]{36})\/slips\/([^/]+)$/, (m) => this.clearSlips(id(m), date(m, 2))],
      ['GET', /^\/api\/habits\/([0-9a-f-]{36})\/made-it$/, (m, q) => this.listMadeIt(id(m), q)],
      ['PUT', /^\/api\/habits\/([0-9a-f-]{36})\/made-it\/([^/]+)$/, (m) => this.markMadeIt(id(m), date(m, 2))],
      ['DELETE', /^\/api\/habits\/([0-9a-f-]{36})\/made-it\/([^/]+)$/, (m) => this.clearMadeIt(id(m), date(m, 2))],
      ['PUT', /^\/api\/habits\/([0-9a-f-]{36})\/days\/([^/]+)$/, (m, _q, b) => this.writeDay(id(m), date(m, 2), bodyOf(b))],
      ['DELETE', /^\/api\/habits\/([0-9a-f-]{36})\/days\/([^/]+)$/, (m) => this.writeDay(id(m), date(m, 2), null)],
      ['GET', /^\/api\/routines$/, async () => this.listRoutines()],
      ['POST', /^\/api\/routines$/, (_m, _q, b) => this.createRoutine(bodyOf(b))],
      ['PATCH', /^\/api\/routines\/([0-9a-f-]{36})$/, (m, _q, b) => this.patchRoutine(id(m), bodyOf(b))],
      ['PUT', /^\/api\/routines\/order$/, (_m, _q, b) => this.orderRoutines(bodyOf(b))],
      ['DELETE', /^\/api\/routines\/([0-9a-f-]{36})$/, (m) => this.deleteRoutine(id(m))],
      ['GET', /^\/api\/low-days$/, (_m, q) => this.listLowDays(q)],
      ['PUT', /^\/api\/low-days\/([^/]+)$/, (m) => this.setLowDay(date(m, 1), true)],
      ['DELETE', /^\/api\/low-days\/([^/]+)$/, (m) => this.setLowDay(date(m, 1), false)],
      ['GET', /^\/api\/stats\/weekly$/, async () => this.weekly()],
      ['GET', /^\/api\/stats\/days$/, (_m, q) => this.dayStats(q)],
      ['GET', /^\/api\/day-notes$/, (_m, q) => this.listNotes(q)],
      ['PUT', /^\/api\/day-notes\/([^/]+)$/, (m, _q, b) => this.putNote(date(m, 1), bodyOf(b))],
      ['DELETE', /^\/api\/day-notes\/([^/]+)$/, (m) => this.deleteNote(date(m, 1))],
      ['GET', /^\/api\/habit-notes$/, (_m, q) => this.listHabitNotes(q)],
      ['PUT', /^\/api\/habits\/([0-9a-f-]{36})\/notes\/([^/]+)$/, (m, _q, b) => this.putHabitNote(id(m), date(m, 2), bodyOf(b))],
      ['DELETE', /^\/api\/habits\/([0-9a-f-]{36})\/notes\/([^/]+)$/, (m) => this.deleteHabitNote(id(m), date(m, 2))],
      ['GET', /^\/api\/moods$/, async () => json(200, (await this.data()).moods.map(moodDto))],
      ['POST', /^\/api\/moods$/, (_m, _q, b) => this.createMood(bodyOf(b))],
      ['PATCH', /^\/api\/moods\/([0-9a-f-]{36})$/, (m, _q, b) => this.patchMood(id(m), bodyOf(b))],
    ];
  }

  /** Answers one request; `url` is the path with its query string (no API base). Never rejects. */
  readonly handle = async (method: Method, url: string, body: unknown): Promise<Response> => {
    try {
      const parsed = new URL(url, 'http://ember.local');
      const input: unknown = body === undefined || body === null ? null : JSON.parse(JSON.stringify(body));
      for (const [routeMethod, pattern, handler] of this.routes) {
        const match = routeMethod === method ? pattern.exec(parsed.pathname) : null;
        if (match) return await handler(match, parsed.searchParams, input);
      }
      throw notFound();
    } catch (error) {
      return problemResponse(error instanceof Problem ? error : new Problem(500, 'internal'));
    }
  };

  private async data(): Promise<LocalData> {
    const data = await this.store.load();
    if (!data) throw new Problem(401, 'unauthenticated');
    if (data.profile.todayOrderRestored) return data;
    return this.store.update(restoreTodayOrder).catch(() => restoreTodayOrder(data));
  }

  private update(fn: (data: LocalData) => LocalData): Promise<LocalData> {
    return this.store.update((d) => fn(restoreTodayOrder(d)));
  }

  private today(data: LocalData): string {
    return localToday(dayClock(data.profile), this.now());
  }

  private me(data: LocalData): Me {
    const profile = data.profile;
    return {
      id: profile.userId,
      email: null,
      emailConfirmed: false,
      hasPassword: false,
      discord: { linked: false, id: null },
      timezone: profile.timezone,
      timezoneSet: true,
      localToday: this.today(data),
      graceDaysPerWeek: profile.graceDaysPerWeek,
      secondReminderMinutes: profile.secondReminderMinutes ?? 0,
      theme: profile.theme,
      consent: { given: true, policyVersion: devicePolicyVersion, currentPolicyVersion: devicePolicyVersion, withdrawnAt: null, deletesAt: null },
      dmReminders: { paused: false },
      journal: { encrypted: false, turningOff: false, plaintextLeft: 0, encryptedLeft: 0 },
      showStreaks: profile.showStreaks ?? true,
      calmMode: profile.calmMode ?? false,
      todayOrder: profile.todayOrder ?? null,
      offerHabitNote: profile.offerHabitNote ?? false,
      suggestPictures: profile.suggestPictures ?? true,
      units: profile.units ?? 'metric',
      discordWeeklySummary: true,
      dayEndHour: profile.dayEndHour ?? 0,
      language: deviceLanguage(),
      tipsSeen: deviceTipsSeen(data),
    };
  }

  private async markTip(raw: string): Promise<Response> {
    const tip = tipIds.find((id) => id === raw);
    if (!tip) throw invalidField('id', 'Unknown tip.');
    await this.update((d) => withTipSeen(d, tip));
    return empty();
  }

  private async patchMe(b: Body): Promise<Response> {
    const errors: Errors = {};
    const timezone = b['timezone'];
    if (timezone !== null && timezone !== undefined && (typeof timezone !== 'string' || !isValidTimeZone(timezone)))
      errors['timezone'] = ['Unknown IANA timezone.'];
    const grace = b['graceDaysPerWeek'];
    if (grace !== null && grace !== undefined && (!Number.isInteger(grace) || (grace as number) < 0 || (grace as number) > 3))
      errors['graceDaysPerWeek'] = ['Must be between 0 and 3.'];
    const theme = b['theme'];
    if (theme !== null && theme !== undefined && !themeIds.includes(theme as string)) errors['theme'] = ['Unknown theme.'];
    const second = b['secondReminderMinutes'];
    if (second !== null && second !== undefined && !(secondReminderChoices as readonly unknown[]).includes(second))
      errors['secondReminderMinutes'] = ['Must be 0, 15, 30, 60 or 120.'];
    const showStreaks = b['showStreaks'];
    if (showStreaks !== undefined && typeof showStreaks !== 'boolean') errors['showStreaks'] = ['Must be true or false.'];
    const calmMode = b['calmMode'];
    if (calmMode !== undefined && typeof calmMode !== 'boolean') errors['calmMode'] = ['Must be true or false.'];
    const offerHabitNote = b['offerHabitNote'];
    if (offerHabitNote !== undefined && typeof offerHabitNote !== 'boolean')
      errors['offerHabitNote'] = ['Must be true or false.'];
    const suggestPictures = b['suggestPictures'];
    if (suggestPictures !== undefined && typeof suggestPictures !== 'boolean')
      errors['suggestPictures'] = ['Must be true or false.'];
    const units = b['units'];
    if (given(units) && units !== 'metric' && units !== 'imperial') errors['units'] = ['Must be metric or imperial.'];
    const dayEnd = b['dayEndHour'];
    if (given(dayEnd) && !isDayEndHour(dayEnd)) errors['dayEndHour'] = [`Must be between 0 and ${maxDayEndHour}.`];
    const language = b['language'];
    if (language !== undefined && !isLanguage(language)) errors['language'] = ['Must be en or de.'];
    if (Object.keys(errors).length) throw invalid(errors);
    if (isLanguage(language)) rememberDeviceLanguage(language);
    const data = await this.update((d) => {
      if (typeof timezone === 'string') d.profile.timezone = timezone;
      if (typeof grace === 'number') d.profile.graceDaysPerWeek = grace;
      if (typeof theme === 'string') d.profile.theme = theme as LocalData['profile']['theme'];
      if (typeof second === 'number') d.profile.secondReminderMinutes = second as SecondReminderMinutes;
      if (typeof showStreaks === 'boolean') d.profile.showStreaks = showStreaks;
      if (typeof calmMode === 'boolean') d.profile.calmMode = calmMode;
      if (typeof offerHabitNote === 'boolean') d.profile.offerHabitNote = offerHabitNote;
      if (typeof suggestPictures === 'boolean') d.profile.suggestPictures = suggestPictures;
      if (units === 'metric' || units === 'imperial') d.profile.units = units;
      if (isDayEndHour(dayEnd)) d.profile.dayEndHour = dayEnd;
      return typeof showStreaks === 'boolean' ? withTipSeen(d, 'streaks') : d;
    });
    return json(200, this.me(data));
  }

  /** Keeps own, well-formed keys once each (no routine members), like the API; more than the limit is refused. */
  private async setTodayOrder(b: Body): Promise<Response> {
    const order = b['order'];
    if (order !== null && (!Array.isArray(order) || !order.every((key) => typeof key === 'string')))
      throw invalidField('order', 'Must be a list of keys or null.');
    if (order && order.length > limits.todayOrder)
      throw invalidField('order', `At most ${limits.todayOrder} keys.`);
    const data = await this.update((d) => {
      if (!order) {
        d.profile.todayOrder = null;
        return d;
      }
      const valid = (key: string) => {
        const match = /^([hr]):(.+)$/.exec(key);
        if (!match) return false;
        const id = match[2];
        return match[1] === 'r'
          ? d.routines.some((r) => r.id === id)
          : d.habits.some((h) => h.id === id && h.routineId === null);
      };
      d.profile.todayOrder = [...new Set(order.filter(valid))];
      return d;
    });
    return json(200, { order: data.profile.todayOrder ?? null });
  }

  private async consent(b: Body): Promise<Response> {
    if (b['policyVersion'] !== devicePolicyVersion) throw invalidField('policyVersion', 'Not the current policy version.');
    return empty();
  }

  private async exportFile(query: URLSearchParams): Promise<Response> {
    const format = query.get('format');
    if (format === 'csv') throw invalidField('format', 'Only json is available on this device.');
    if (format !== null && format !== 'json') throw invalidField('format', 'Must be json or csv.');
    const file = await backupText(this.store, this.now());
    return new Response(file.text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
      },
    });
  }

  private habitResult(data: LocalData, id: string, status = 200): Response {
    if (!data.habits.some((h) => h.id === id)) throw notFound();
    return json(status, habitView(data, id, this.today(data)));
  }

  private async listHabits(): Promise<Response> {
    const data = await this.data();
    const today = this.today(data);
    return json(
      200,
      data.habits.map((h) => habitView(data, h.id, today)),
    );
  }

  private async createHabit(b: Body): Promise<Response> {
    const errors: Errors = {};
    const kind = b['kind'] ?? 'build';
    if (kind !== 'build' && kind !== 'letGo') errors['kind'] = ['Must be build or letGo.'];
    const letGo = kind === 'letGo';
    const name = validName(b['name'], limits.habitName);
    if (name === null) errors['name'] = [`Must be 1 to ${limits.habitName} characters.`];
    const reminder = reminderField(b['reminderTime'], errors);
    const frequency = parseFrequency(b['frequency']);
    if (!frequency) errors['frequency'] = [frequencyMessage];
    const periodWeeks = periodWeeksField(b['periodWeeks'], frequency, errors);
    weeklyTargetField(b['weeklyTarget'], frequency, periodWeeks, errors);
    reminderDayField(b['reminderDay'], frequency, errors);
    const days = daysField(b['days'], frequency, null, errors);
    const timesPerDay = timesPerDayField(b['timesPerDay'] ?? 1, frequency, errors);
    const perDay = isPeriodic(frequency) ? 1 : timesPerDay;
    const times =
      reminderTimesField(b['reminderTimes'], perDay, errors) ??
      (reminder ? [reminder] : null);
    const channels = channelsField(b['reminderChannels'], errors);
    const timerMinutes = timerField(b['timerMinutes'], letGo, errors);
    const offerNote = offerNoteField(b['offerNote'], errors);
    const picture = pictureFields(b, letGo, null, errors);
    const sentSlots = pillSlotsField(b['pillSlots'], errors);
    const write = applyPillSlots([], [], picture?.picture ?? null, perDay, {
      slots: sentSlots,
      timesSent: !!sentSlots?.some((s) => s.time),
      reminderTimes: times,
      clearReminder: false,
    });
    pillSlotWriteError(write, errors);
    const { slots: pillSlots, reminderTimes } = write;
    if (letGo) letGoFields(b, errors);
    const startedOn = startDateField(b['startDate'], this.today(await this.data()), errors);
    if (Object.keys(errors).length) throw invalid(errors);

    const created = createdId(b);
    const data = await this.update((d) => {
      if (d.habits.some((h) => h.id === created)) return d;
      if (d.habits.length >= limits.habits) throw new Problem(409, 'habit_limit');
      const createdAt = this.now().toISOString();
      const start = startedOn ?? this.today(d);
      d.habits.push({
        ...(letGo ? { kind: 'letGo' as const } : {}),
        id: created,
        name: name!,
        frequency: frequency!,
        weeklyTarget:
          frequency === 'weekly' && periodWeeks === null
            ? ((b['weeklyTarget'] as number | null | undefined) ?? defaultWeeklyTarget)
            : null,
        ...(periodWeeks !== null ? { periodWeeks, periodAnchor: startOfWeek(start) } : {}),
        ...(given(b['reminderDay']) ? { reminderDay: b['reminderDay'] as number } : {}),
        days: frequency === 'weekdays' ? days : null,
        timesPerDay: perDay,
        timerMinutes,
        picture: picture?.picture ?? null,
        portionAmount: picture?.portionAmount ?? null,
        portionUnit: picture?.portionUnit ?? null,
        pictureOfferAnswered: b['pictureOfferAnswered'] === true,
        ...(pillSlots.length ? { pillSlots } : {}),
        reminderTime: reminderTimes[0] ?? null,
        reminderTimes,
        reminderChannels: channels ?? (this.options.native ? ['mobile'] : []),
        pausedFrom: null,
        pausedUntil: null,
        createdAt,
        ...(start !== creationDay(createdAt, d.profile.timezone) ? { startedOn: start } : {}),
        routineId: null,
        routinePosition: null,
        offerNote: offerNote ?? true,
      });
      return d;
    });
    return this.habitResult(data, created, 201);
  }

  private async patchHabit(id: string, b: Body): Promise<Response> {
    const current = await this.data();
    const habit = current.habits.find((h) => h.id === id);
    if (!habit) throw notFound();
    const errors: Errors = {};
    const letGo = isLocalLetGo(habit);
    if (given(b['kind']) && b['kind'] !== (letGo ? 'letGo' : 'build')) errors['kind'] = ["A habit's kind can't change."];
    if (letGo) letGoFields(b, errors);
    const startDate = startDateField(b['startDate'], this.today(current), errors);
    const nameGiven = b['name'] !== null && b['name'] !== undefined;
    const name = nameGiven ? validName(b['name'], limits.habitName) : null;
    if (nameGiven && name === null) errors['name'] = [`Must be 1 to ${limits.habitName} characters.`];
    const reminder = reminderField(b['reminderTime'], errors);
    const clearReminder = b['clearReminder'] === true;
    if (b['reminderTime'] !== null && b['reminderTime'] !== undefined && clearReminder)
      errors['reminderTime'] = ["Can't be combined with clearReminder."];
    const frequencyGiven = b['frequency'] !== null && b['frequency'] !== undefined;
    const frequency = parseFrequency(b['frequency']);
    if (frequencyGiven && !frequency) errors['frequency'] = [frequencyMessage];
    const newFrequency = frequencyGiven ? frequency : habit.frequency;
    const periodWeeks = given(b['periodWeeks'])
      ? periodWeeksField(b['periodWeeks'], newFrequency, errors)
      : newFrequency === 'weekly' && habit.frequency === 'weekly' ? (habit.periodWeeks ?? null)
      : null;
    weeklyTargetField(b['weeklyTarget'], frequency ?? habit.frequency, periodWeeks, errors);
    const clearReminderDay = b['clearReminderDay'] === true;
    if (given(b['reminderDay']) && clearReminderDay) errors['reminderDay'] = ["Can't be combined with clearReminderDay."];
    else if (given(b['reminderDay']) && clearReminder) errors['reminderDay'] = ["Can't be combined with clearReminder."];
    else reminderDayField(b['reminderDay'], newFrequency, errors);
    const reminderDay =
      clearReminderDay || clearReminder ? null
      : given(b['reminderDay']) ? (b['reminderDay'] as number)
      : newFrequency === habit.frequency ? (habit.reminderDay ?? null)
      : null;
    const days = daysField(b['days'], newFrequency, habit.days, errors);
    const timesPerDay = timesPerDayField(
      b['timesPerDay'] ?? (isPeriodic(newFrequency) ? 1 : habit.timesPerDay),
      newFrequency,
      errors,
    );
    const times = reminderTimesField(b['reminderTimes'], isPeriodic(newFrequency) ? 1 : timesPerDay, errors);
    if (times !== null && clearReminder) errors['reminderTimes'] = ["Can't be combined with clearReminder."];
    const timerMinutes = timerField(b['timerMinutes'], letGo, errors);
    const clearTimer = b['clearTimer'] === true;
    if (timerMinutes !== null && clearTimer) errors['timerMinutes'] = ["Can't be combined with clearTimer."];
    const offerNote = offerNoteField(b['offerNote'], errors);
    const clearPicture = b['clearPicture'] === true;
    const pictureGiven = [b['picture'], b['portionAmount'], b['portionUnit']].some(given);
    if (clearPicture && pictureGiven) errors['picture'] = ["Can't be combined with clearPicture."];
    const picture = clearPicture ? null : pictureFields(b, letGo, habit, errors);
    const nextPicture = clearPicture ? null : (picture?.picture ?? habit.picture ?? null);
    const target = isPeriodic(newFrequency) ? 1 : timesPerDay;
    const change = {
      slots: pillSlotsField(b['pillSlots'], errors),
      timesSent: pillSlotTimesSent(b['pillSlots']),
      reminderTimes: times ?? (reminder !== null ? [reminder] : null),
      clearReminder,
    };
    const writeOn = (h: LocalHabit) =>
      applyPillSlots(h.pillSlots ?? [], reminderTimesOf(h), nextPicture, target, change);
    pillSlotWriteError(writeOn(habit), errors);
    const channels = channelsField(b['reminderChannels'], errors);
    if (Object.keys(errors).length) throw invalid(errors);

    const scheduleGiven =
      [b['frequency'], b['weeklyTarget'], b['days'], b['timesPerDay'], b['periodWeeks'], b['reminderDay']].some(given) ||
      clearReminderDay;
    const data = await this.update((d) => {
      const h = d.habits.find((x) => x.id === id);
      if (!h) throw notFound();
      if (startDate !== null && startDate !== habitStartDate(h, d.profile.timezone)) {
        const entry = startDate > habitStartDate(h, d.profile.timezone) ? entryBeforeStart(d, h, startDate) : null;
        if (entry !== null) throw invalidField('startDate', `Can't be after the first entry on ${entry}.`);
        if (startDate === creationDay(h.createdAt, d.profile.timezone)) delete h.startedOn;
        else h.startedOn = startDate;
      }
      if (name !== null) h.name = name;
      const { slots, reminderTimes } = writeOn(h);
      if (channels) h.reminderChannels = channels;
      if (clearTimer) h.timerMinutes = null;
      else if (timerMinutes !== null) h.timerMinutes = timerMinutes;
      if (clearPicture && h.picture) Object.assign(h, { picture: null, portionAmount: null, portionUnit: null });
      else if (picture) Object.assign(h, picture);
      if (b['pictureOfferAnswered'] === true) h.pictureOfferAnswered = true;
      if (offerNote !== null) h.offerNote = offerNote;
      if (slots.length) h.pillSlots = slots;
      else delete h.pillSlots;
      if (scheduleGiven) {
        if (target !== h.timesPerDay) d.logs = retarget(d, id, target, this.today(d));
        const restart = newFrequency !== h.frequency || periodWeeks !== (h.periodWeeks ?? null) || !h.periodAnchor;
        h.periodAnchor = periodWeeks === null ? null : restart ? startOfWeek(this.today(d)) : h.periodAnchor;
        h.periodWeeks = periodWeeks;
        h.weeklyTarget =
          newFrequency === 'weekly' && periodWeeks === null
            ? ((b['weeklyTarget'] as number | null | undefined) ?? h.weeklyTarget ?? defaultWeeklyTarget)
            : null;
        h.reminderDay = isPeriodic(newFrequency) ? reminderDay : null;
        h.frequency = newFrequency!;
        h.days = newFrequency === 'weekdays' ? days : null;
        h.timesPerDay = target;
      } else if (clearReminder) h.reminderDay = null;
      h.reminderTimes = reminderTimes;
      h.reminderTime = reminderTimes[0] ?? null;
      return d;
    });
    return this.habitResult(data, id);
  }

  private async deleteHabit(id: string): Promise<Response> {
    await this.update((d) => {
      if (!d.habits.some((h) => h.id === id)) throw notFound();
      d.habits = d.habits.filter((h) => h.id !== id);
      d.logs = d.logs.filter((log) => log.habitId !== id);
      d.slips = (d.slips ?? []).filter((slip) => slip.habitId !== id);
      d.madeIt = (d.madeIt ?? []).filter((mark) => mark.habitId !== id);
      d.habitNotes = (d.habitNotes ?? []).filter((note) => note.habitId !== id);
      return d;
    });
    return empty();
  }

  private async pauseHabit(id: string, b: Body): Promise<Response> {
    const until = b['until'];
    if (until !== null && until !== undefined && !isDate(until)) throw invalidField('until', dateMessage);
    const data = await this.update((d) => {
      const today = this.today(d);
      if (typeof until === 'string' && until < today) throw invalidField('until', "Can't be before today.");
      const habit = d.habits.find((h) => h.id === id);
      if (!habit) throw notFound();
      Object.assign(habit, pause(habit, typeof until === 'string' ? until : null, today));
      return d;
    });
    return this.habitResult(data, id);
  }

  private async habitDays(id: string, query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const today = this.today(data);
    const { from, to } = rangeOf(query, today, 13, { notAfterToday: true });
    const habit = data.habits.find((h) => h.id === id);
    if (!habit) throw notFound();
    if (isLocalLetGo(habit)) throw invalidField('kind', noCheckIns);
    return json(200, habitDays(data, id, from, to, today));
  }

  private async listSlips(id: string, query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const { from, to } = rangeOf(query, this.today(data), 13, { notAfterToday: true });
    const habit = data.habits.find((h) => h.id === id);
    if (!habit) throw notFound();
    if (!isLocalLetGo(habit)) return json(200, []);
    return json(
      200,
      (data.slips ?? [])
        .filter((slip) => slip.habitId === id && slip.date >= from && slip.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((slip) => ({ date: slip.date, count: slip.count, reasons: slip.reasons })),
    );
  }

  private slipHabit(d: LocalData, id: string, date: string, inRange = true): LocalHabit {
    const habit = d.habits.find((h) => h.id === id);
    if (!habit) throw notFound();
    if (!isLocalLetGo(habit)) throw invalidField('kind', letGoOnly);
    if (!isDate(date)) throw invalidField('date', dateMessage);
    if (!inRange) return habit;
    if (date > this.today(d)) throw invalidField('date', "Can't be after today.");
    if (date < habitStartDate(habit, d.profile.timezone)) throw invalidField('date', "Can't be before the habit's start.");
    return habit;
  }

  private async addSlip(id: string, b: Body): Promise<Response> {
    const date = b['date'];
    const reason = b['reason'];
    const data = await this.update((d) => {
      if (given(reason) && !(slipReasons as readonly unknown[]).includes(reason))
        throw invalidField('reason', `Must be one of ${slipReasons.join(', ')}.`);
      this.slipHabit(d, id, typeof date === 'string' ? date : '');
      const slips = (d.slips ??= []);
      const slip = slips.find((x) => x.habitId === id && x.date === date);
      const reasons = given(reason) ? [reason as SlipReason] : [];
      if (!slip) slips.push({ habitId: id, date: date as string, count: 1, reasons });
      else {
        slip.count++;
        slip.reasons = [...new Set([...slip.reasons, ...reasons])];
      }
      d.madeIt = withoutMark(d, id, date as string);
      return d;
    });
    return this.habitResult(data, id);
  }

  private async clearSlips(id: string, date: string): Promise<Response> {
    const data = await this.update((d) => {
      this.slipHabit(d, id, date, false);
      d.slips = (d.slips ?? []).filter((slip) => slip.habitId !== id || slip.date !== date);
      d.madeIt = withoutMark(d, id, date);
      return d;
    });
    return this.habitResult(data, id);
  }

  private async listMadeIt(id: string, query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const { from, to } = rangeOf(query, this.today(data), 13, { notAfterToday: true });
    const habit = data.habits.find((h) => h.id === id);
    if (!habit) throw notFound();
    if (!isLocalLetGo(habit)) return json(200, []);
    return json(
      200,
      (data.madeIt ?? [])
        .filter((mark) => mark.habitId === id && mark.date >= from && mark.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((mark) => ({ date: mark.date })),
    );
  }

  private async markMadeIt(id: string, date: string): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    const data = await this.update((d) => {
      const habit = this.slipHabit(d, id, date);
      if (isPausedOn(habit, date)) throw invalidField('date', "Can't be on a paused day.");
      if ((d.slips ?? []).some((slip) => slip.habitId === id && slip.date === date))
        throw invalidField('date', 'That day has a slip noted.');
      d.madeIt = [...withoutMark(d, id, date), { habitId: id, date }];
      return d;
    });
    return this.habitResult(data, id);
  }

  private async clearMadeIt(id: string, date: string): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    const data = await this.update((d) => {
      this.slipHabit(d, id, date, false);
      d.madeIt = withoutMark(d, id, date);
      return d;
    });
    return this.habitResult(data, id);
  }

  private async writeDay(id: string, date: string, b: Body | null): Promise<Response> {
    const errors: Errors = {};
    if (!isDate(date)) errors['date'] = [dateMessage];
    const completed = b?.['completed'];
    const count = b?.['count'];
    const slots = b?.['slots'];
    if (b) {
      const hasCompleted = completed !== null && completed !== undefined;
      const hasCount = count !== null && count !== undefined;
      const hasSlots = slots !== null && slots !== undefined;
      if (!hasCompleted && !hasCount && !hasSlots) errors['completed'] = ['Send completed, count or slots.'];
      if (hasCompleted && hasCount) errors['count'] = ["Can't be combined with completed."];
      if (hasSlots && (hasCompleted || hasCount)) errors['slots'] = ["Can't be combined with completed or count."];
      if (hasCompleted && typeof completed !== 'boolean') errors['completed'] = ['Must be true or false.'];
      if (hasCount && !Number.isInteger(count)) errors['count'] = ['Must be a whole number.'];
      if (hasSlots && (!Array.isArray(slots) || !slots.every(Number.isInteger)))
        errors['slots'] = ['Must be a list of whole numbers.'];
    }
    if (Object.keys(errors).length) throw invalid(errors);

    const data = await this.update((d) => {
      const habit = d.habits.find((h) => h.id === id);
      if (!habit) throw notFound();
      if (isLocalLetGo(habit)) throw invalidField('kind', noCheckIns);
      if (typeof count === 'number' && (count < 0 || count > habit.timesPerDay))
        throw invalidField('count', `Must be between 0 and ${habit.timesPerDay}.`);
      if (Array.isArray(slots) && !validSlots(slots, habit.timesPerDay))
        throw invalidField('slots', `Must be different slots from 0 to ${habit.timesPerDay - 1}.`);
      if (date > this.today(d)) throw new Problem(422, 'in_future');
      if (date < habitStartDate(habit, d.profile.timezone)) throw new Problem(422, 'before_habit_start');
      d.logs = writeDay(
        d,
        id,
        date,
        Array.isArray(slots)
          ? { slots: slots as number[] }
          : typeof count === 'number'
            ? { count }
            : { completed: b ? (completed as boolean) : null },
      );
      return d;
    });
    return this.habitResult(data, id);
  }

  private async listRoutines(): Promise<Response> {
    const data = await this.data();
    return json(
      200,
      data.routines.map((r) => routineDto(data, r)),
    );
  }

  private async createRoutine(b: Body): Promise<Response> {
    const errors: Errors = {};
    const name = validName(b['name'], limits.routineName);
    if (name === null) errors['name'] = [`Must be 1 to ${limits.routineName} characters.`];
    const reminder = reminderField(b['reminderTime'], errors);
    const channels = channelsField(b['reminderChannels'], errors);
    const habitIds = habitIdsField(b['habitIds'], errors);
    if (Object.keys(errors).length) throw invalid(errors);

    const created = createdId(b);
    const data = await this.update((d) => {
      if (d.routines.some((r) => r.id === created)) return d;
      if (d.routines.length >= limits.routines)
        throw new Problem(
          409,
          'conflict',
          `You already have ${limits.routines} routines, the most Ember can hold. Delete one to add another.`,
        );
      d.routines.push({
        id: created,
        name: name!,
        reminderTime: reminder,
        reminderChannels: channels ?? (this.options.native ? ['mobile'] : []),
      });
      if (habitIds) setMembers(d, created, habitIds);
      return d;
    });
    return json(201, routineDto(data, data.routines.find((r) => r.id === created)!));
  }

  private async patchRoutine(id: string, b: Body): Promise<Response> {
    const errors: Errors = {};
    const nameGiven = b['name'] !== null && b['name'] !== undefined;
    const name = nameGiven ? validName(b['name'], limits.routineName) : null;
    if (nameGiven && name === null) errors['name'] = [`Must be 1 to ${limits.routineName} characters.`];
    const reminder = reminderField(b['reminderTime'], errors);
    const clearReminder = b['clearReminder'] === true;
    if (b['reminderTime'] !== null && b['reminderTime'] !== undefined && clearReminder)
      errors['reminderTime'] = ["Can't be combined with clearReminder."];
    const channels = channelsField(b['reminderChannels'], errors);
    const habitIds = habitIdsField(b['habitIds'], errors);
    if (Object.keys(errors).length) throw invalid(errors);

    const data = await this.update((d) => {
      const routine = d.routines.find((r) => r.id === id);
      if (!routine) throw notFound();
      if (habitIds) setMembers(d, id, habitIds);
      if (name !== null) routine.name = name;
      if (channels) routine.reminderChannels = channels;
      if (clearReminder) routine.reminderTime = null;
      else if (reminder !== null) routine.reminderTime = reminder;
      return d;
    });
    return json(200, routineDto(data, data.routines.find((r) => r.id === id)!));
  }

  private async orderRoutines(b: Body): Promise<Response> {
    const ids = b['ids'];
    if (!Array.isArray(ids)) throw invalid({ ids: ['List every routine.'] });
    if (new Set(ids).size !== ids.length) throw invalid({ ids: ['Each routine can be listed once.'] });
    await this.update((d) => {
      if (ids.length !== d.routines.length || !d.routines.every((r) => ids.includes(r.id)))
        throw new Problem(409, 'conflict', 'Your routines changed in the meantime. Reload and try again.');
      d.routines.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
      return d;
    });
    return empty();
  }

  private async deleteRoutine(id: string): Promise<Response> {
    await this.update((d) => {
      if (!d.routines.some((r) => r.id === id)) throw notFound();
      d.routines = d.routines.filter((r) => r.id !== id);
      for (const habit of d.habits) {
        if (habit.routineId !== id) continue;
        habit.routineId = null;
        habit.routinePosition = null;
      }
      return d;
    });
    return empty();
  }

  private async listLowDays(query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const today = this.today(data);
    const errors: Errors = {};
    const toParam = query.get('to');
    const fromParam = query.get('from');
    if (toParam !== null && !isDate(toParam)) errors['to'] = [dateMessage];
    if (fromParam !== null && !isDate(fromParam)) errors['from'] = [dateMessage];
    if (Object.keys(errors).length) throw invalid(errors);
    const to = toParam ?? today;
    const from = fromParam ?? addDays(to, -365);
    if (from > to) throw invalidField('from', "Can't be after to.");
    return json(
      200,
      data.lowDays.filter((d) => d >= from && d <= to).sort(),
    );
  }

  private async setLowDay(date: string, on: boolean): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    await this.update((d) => {
      if (on) {
        journalDayCheck(d, date, this.today(d));
        if (!d.lowDays.includes(date)) d.lowDays.push(date);
      } else {
        d.lowDays = d.lowDays.filter((day) => day !== date);
      }
      return d;
    });
    return empty();
  }

  /**
   * The weekly cheer for the Sunday `date` from the device data as it is now: the summary `GET /api/stats/weekly`
   * would give on that day, and whether Today would show its card then (something to summarise and a habit started at
   * least 7 days before). Device data only changes while the app runs, so this is exact for a Sunday still to come.
   */
  async weeklyCheer(date: LocalDateString): Promise<{ weekly: WeeklyStats; show: boolean }> {
    const data = await this.data();
    const weekly = weeklySummary(data, date);
    const weekAgo = addDays(date, -7);
    const show =
      weekly.totalPossible > 0 &&
      data.habits.some((habit) => !isLocalLetGo(habit) && habitStartDate(habit, data.profile.timezone) <= weekAgo);
    return { weekly, show };
  }

  private async weekly(): Promise<Response> {
    const data = await this.data();
    return json(200, weeklySummary(data, this.today(data)));
  }

  private async dayStats(query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const today = this.today(data);
    const { from, to } = rangeOf(query, today, limits.rangeDays - 1, { notAfterToday: true });
    return json(200, dayStats(data, from, to, today));
  }

  private async listNotes(query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const { from, to } = rangeOf(query, this.today(data), limits.rangeDays - 1, { notAfterToday: false });
    return json(
      200,
      data.notes
        .filter((n) => n.date >= from && n.date <= to)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((n): DayNote => ({ date: n.date, text: n.text, mood: n.mood })),
    );
  }

  private async putNote(date: string, b: Body): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    let note: DayNote = { date, text: null, mood: null };
    await this.update((d) => {
      journalDayCheck(d, date, this.today(d), true);
      const errors: Errors = {};
      if (b['encrypted'] !== null && b['encrypted'] !== undefined)
        errors['encrypted'] = ['The private journal is off. Send this as plaintext.'];
      const rawText = b['text'];
      let text: string | null = null;
      if (rawText !== null && rawText !== undefined) {
        if (typeof rawText !== 'string') errors['text'] = ['Must be text.'];
        else text = rawText.trim() || null;
        if (text !== null && text.length > limits.noteText)
          errors['text'] = [`Must be at most ${limits.noteText} characters.`];
      }
      const rawMood = b['mood'];
      const mood = rawMood === null || rawMood === undefined ? null : (rawMood as MoodKey);
      const existing = d.notes.find((n) => n.date === date);
      if (mood !== null && !(existing?.mood === mood || allowedMood(d, mood)))
        errors['mood'] = ['Must be low, meh, okay, good, great or one of your own active moods.'];
      if (Object.keys(errors).length) throw invalid(errors);
      d.notes = d.notes.filter((n) => n.date !== date);
      if (text !== null || mood !== null) {
        note = { date, text, mood };
        d.notes.push(note);
      }
      return d;
    });
    return json(200, note);
  }

  private async listHabitNotes(query: URLSearchParams): Promise<Response> {
    const data = await this.data();
    const { from, to } = rangeOf(query, this.today(data), limits.rangeDays - 1, { notAfterToday: false });
    const raw = query.get('habitId');
    if (raw !== null && !isRecordId(raw)) throw invalidField('habitId', 'Must be a habit id.');
    return json(
      200,
      (data.habitNotes ?? [])
        .filter((n) => n.date >= from && n.date <= to && (raw === null || n.habitId === raw))
        .sort((a, b) => a.date.localeCompare(b.date) || compareIds(a.habitId, b.habitId))
        .map((n): HabitNote => ({ habitId: n.habitId, date: n.date, text: n.text })),
    );
  }

  private async putHabitNote(habitId: string, date: string, b: Body): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    let note: HabitNote | null = null;
    await this.update((d) => {
      const habit = d.habits.find((h) => h.id === habitId);
      if (!habit) throw notFound();
      const notes = d.habitNotes ?? [];
      const today = this.today(d);
      if (date > today) throw new Problem(422, 'in_future');
      const exists = notes.some((n) => n.habitId === habitId && n.date === date);
      if (date < habitStartDate(habit, d.profile.timezone) && date !== today && !exists)
        throw new Problem(422, 'before_habit_start');
      if (b['encrypted'] !== null && b['encrypted'] !== undefined)
        throw invalidField('encrypted', 'The private journal is off. Send this as plaintext.');
      const raw = b['text'];
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (typeof raw !== 'string' || !text) throw invalidField('text', 'Write a note, or delete it instead.');
      if (text.length > limits.habitNoteText)
        throw invalidField('text', `Must be at most ${limits.habitNoteText} characters.`);
      note = { habitId, date, text };
      d.habitNotes = [...notes.filter((n) => !(n.habitId === habitId && n.date === date)), note];
      return d;
    });
    return json(200, note);
  }

  private async deleteHabitNote(habitId: string, date: string): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    await this.update((d) => {
      if (!d.habits.some((h) => h.id === habitId)) throw notFound();
      d.habitNotes = (d.habitNotes ?? []).filter((n) => !(n.habitId === habitId && n.date === date));
      return d;
    });
    return empty();
  }

  private async deleteNote(date: string): Promise<Response> {
    if (!isDate(date)) throw invalidField('date', dateMessage);
    await this.update((d) => {
      d.notes = d.notes.filter((n) => n.date !== date);
      return d;
    });
    return empty();
  }

  private async createMood(b: Body): Promise<Response> {
    const errors: Errors = {};
    if (b['encrypted'] !== null && b['encrypted'] !== undefined)
      errors['encrypted'] = ['The private journal is off. Send this as plaintext.'];
    const label = validName(b['label'], limits.moodLabel);
    if (label === null) errors['label'] = [`Must be 1 to ${limits.moodLabel} characters.`];
    const emoji = b['emoji'] ?? null;
    if (emoji !== null && !isEmoji(emoji)) errors['emoji'] = ['Must be a single emoji.'];
    const archived = b['archived'] === true;
    if (Object.keys(errors).length) throw invalid(errors);

    const id = createdId(b);
    let mood: OwnMood | null = null;
    await this.update((d) => {
      const existing = d.moods.find((m) => m.id === id);
      if (existing) {
        mood = moodDto(existing);
        return d;
      }
      if (!archived && activeMoods(d) >= limits.activeMoods) throw moodLimit();
      const created = { id, label: label!, emoji: emoji as string | null, archived };
      d.moods.push(created);
      mood = moodDto(created);
      return d;
    });
    return json(201, mood);
  }

  private async patchMood(id: string, b: Body): Promise<Response> {
    const errors: Errors = {};
    if (b['encrypted'] !== null && b['encrypted'] !== undefined)
      errors['encrypted'] = ['The private journal is off. Send this as plaintext.'];
    const labelGiven = b['label'] !== null && b['label'] !== undefined;
    const label = labelGiven ? validName(b['label'], limits.moodLabel) : null;
    if (labelGiven && label === null) errors['label'] = [`Must be 1 to ${limits.moodLabel} characters.`];
    const emojiGiven = Object.hasOwn(b, 'emoji');
    const emoji = b['emoji'] ?? null;
    if (emojiGiven && emoji !== null && !isEmoji(emoji)) errors['emoji'] = ['Must be a single emoji.'];
    const archived = b['archived'];
    if (archived !== null && archived !== undefined && typeof archived !== 'boolean')
      errors['archived'] = ['Must be true or false.'];
    if (Object.keys(errors).length) throw invalid(errors);

    let result: OwnMood | null = null;
    await this.update((d) => {
      const mood = d.moods.find((m) => m.id === id);
      if (!mood) throw notFound();
      if (archived === false && mood.archived && activeMoods(d) >= limits.activeMoods) throw moodLimit();
      if (label !== null) mood.label = label;
      if (emojiGiven) mood.emoji = emoji as string | null;
      if (typeof archived === 'boolean') mood.archived = archived;
      result = moodDto(mood);
      return d;
    });
    return json(200, result);
  }
}

function activeMoods(data: LocalData): number {
  return data.moods.filter((m) => !m.archived).length;
}

function moodLimit(): Problem {
  return new Problem(
    409,
    'conflict',
    `You already have ${limits.activeMoods} active moods. Archive one to add another.`,
  );
}

function allowedMood(data: LocalData, mood: string): boolean {
  if ((builtinMoods as readonly string[]).includes(mood)) return true;
  const match = /^custom:(.+)$/.exec(mood);
  return !!match && data.moods.some((m) => m.id === match[1] && !m.archived);
}

async function backupText(store: LocalStore, now: Date): Promise<{ text: string; fileName: string }> {
  const data = await store.load();
  if (!data) throw new Error('No device data.');
  return {
    text: JSON.stringify(deviceDocument(data), null, 2),
    fileName: `ember-backup-${calendarToday(data.profile.timezone, now)}.json`,
  };
}

/** Builds the backup file (`ember-backup-<date>.json`); the backup time is recorded once the file is saved. */
export async function exportBackupFile(store: LocalStore, now: Date = new Date()): Promise<{ blob: Blob; fileName: string }> {
  const { text, fileName } = await backupText(store, now);
  return { blob: new Blob([text], { type: 'application/json' }), fileName };
}

/** A fresh device profile and empty data for no-account mode. */
export function newLocalData(profile: Pick<LocalData['profile'], 'timezone' | 'theme'>, now: Date): LocalData {
  return {
    profile: {
      userId: crypto.randomUUID(),
      timezone: profile.timezone,
      graceDaysPerWeek: 1,
      theme: profile.theme,
      showStreaks: false,
      tipsSeen: [],
      todayOrderRestored: true,
      createdAt: now.toISOString(),
      lastBackupAt: null,
      backupReminderSnoozedUntil: null,
    },
    habits: [],
    logs: [],
    slips: [],
    madeIt: [],
    lowDays: [],
    routines: [],
    moods: [],
    notes: [],
    habitNotes: [],
  };
}

