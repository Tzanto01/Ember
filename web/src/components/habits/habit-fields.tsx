import { cn } from '@/lib/utils';
import { Plus, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FormField, fieldMessages } from '@/components/form-field';
import { LiveRegion } from '@/components/live-region';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Checkbox } from '@/components/ui/checkbox';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { t } from '@/lib/i18n';
import { formatDate, formatTime, weekdayLabels } from '@/lib/local-date';
import { limits } from '@/lib/local/limits';
import { deriveReminderTimes, normalizePillSlots, pillSlotsOf } from '@/lib/local/picture-rules';
import {
  type AnyHabit,
  earliestStartDate,
  type Frequency,
  type Habit,
  type HabitKind,
  type HabitPatch,
  type HabitPicture,
  type LocalDateString,
  offersNote,
  type PillSlot,
  type PortionUnit,
  reminderTimesOf,
  type TimeOfDay,
  type UnitSystem,
  type Weekday,
  weekdays,
} from '@/lib/models';
import { isPeriodic } from '@/lib/periods';
import { auth } from '@/lib/services';
import { useStore } from '@/lib/store';
import { PictureField } from '@/components/habit-visuals/form/picture-field';
import {
  fitPillSlotTimes,
  goalForTimes,
  goalText,
  type PictureFormState,
  pillSlotsToSend,
  pillSlotTimes,
  plainPicture,
  portionAmount,
  portionText,
  useUnits,
} from '@/components/habit-visuals/form/picture-form';
import { optionClass } from '@/components/habits/option-class';

/** What the create and edit form holds; fields that don't fit the chosen schedule are kept but not sent. */
export interface HabitFormState extends PictureFormState {
  /** `letGo` ignores the schedule fields and keeps at most one reminder time (the evening check-in). */
  kind: HabitKind;
  name: string;
  frequency: Frequency;
  weeklyTarget: number;
  /** Weekly habits: 1 is every week, 2 to 4 every that many weeks. */
  periodWeeks: number;
  /** Weekly: 1 (Monday) to 7; monthly: day 1 to 31; null for none. Reset when the kind of schedule changes. */
  reminderDay: number | null;
  /** The chosen weekdays (for `weekdays`), Monday first. */
  days: Weekday[];
  /** 1 to 10 (for `daily` and `weekdays`). */
  timesPerDay: number;
  /** The timer length as typed, empty for none (build habits only). */
  timerMinutes: string;
  /** The reminder rows in the order they were added, each `HH:MM` or empty; at least one row. */
  reminderTimes: string[];
  /** "Ask for a note after check-in" (build habits only). */
  offerNote: boolean;
  /** "Started on" (let-go: "Letting go since") as `yyyy-MM-dd`; empty on a new habit until one is picked, which means today. */
  startDate: string;
}

/**
 * The form read as API-ready values: name trimmed, weekly target only when weekly every week, period weeks only when
 * weekly, days only for set weekdays (all seven become `daily`), times per day 1 when weekly or monthly, the reminder
 * day only for those with a reminder time, the timer length null when empty or let-go, the picture
 * and its canonical portion null when plain or let-go, reminder times sorted without blanks or repeats and at
 * most one per check-in (the earliest); with the pills picture the reminder times are the slot times; the note offer
 * and the start day null for let-go habits, which never send them, and the start day null while none is picked.
 */
export interface HabitFormValue {
  name: string;
  frequency: Frequency;
  weeklyTarget: number | null;
  periodWeeks: number | null;
  reminderDay: number | null;
  days: Weekday[] | null;
  timesPerDay: number;
  timerMinutes: number | null;
  picture: HabitPicture | null;
  /** Null for pictures without a portion, or when the typed portion isn't a number. */
  portionAmount: number | null;
  portionUnit: PortionUnit | null;
  /** Null without the pills picture; else every check-in row with its time key (see `pillSlotsToSend`). */
  pillSlots: PillSlot[] | null;
  reminderTimes: TimeOfDay[];
  offerNote: boolean | null;
  startDate: LocalDateString | null;
}

export const emptyHabitForm: HabitFormState = {
  kind: 'build',
  name: '',
  frequency: 'daily',
  weeklyTarget: 3,
  periodWeeks: 1,
  reminderDay: null,
  days: [],
  timesPerDay: 1,
  timerMinutes: '',
  reminderTimes: [''],
  offerNote: true,
  startDate: '',
  ...plainPicture,
};

/** The form filled from a saved habit, portions shown in `units`; a bottle's goal is times per day × portion. */
export function habitToForm(habit: AnyHabit, units: UnitSystem = 'metric'): HabitFormState {
  const unit = habit.portionUnit ?? null;
  const amount = habit.portionAmount ?? null;
  const goalMl = habit.picture === 'bottle' && amount !== null ? habit.timesPerDay * amount : null;
  return {
    kind: habit.kind === 'letGo' ? 'letGo' : 'build',
    name: habit.name,
    frequency: habit.frequency,
    weeklyTarget: habit.weeklyTarget ?? 3,
    periodWeeks: habit.periodWeeks ?? 1,
    reminderDay: habit.reminderDay ?? null,
    days: habit.days ?? [],
    timesPerDay: habit.timesPerDay,
    timerMinutes: String(habit.timerMinutes ?? ''),
    reminderTimes: reminderTimesOf(habit).length ? [...reminderTimesOf(habit)] : [''],
    offerNote: offersNote(habit),
    startDate: habit.startDate,
    picture: habit.picture ?? null,
    portion: unit && amount !== null ? portionText(amount, unit, units) : '',
    portionUnit: unit && amount !== null ? unit : null,
    goal: goalMl === null ? '' : goalText(goalMl, units),
    goalMl,
    timesBeforeGoal: null,
    pictureOfferAnswered: habit.pictureOfferAnswered ?? false,
    pillSlots:
      habit.kind === 'letGo'
        ? []
        : pillSlotsOf({ ...habit, reminderTimes: reminderTimesOf(habit) }),
  };
}

/** Contract name rule: 1 to 100 characters after trimming. Null when valid. */
export function habitNameError(name: string): string | null {
  const length = name.trim().length;
  if (length === 0) return t('habitFields.nameMissing');
  if (length > 100) return fieldMessages.maxLength(100);
  return null;
}

/** Null when the chosen weekdays are fine (at least one, when the schedule is set weekdays). */
export function habitDaysError(state: HabitFormState): string | null {
  return state.kind === 'build' && state.frequency === 'weekdays' && state.days.length === 0
    ? t('habitFields.daysMissing')
    : null;
}

/** Null when the timer length is empty or whole minutes the API takes. */
export function habitTimerError({ kind, timerMinutes }: HabitFormState): string | null {
  const text = timerMinutes.trim();
  if (kind === 'letGo' || !text) return null;
  const minutes = /^\d+$/.test(text) ? Number(text) : 0;
  return minutes >= 1 && minutes <= limits.timerMinutes
    ? null
    : t('habitFields.timerInvalid', { max: limits.timerMinutes });
}

/** A server message on `startDate` in the user's language; one the form doesn't know stays as sent. */
export function startDateMessage(message: string): string {
  const entry = /first entry on (\d{4}-\d{2}-\d{2})/.exec(message)?.[1];
  if (entry) return t('habitFields.startedOnAfterEntry', { date: formatDate(entry) });
  if (message === "Can't be after today.") return t('habitFields.startedOnFuture');
  if (message === `Can't be before ${earliestStartDate}.`)
    return t('habitFields.startedOnTooEarly', { date: formatDate(earliestStartDate) });
  return message;
}

/**
 * "Every day", "Mon, Wed, Fri", "Once a week", "3 times a week", "Every 2 weeks" or "Once a month", with
 * ", 3 times a day" when more than once.
 */
export function cadenceText(
  frequency: Frequency,
  weeklyTarget: number | null,
  days: readonly Weekday[] | null = null,
  timesPerDay = 1,
  periodWeeks: number | null = null,
): string {
  if (frequency === 'monthly') return t('habitFields.cadence.monthly');
  if (frequency === 'weekly' && periodWeeks !== null && periodWeeks > 1)
    return t('habitFields.cadence.everyWeeks', { weeks: periodWeeks });
  if (frequency === 'weekly') return t('habitFields.cadence.weekly', { count: weeklyTarget ?? 1 });
  const perDay = timesPerDay > 1 ? t('habitFields.cadence.perDay', { count: timesPerDay }) : null;
  if (frequency === 'weekdays' && days?.length) {
    const shortDays = weekdayLabels(undefined, 'short');
    const names = weekdays
      .flatMap((day, i) => (days.includes(day) ? [shortDays[i]] : []))
      .join(', ');
    return perDay ? t('habitFields.cadence.daysPerDay', { days: names, perDay }) : names;
  }
  return perDay ? perDay.charAt(0).toUpperCase() + perDay.slice(1) : t('habitFields.cadence.daily');
}

/** {@link cadenceText} for a saved habit. */
export function habitCadence(habit: Habit): string {
  return cadenceText(
    habit.frequency,
    habit.weeklyTarget,
    habit.days,
    habit.timesPerDay,
    habit.periodWeeks,
  );
}

/** The filled rows, sorted, without repeats. */
function sortedTimes(rows: readonly string[]): TimeOfDay[] {
  return [...new Set(rows.filter(Boolean))].sort();
}

function timeList(times: readonly string[]): string {
  const shown = times.map((time) => formatTime(time));
  return shown.length > 1
    ? t('habitFields.timeList', {
        rest: shown.slice(0, -1).join(', '),
        last: shown[shown.length - 1],
      })
    : (shown[0] ?? '');
}

/**
 * The line under the reminder times when more than one check-in a day is asked for: "Ember reminds you at 8:00 AM,
 * 1:00 PM and 8:00 PM until you've checked in 3 times." Null with no time or one check-in a day.
 */
export function reminderSchedule(
  times: readonly TimeOfDay[],
  timesPerDay: number,
  frame: (line: string) => string = (line) => line,
): string | null {
  if (!times.length || timesPerDay <= 1) return null;
  if (times.length === 1)
    return frame(t('habitFields.scheduleOnce', { time: formatTime(times[0]) }));
  return frame(t('habitFields.schedule', { times: timeList(times), count: timesPerDay }));
}

/**
 * The line under a weekly or monthly habit's reminder time, on the server's reminder days: every week without a
 * reminder day on each day without a check-in until the week's target is met; every week with one, and every few
 * weeks, on that weekday (Monday when none) until the period is done; monthly on that day of the month (the 1st when
 * none).
 */
export function periodSchedule(
  state: Pick<HabitFormState, 'frequency' | 'periodWeeks' | 'reminderDay' | 'weeklyTarget'>,
  time: TimeOfDay,
): string {
  const at = formatTime(time);
  if (state.frequency === 'monthly')
    return t('habitFields.monthSchedule', { day: state.reminderDay ?? 1, time: at });
  const day = weekdayLabels(undefined, 'long')[(state.reminderDay ?? 1) - 1];
  if (state.periodWeeks > 1)
    return t('habitFields.weeksSchedule', { day, time: at, weeks: state.periodWeeks });
  if (state.reminderDay !== null)
    return t('habitFields.weekDaySchedule', { day, time: at, count: state.weeklyTarget });
  return t('habitFields.weeklySchedule', { time: at, count: state.weeklyTarget });
}

export function habitFormValue(
  state: HabitFormState,
  units: UnitSystem = 'metric',
): HabitFormValue {
  if (state.kind === 'letGo') {
    return {
      name: state.name.trim(),
      frequency: 'daily',
      weeklyTarget: null,
      periodWeeks: null,
      reminderDay: null,
      days: null,
      timesPerDay: 1,
      timerMinutes: null,
      picture: null,
      portionAmount: null,
      portionUnit: null,
      pillSlots: null,
      reminderTimes: sortedTimes(state.reminderTimes).slice(0, 1),
      offerNote: null,
      startDate: state.startDate || null,
    };
  }
  const allDays = state.frequency === 'weekdays' && state.days.length === weekdays.length;
  const frequency = allDays ? 'daily' : state.frequency;
  const portion = state.picture ? portionAmount(state, units) : null;
  const pills = state.picture === 'pills';
  const periodic = isPeriodic(frequency);
  const weekly = frequency === 'weekly';
  const reminderTimes = pills
    ? pillSlotTimes(state)
    : sortedTimes(state.reminderTimes).slice(0, periodic ? 1 : state.timesPerDay);
  return {
    name: state.name.trim(),
    frequency,
    weeklyTarget: weekly && state.periodWeeks <= 1 ? state.weeklyTarget : null,
    periodWeeks: weekly ? state.periodWeeks : null,
    reminderDay: periodic && reminderTimes.length ? state.reminderDay : null,
    days: frequency === 'weekdays' ? weekdays.filter((day) => state.days.includes(day)) : null,
    timesPerDay: periodic ? 1 : state.timesPerDay,
    timerMinutes: state.timerMinutes.trim() ? Number(state.timerMinutes) : null,
    picture: state.picture,
    portionAmount: portion,
    portionUnit: portion === null ? null : state.portionUnit,
    pillSlots: pills ? pillSlotsToSend(state) : null,
    reminderTimes,
    offerNote: state.offerNote,
    startDate: state.startDate || null,
  };
}

/** True when a create or patch body sets reminder times, directly or as pill slot times. */
export function setsReminderTimes(body: Pick<HabitPatch, 'reminderTimes' | 'pillSlots'>): boolean {
  return !!body.reminderTimes?.length || !!body.pillSlots?.some((slot) => slot.time);
}

const holdsText = (slots: readonly { name: string; note: string }[]): boolean =>
  slots.some((slot) => slot.name || slot.note);

/**
 * The `PATCH /api/habits/{id}` body that brings `habit` to `form`: only the changed fields, empty when nothing changed.
 * Emptying slot text this device could read (`habit` carries it sealed) sends `pillSlotText: null`, which removes it.
 * A pill box sends its slots with their times whenever they changed or the picture becomes pills, together with the
 * `reminderTimes` they give, so a server from before slot times keeps the same reminders.
 */
export function habitPatch(habit: AnyHabit, form: HabitFormState, units: UnitSystem): HabitPatch {
  const value = habitFormValue(form, units);
  const patch: HabitPatch = {};
  if (value.name !== habit.name) patch.name = value.name;
  const sameFrequency = value.frequency === habit.frequency;
  if (!sameFrequency) patch.frequency = value.frequency;
  if (
    value.periodWeeks !== null &&
    value.periodWeeks !== (sameFrequency ? (habit.periodWeeks ?? 1) : 1)
  )
    patch.periodWeeks = value.periodWeeks;
  if (value.weeklyTarget !== null && value.weeklyTarget !== habit.weeklyTarget)
    patch.weeklyTarget = value.weeklyTarget;
  const savedDay = sameFrequency ? (habit.reminderDay ?? null) : null;
  if (value.reminderDay !== null && value.reminderDay !== savedDay)
    patch.reminderDay = value.reminderDay;
  else if (value.reminderDay === null && savedDay !== null) patch.clearReminderDay = true;
  if (value.days !== null ? value.days.join() !== (habit.days ?? []).join() : habit.days !== null)
    patch.days = value.days;
  if (value.timesPerDay !== habit.timesPerDay) patch.timesPerDay = value.timesPerDay;
  if (value.timerMinutes === null && habit.timerMinutes) patch.clearTimer = true;
  else if (value.timerMinutes !== null && value.timerMinutes !== habit.timerMinutes)
    patch.timerMinutes = value.timerMinutes;
  if (value.offerNote !== null && value.offerNote !== offersNote(habit))
    patch.offerNote = value.offerNote;
  if (value.startDate !== null && value.startDate !== habit.startDate)
    patch.startDate = value.startDate;
  const saved = habitToForm(habit, units);
  if (value.picture === null) {
    if (saved.picture) patch.clearPicture = true;
  } else {
    if (value.picture !== saved.picture) patch.picture = value.picture;
    const portionChanged =
      form.portion.trim() !== saved.portion || form.portionUnit !== saved.portionUnit;
    if (value.portionAmount !== null && (patch.picture || portionChanged)) {
      patch.portionAmount = value.portionAmount;
      patch.portionUnit = value.portionUnit;
    }
  }
  if (
    value.pillSlots !== null &&
    (patch.picture ||
      JSON.stringify(normalizePillSlots(value.pillSlots)) !==
        JSON.stringify(normalizePillSlots(saved.pillSlots)))
  ) {
    patch.pillSlots = value.pillSlots;
    patch.reminderTimes = value.reminderTimes;
    if (habit.pillSlotText && holdsText(saved.pillSlots) && !holdsText(value.pillSlots))
      patch.pillSlotText = null;
  } else if (
    value.picture !== 'pills' &&
    value.reminderTimes.join() !== reminderTimesOf(habit).join()
  )
    patch.reminderTimes = value.reminderTimes;
  return patch;
}

/** A "How often" choice: a frequency, or `everyWeeks`, a weekly habit due every 2 to 4 weeks. */
type FrequencyChoice = Frequency | 'everyWeeks';

const frequencies = [
  { value: 'daily', label: 'habitFields.frequency.daily' },
  { value: 'weekdays', label: 'habitFields.frequency.weekdays' },
  { value: 'weekly', label: 'habitFields.frequency.weekly' },
  { value: 'everyWeeks', label: 'habitFields.frequency.everyWeeks' },
  { value: 'monthly', label: 'habitFields.frequency.monthly' },
] as const satisfies readonly { value: FrequencyChoice; label: string }[];

function frequencyChoice({ frequency, periodWeeks }: HabitFormState): FrequencyChoice {
  return frequency === 'weekly' && periodWeeks > 1 ? 'everyWeeks' : frequency;
}

/**
 * The state with the "How often" choice applied. Every few weeks starts at 2 weeks or keeps its number; the reminder
 * day stays only while the habit stays weekly or monthly, since it means a weekday for one and a day of the month for
 * the other.
 */
function chooseFrequency(state: HabitFormState, choice: FrequencyChoice): HabitFormState {
  const frequency: Frequency = choice === 'everyWeeks' ? 'weekly' : choice;
  const periodWeeks =
    choice === 'everyWeeks'
      ? Math.max(state.periodWeeks, 2)
      : frequency === 'weekly'
        ? 1
        : state.periodWeeks;
  return {
    ...state,
    frequency,
    periodWeeks,
    reminderDay: frequency === state.frequency ? state.reminderDay : null,
  };
}

const kinds = [
  { value: 'build', label: 'letgo.kind.build' },
  { value: 'letGo', label: 'letgo.kind.letGo' },
] as const satisfies readonly { value: HabitKind; label: string }[];

const targets = Array.from({ length: limits.weeklyTarget }, (_, i) => i + 1);
const weekOptions = Array.from({ length: limits.periodWeeks - 1 }, (_, i) => i + 2);
const monthDays = Array.from({ length: 31 }, (_, i) => i + 1);
const perDayOptions = Array.from({ length: limits.timesPerDay }, (_, i) => i + 1);

export interface HabitFieldsProps {
  value: HabitFormState;
  onChange: (value: HabitFormState) => void;
  /** Show the name rule's message (after the name loses focus or after a submit). */
  touched: boolean;
  onTouched: () => void;
  /** Server field messages from `problemToMessage(...).fields`; a client message wins. */
  errors?: Record<string, string>;
  /** Fixed id of the name input, so the page can focus it. */
  nameId?: string;
  /** The saved times per day (edit); a lower choice gets a note that past days with more check-ins are trimmed. */
  savedTimesPerDay?: number;
  /** Shown under the reminder time, for example when a routine's reminder replaces this one. */
  reminderNote?: ReactNode;
  /** False hides the reminder time, where reminders can't go out (no-account mode on the web). */
  showReminder?: boolean;
  /** True when every reminder channel is off, so the times stay quiet and the form says so. */
  silent?: boolean;
  /** True when no reminder place is on yet, so the schedule lines say they apply once one is. */
  unreachable?: boolean;
  /** Edit: the kind is shown but can't change. */
  kindLocked?: boolean;
  /** Shown right under the name, for example the picture offer. */
  afterName?: ReactNode;
  /** True while `afterName` holds the picture offer, which then stands in for the picture switch. */
  pictureOffered?: boolean;
  /** New habit: choosing the bottle at once a day starts from a 2 L goal, which sets times per day. */
  startBottleGoal?: boolean;
}

/**
 * Name, "How often" (every day, set weekdays, a few times a week, every few weeks or once a month), the weekdays, times
 * per day, per week or the weeks, "Started on" (build habits, today unless an earlier day is picked), the optional timer length, the picture on Today and "Ask for a note after check-in"
 * (build habits) and the optional reminder times (one per check-in a day, with "Add another time" and a line spelling
 * out the schedule); weekly and monthly habits with a reminder time also pick their reminder day.
 * With the pill box the reminder times are its slot times, and the schedule and reminder notes follow its slots; the
 * timer length is hidden then unless one is set, so it can still be cleared.
 * Place inside the page's `form`.
 */
export function HabitFields({
  value,
  onChange,
  touched,
  onTouched,
  errors = {},
  nameId,
  savedTimesPerDay,
  reminderNote,
  showReminder = true,
  silent = false,
  unreachable = false,
  kindLocked = false,
  afterName,
  pictureOffered = false,
  startBottleGoal = false,
}: HabitFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  const units = useUnits();
  const shortDays = weekdayLabels(undefined, 'short');
  const longDays = weekdayLabels(undefined, 'long');
  const timesId = `${id}-times`;
  const timesRef = useRef<HTMLDivElement>(null);
  const [dropped, setDropped] = useState<TimeOfDay[]>([]);
  const nameEdited = useRef(false);
  const [timerLeft, setTimerLeft] = useState(false);
  const [timerFocused, setTimerFocused] = useState(false);
  const letGo = value.kind === 'letGo';
  const pills = !letGo && value.picture === 'pills';
  const showTimer = !letGo && (!pills || timerFocused || value.timerMinutes.trim() !== '');
  const me = useStore(auth.me);
  const notesOff = me?.offerHabitNote === false;
  const today = me?.localToday;
  const startDateError = errors['startDate'] ? startDateMessage(errors['startDate']) : null;
  const periodic = !letGo && isPeriodic(value.frequency);
  const limit = letGo || periodic ? 1 : value.timesPerDay;
  const times = pills ? pillSlotTimes(value) : sortedTimes(value.reminderTimes);
  const timesError = errors['reminderTimes'] ?? errors['reminderTime'] ?? null;
  const ifReachable = (line: string): string =>
    unreachable ? t('habitFields.whenReachable', { line }) : line;
  const schedule = silent
    ? times.length
      ? t('habitFields.silent')
      : null
    : reminderSchedule(times, limit, ifReachable);
  const periodLine =
    periodic && times[0] && !silent ? ifReachable(periodSchedule(value, times[0])) : null;
  const slotsSchedule = schedule ?? periodLine;
  const showDay = showReminder && periodic && !!times[0];
  const dayError = errors['reminderDay'] ?? null;
  const droppedNote = dropped.length
    ? t(dropped.length === 1 ? 'habitFields.droppedOne' : 'habitFields.droppedMany', {
        times: timeList(dropped),
        count: limit,
      })
    : null;

  function changeSchedule(next: HabitFormState): void {
    if (next.picture === 'pills') {
      const fitted = fitPillSlotTimes(next);
      const kept = pillSlotTimes(fitted);
      setDropped(
        fitted === next
          ? []
          : deriveReminderTimes(next.pillSlots, next.pillSlots.length).filter(
              (time) => !kept.includes(time),
            ),
      );
      onChange(fitted);
      return;
    }
    const nextLimit = isPeriodic(next.frequency) ? 1 : next.timesPerDay;
    if (next.reminderTimes.length <= nextLimit) {
      setDropped([]);
      onChange(next);
      return;
    }
    const kept = sortedTimes(next.reminderTimes);
    setDropped(kept.slice(nextLimit));
    onChange({ ...next, reminderTimes: kept.length ? kept.slice(0, nextLimit) : [''] });
  }

  function setTime(index: number, time: string): void {
    setDropped([]);
    onChange({
      ...value,
      reminderTimes: value.reminderTimes.map((t, i) => (i === index ? time : t)),
    });
  }

  function focusTime(index: number): void {
    timesRef.current?.querySelectorAll<HTMLInputElement>('input[type="time"]')[index]?.focus();
  }

  function addTime(): void {
    flushSync(() => {
      setDropped([]);
      onChange({ ...value, reminderTimes: [...value.reminderTimes, ''] });
    });
    focusTime(value.reminderTimes.length);
  }

  function removeTime(index: number): void {
    flushSync(() => {
      setDropped([]);
      onChange({ ...value, reminderTimes: value.reminderTimes.filter((_, i) => i !== index) });
    });
    focusTime(Math.min(index, value.reminderTimes.length - 2));
  }
  const legendId = `${id}-often`;
  const kindId = `${id}-kind`;
  const daysId = `${id}-days`;
  const nameError = (touched ? habitNameError(value.name) : null) ?? errors['name'] ?? null;
  const daysError = (touched ? habitDaysError(value) : null) ?? errors['days'] ?? null;
  const timerError =
    (touched || timerLeft ? habitTimerError(value) : null) ?? errors['timerMinutes'] ?? null;
  const allDays = value.frequency === 'weekdays' && value.days.length === weekdays.length;

  function toggleDay(day: Weekday, checked: boolean): void {
    const days = checked ? [...value.days, day] : value.days.filter((d) => d !== day);
    onChange({ ...value, days: weekdays.filter((d) => days.includes(d)) });
  }
  const nameLength = value.name.trim().length;
  function changeKind(kind: HabitKind): void {
    setDropped([]);
    onChange(
      kind === 'letGo'
        ? {
            ...value,
            kind,
            frequency: 'daily',
            timesPerDay: 1,
            timerMinutes: '',
            reminderTimes: [''],
            ...plainPicture,
            pictureOfferAnswered: value.pictureOfferAnswered,
          }
        : { ...value, kind },
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {kindLocked ? (
        <p className="text-muted-foreground">
          {t(letGo ? 'letgo.kind.letGo' : 'letgo.kind.build')}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p id={kindId} className="font-medium">
            {t('letgo.kind.label')}
          </p>
          <RadioGroup
            aria-labelledby={kindId}
            value={value.kind}
            onValueChange={(kind) => changeKind(kind as HabitKind)}
            className="sm:grid-cols-2"
          >
            {kinds.map((option) => (
              <Label
                key={option.value}
                htmlFor={`${id}-kind-${option.value}`}
                className={optionClass}
              >
                <RadioGroupItem
                  id={`${id}-kind-${option.value}`}
                  value={option.value}
                  aria-labelledby={`${id}-kind-${option.value}-name`}
                />
                <span id={`${id}-kind-${option.value}-name`}>{t(option.label)}</span>
              </Label>
            ))}
          </RadioGroup>
          {errors['kind'] && <p className="text-[0.875rem] text-destructive">{errors['kind']}</p>}
        </div>
      )}

      <FormField
        label={t('habitFields.name')}
        error={nameError}
        {...(nameId ? { id: nameId } : {})}
      >
        {(field) => (
          <>
            <Input
              {...field}
              aria-describedby={
                cn(field['aria-describedby'], nameLength >= 80 && `${field.id}-count`) || undefined
              }
              autoComplete="off"
              maxLength={120}
              value={value.name}
              onChange={(event) => {
                nameEdited.current = true;
                onChange({ ...value, name: event.target.value });
              }}
              onBlur={() => nameEdited.current && onTouched()}
            />
            {nameLength >= 80 && (
              <p
                id={`${field.id}-count`}
                className="self-end text-[0.875rem] text-muted-foreground"
              >
                {t('habitFields.nameCounter', { count: nameLength, max: 100 })}
              </p>
            )}
          </>
        )}
      </FormField>

      {afterName}

      {!letGo && (
        <div data-guide="frequency" className="flex flex-col gap-2">
          <p id={legendId} className="font-medium">
            {t('habitFields.howOften')}
          </p>
          <RadioGroup
            aria-labelledby={legendId}
            value={frequencyChoice(value)}
            onValueChange={(choice) =>
              changeSchedule(goalForTimes(chooseFrequency(value, choice as FrequencyChoice), units))
            }
            className="sm:grid-cols-3"
          >
            {frequencies.map((option) => (
              <Label key={option.value} htmlFor={`${id}-${option.value}`} className={optionClass}>
                <RadioGroupItem
                  id={`${id}-${option.value}`}
                  value={option.value}
                  aria-labelledby={`${id}-${option.value}-name`}
                />
                <span id={`${id}-${option.value}-name`}>{t(option.label)}</span>
              </Label>
            ))}
          </RadioGroup>
          {errors['frequency'] && (
            <p className="text-[0.875rem] text-destructive">{errors['frequency']}</p>
          )}
        </div>
      )}

      {!letGo && value.frequency === 'weekdays' && (
        <div className="flex flex-col gap-2">
          <p id={daysId} className="font-medium">
            {t('habitFields.whichDays')}
          </p>
          <div
            role="group"
            aria-labelledby={daysId}
            aria-describedby={
              daysError ? `${daysId}-error` : allDays ? `${daysId}-hint` : undefined
            }
            className="grid grid-cols-[repeat(auto-fit,minmax(max(3.5rem,calc(25%-0.5rem)),1fr))] gap-2 sm:grid-cols-7"
          >
            {weekdays.map((day, i) => (
              <Label
                key={day}
                htmlFor={`${id}-day-${day}`}
                className={`${optionClass} min-h-[48px] flex-col justify-center gap-1 px-2`}
              >
                <Checkbox
                  id={`${id}-day-${day}`}
                  checked={value.days.includes(day)}
                  aria-invalid={!!daysError || undefined}
                  onCheckedChange={(checked) => toggleDay(day, checked === true)}
                />
                <span aria-hidden="true">{shortDays[i]}</span>
                <span className="sr-only">{longDays[i]}</span>
              </Label>
            ))}
          </div>
          {daysError ? (
            <p id={`${daysId}-error`} className="text-[0.875rem] text-destructive">
              {daysError}
            </p>
          ) : (
            allDays && (
              <p id={`${daysId}-hint`} className="text-[0.875rem] text-muted-foreground">
                {t('habitFields.allDays')}
              </p>
            )
          )}
        </div>
      )}

      {!letGo && !periodic && (
        <FormField
          label={t('habitFields.timesPerDay')}
          hint={t('habitFields.timesPerDayHint')}
          error={errors['timesPerDay'] ?? null}
        >
          {(field) => (
            <>
              <NativeSelect
                {...field}
                className="max-w-[12rem]"
                value={value.timesPerDay}
                onChange={(event) =>
                  changeSchedule(
                    goalForTimes(
                      { ...value, timesPerDay: Number(event.target.value), timesBeforeGoal: null },
                      units,
                    ),
                  )
                }
              >
                {perDayOptions.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
              {savedTimesPerDay !== undefined && value.timesPerDay < savedTimesPerDay && (
                <p className="text-[0.875rem] text-muted-foreground">
                  {t('habitFields.pastDaysStay')}
                </p>
              )}
            </>
          )}
        </FormField>
      )}

      {!letGo && value.frequency === 'weekly' && value.periodWeeks > 1 && (
        <FormField label={t('habitFields.periodWeeks')} error={errors['periodWeeks'] ?? null}>
          {(field) => (
            <NativeSelect
              {...field}
              className="max-w-[12rem]"
              value={value.periodWeeks}
              onChange={(event) => onChange({ ...value, periodWeeks: Number(event.target.value) })}
            >
              {weekOptions.map((n) => (
                <option key={n} value={n}>
                  {t('habitFields.weeks', { count: n })}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
      )}

      {!letGo && value.frequency === 'weekly' && value.periodWeeks <= 1 && (
        <FormField label={t('habitFields.timesPerWeek')} error={errors['weeklyTarget'] ?? null}>
          {(field) => (
            <NativeSelect
              {...field}
              className="max-w-[12rem]"
              value={value.weeklyTarget}
              onChange={(event) => onChange({ ...value, weeklyTarget: Number(event.target.value) })}
            >
              {targets.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
      )}

      <FormField
        label={t(letGo ? 'habitFields.lettingGoSince' : 'habitFields.startedOn')}
        hint={t(letGo ? 'habitFields.lettingGoSinceHint' : 'habitFields.startedOnHint')}
        error={startDateError}
      >
        {(field) => (
          <Input
            {...field}
            type="date"
            className="max-w-[14rem]"
            min={earliestStartDate}
            max={today}
            value={value.startDate || today || ''}
            onChange={(event) =>
              event.target.value && onChange({ ...value, startDate: event.target.value })
            }
          />
        )}
      </FormField>

      {showTimer && (
        <FormField
          label={t('habitFields.timer')}
          optional
          hint={t('habitFields.timerHint')}
          error={timerError}
        >
          {(field) => (
            <Input
              {...field}
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              className="max-w-[12rem]"
              value={value.timerMinutes}
              onChange={(event) => onChange({ ...value, timerMinutes: event.target.value })}
              onFocus={() => setTimerFocused(true)}
              onBlur={() => {
                setTimerFocused(false);
                setTimerLeft(true);
              }}
            />
          )}
        </FormField>
      )}

      {!letGo && !pictureOffered && (
        <PictureField
          value={value}
          onChange={changeSchedule}
          startGoal={startBottleGoal}
          showTimes={showReminder}
          units={units}
          touched={touched}
          errors={errors}
        />
      )}

      {!letGo && (
        <div className="flex min-h-[44px] items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Label htmlFor={`${id}-offer-note`}>{t('habitFields.offerNote')}</Label>
            <p id={`${id}-offer-note-hint`} className="text-[0.875rem] text-muted-foreground">
              {t(notesOff ? 'habitFields.offerNoteAllOff' : 'habitFields.offerNoteHint')}
            </p>
          </div>
          <Switch
            id={`${id}-offer-note`}
            aria-describedby={`${id}-offer-note-hint`}
            checked={value.offerNote}
            onCheckedChange={(offerNote) => onChange({ ...value, offerNote })}
          />
        </div>
      )}

      {showReminder && (
        <>
          {pills ? (
            slotsSchedule && (
              <p className="-mt-3 text-[0.875rem] text-muted-foreground">{slotsSchedule}</p>
            )
          ) : limit === 1 ? (
            <FormField
              label={t(letGo ? 'letgo.form.checkIn' : 'habitFields.reminderTime')}
              optional
              hint={
                letGo
                  ? t('letgo.form.checkInHint')
                  : (periodLine ?? ifReachable(t('habitFields.reminderTimeHint')))
              }
              error={timesError}
            >
              {(field) => (
                <div className="flex items-center gap-3">
                  <Input
                    {...field}
                    aria-describedby={
                      cn(field['aria-describedby'], !value.reminderTimes[0] && `${field.id}-off`) ||
                      undefined
                    }
                    type="time"
                    className="max-w-[12rem]"
                    value={value.reminderTimes[0] ?? ''}
                    onChange={(event) => setTime(0, event.target.value)}
                  />
                  {!value.reminderTimes[0] && (
                    <span id={`${field.id}-off`} className="text-muted-foreground">
                      {t('settings.second.off')}
                    </span>
                  )}
                </div>
              )}
            </FormField>
          ) : (
            <div className="flex flex-col gap-2">
              <p id={timesId} className="font-medium">
                {t('habitFields.reminderTimes')}{' '}
                <span className="font-normal text-muted-foreground">
                  {t('habitFields.optional')}
                </span>
              </p>
              <p id={`${timesId}-hint`} className="-mt-1 text-[0.875rem] text-muted-foreground">
                {ifReachable(t('habitFields.reminderTimesHint'))}
              </p>
              <div
                ref={timesRef}
                role="group"
                aria-labelledby={timesId}
                aria-describedby={[
                  `${timesId}-hint`,
                  schedule ? `${timesId}-schedule` : '',
                  timesError ? `${timesId}-error` : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                className="flex flex-col gap-2"
              >
                {value.reminderTimes.map((time, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input
                      type="time"
                      aria-label={t('habitFields.reminderTimeN', { n: i + 1 })}
                      aria-invalid={timesError ? true : undefined}
                      className="max-w-[12rem]"
                      value={time}
                      onChange={(event) => setTime(i, event.target.value)}
                    />
                    {value.reminderTimes.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={
                          time
                            ? t('habitFields.removeTime', { time: formatTime(time) })
                            : t('habitFields.removeTimeN', { n: i + 1 })
                        }
                        onClick={() => removeTime(i)}
                      >
                        <X aria-hidden />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {value.reminderTimes.length < limit && (
                <Button type="button" variant="secondary" className="self-start" onClick={addTime}>
                  <Plus aria-hidden />
                  {t('habitFields.addTime')}
                </Button>
              )}
              {schedule && (
                <p id={`${timesId}-schedule`} className="text-[0.875rem] text-muted-foreground">
                  {schedule}
                </p>
              )}
              {timesError && (
                <p
                  id={`${timesId}-error`}
                  role="alert"
                  className="text-[0.875rem] text-destructive"
                >
                  {timesError}
                </p>
              )}
            </div>
          )}
          {!pills && limit === 1 && silent && schedule && (
            <p className="-mt-3 text-[0.875rem] text-muted-foreground">{schedule}</p>
          )}
          {droppedNote && (
            <p className="-mt-3 text-[0.875rem] text-muted-foreground">{droppedNote}</p>
          )}
          <LiveRegion message={droppedNote ?? ''} />
          {reminderNote && (
            <p className="-mt-3 text-[0.875rem] text-muted-foreground">{reminderNote}</p>
          )}
          {showDay && value.frequency === 'monthly' && (
            <FormField
              label={t('habitFields.reminderDayOfMonth')}
              hint={
                (value.reminderDay ?? 1) > 28 ? t('habitFields.reminderDayShortMonths') : undefined
              }
              error={dayError}
            >
              {(field) => (
                <NativeSelect
                  {...field}
                  className="max-w-[12rem]"
                  value={value.reminderDay ?? 1}
                  onChange={(event) =>
                    onChange({ ...value, reminderDay: Number(event.target.value) })
                  }
                >
                  {monthDays.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
          )}
          {showDay && value.frequency === 'weekly' && (
            <FormField label={t('habitFields.reminderDay')} error={dayError}>
              {(field) => (
                <NativeSelect
                  {...field}
                  className="max-w-[16rem]"
                  value={value.reminderDay ?? (value.periodWeeks > 1 ? 1 : '')}
                  onChange={(event) =>
                    onChange({
                      ...value,
                      reminderDay: event.target.value ? Number(event.target.value) : null,
                    })
                  }
                >
                  {value.periodWeeks <= 1 && (
                    <option value="">{t('habitFields.reminderDayAny')}</option>
                  )}
                  {longDays.map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
          )}
        </>
      )}
    </div>
  );
}
