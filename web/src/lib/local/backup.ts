import type { ExportFile } from '../api-client';
import { explicitSlots, slotsOf, validSlots } from '../day-slots';
import { formatVersion, readDocument } from '../document/read';
import { type DataDocument, DocumentError } from '../document/types';
import { v2ToV3, withFreshIds } from '../document/v2';
import { deviceDestination } from '../document/write';
import { t } from '../i18n';
import { compareIds } from '../ids';
import { isValidTimeZone, startOfWeek, weekdayIndex } from '../local-date';
import {
  builtinMoods,
  earliestStartDate,
  maxDayEndHour,
  type MoodKey,
  type ReminderChannel,
  type SlipReason,
  slipReasons,
  type TimeOfDay,
} from '../models';
import { defaultWeeklyTarget, isPeriodic } from '../periods';
import { themes, type ThemeId } from '../theme';
import {
  exportBackupFile,
  isDate,
  isEmoji,
  isTime,
  limits,
  newLocalData,
  parseFrequency,
  parseWeekdays,
  validName,
} from './backend';
import { applyPillSlots, normalizePillSlots, pictureError } from './picture-rules';
import { calendarToday, habitStartDate } from './rules';
import type { LocalStore } from './store';
import type {
  BackupApi,
  LocalData,
  LocalHabit,
  LocalHabitNote,
  LocalLog,
  LocalMadeItDay,
  LocalMood,
  LocalNote,
  LocalRoutine,
  LocalSlip,
  ParsedBackup,
} from './types';

const maxChars = 5 * 1024 * 1024;
const reminderMs = 30 * 86_400_000;

const copy = {
  get notBackup() {
    return t('backup.error.notBackup');
  },
  get tooBig() {
    return t('backup.error.tooBig');
  },
  get version() {
    return t('backup.error.version');
  },
  get damaged() {
    return t('backup.error.damaged');
  },
  get habits() {
    return t('backup.error.habits', { max: limits.habits });
  },
  get routines() {
    return t('backup.error.routines', { max: limits.routines });
  },
  get moods() {
    return t('backup.error.moods', { max: limits.activeMoods });
  },
};

class Rejected extends Error {}

function damaged(): never {
  throw new Rejected(copy.damaged);
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) damaged();
  return value;
}

function int(value: unknown, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) damaged();
  return value as number;
}

function optionalDate(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return isDate(value) ? value : damaged();
}

function time(value: unknown): TimeOfDay | null {
  if (value === undefined || value === null) return null;
  if (isTime(value)) return value;
  if (typeof value === 'string' && /^\d{2}:\d{2}:00$/.test(value) && isTime(value.slice(0, 5)))
    return value.slice(0, 5);
  return damaged();
}

/** This device's reminder channels from a record's reminder exclusions: on unless the device's own destination is excluded. */
function channels(exclusions: unknown): ReminderChannel[] {
  return list(exclusions).includes(deviceDestination) ? [] : ['mobile'];
}

/** The file as a data document v3 with new ids of this device: a v3 file read strictly, a v2 file through {@link v2ToV3}. */
function documentOf(text: string): DataDocument {
  if (typeof text !== 'string') throw new Rejected(copy.notBackup);
  if (text.length > maxChars) throw new Rejected(copy.tooBig);
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new Rejected(copy.notBackup);
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) throw new Rejected(copy.notBackup);
  const version = formatVersion(root);
  try {
    if (version === 3) return withFreshIds(readDocument(root));
    if (version === 2) return v2ToV3(root);
  } catch (error) {
    if (error instanceof DocumentError) damaged();
    throw error;
  }
  const looksLikeEmber = Object.hasOwn(root, 'settings') && Object.hasOwn(root, 'habits');
  throw new Rejected(version === null && !looksLikeEmber ? copy.notBackup : copy.version);
}

function parse(text: string): ParsedBackup {
  const doc = documentOf(text);
  const { settings } = doc;
  const timezone: unknown = settings.timezone;
  if (typeof timezone !== 'string' || !isValidTimeZone(timezone)) damaged();
  const graceDaysPerWeek = int(settings.graceDaysPerWeek, 0, 3);
  const dayEndHour = int(settings.dayEndHour ?? 0, 0, maxDayEndHour);
  const theme: unknown = settings.theme ?? null;
  if (theme !== null && !themes.some((t) => t.id === theme)) damaged();

  if (doc.routines.length > limits.routines) throw new Rejected(copy.routines);
  const routineIds = new Set<string>();
  const routines = doc.routines.map((r): LocalRoutine => {
    routineIds.add(r.id);
    return {
      id: r.id,
      name: validName(r.name, limits.routineName) ?? damaged(),
      reminderTime: time(r.reminderTime),
      reminderChannels: channels(r.reminderExclusions),
    };
  });

  if (doc.habits.length > limits.habits) throw new Rejected(copy.habits);
  const today = calendarToday(timezone);
  const habitsById = new Map<string, LocalHabit>();
  const habits = doc.habits.map((h): LocalHabit => {
    const kind: unknown = h.kind;
    if (kind !== 'build' && kind !== 'letGo') damaged();
    const frequency = parseFrequency(h.frequency) ?? damaged();
    const weeklyTarget: unknown = h.weeklyTarget ?? null;
    const sentWeeks: unknown = h.periodWeeks ?? null;
    const periodWeeks =
      sentWeeks === null
        ? null
        : frequency === 'weekly'
          ? int(sentWeeks, 1, limits.periodWeeks)
          : damaged();
    const weeks = periodWeeks !== null && periodWeeks >= 2 ? periodWeeks : null;
    const anchor = optionalDate(h.periodAnchor);
    const sentReminderDay: unknown = h.reminderDay ?? null;
    const reminderDay =
      sentReminderDay === null
        ? null
        : frequency === 'weekly'
          ? int(sentReminderDay, 1, 7)
          : frequency === 'monthly'
            ? int(sentReminderDay, 1, 31)
            : damaged();
    const timesPerDay = int(h.timesPerDay, 1, isPeriodic(frequency) ? 1 : limits.timesPerDay);
    const createdAt: unknown = h.createdAt;
    if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) damaged();
    const startedOn = optionalDate(h.startedOn);
    if (startedOn && (startedOn > today || startedOn < earliestStartDate)) damaged();
    const pausedFrom = optionalDate(h.pausedFrom);
    const pausedUntil = optionalDate(h.pausedUntil);
    if (pausedFrom && pausedUntil && pausedFrom > pausedUntil) damaged();
    const routineId =
      h.routineId === null ? null : routineIds.has(h.routineId) ? h.routineId : damaged();
    const position: unknown = h.routinePosition ?? null;
    const reminderTimes = [
      ...new Set(list(h.reminderTimes).map((t) => time(t) ?? damaged())),
    ].sort();
    if (reminderTimes.length > timesPerDay) damaged();
    const timerMinutes: unknown = h.timerMinutes ?? null;
    const picture: unknown = h.picture ?? null;
    const portionAmount: unknown = h.portionAmount ?? null;
    const portionUnit: unknown = h.portionUnit ?? null;
    if (pictureError(kind, picture, portionAmount, portionUnit)) damaged();
    const pictureOfferAnswered: unknown = h.pictureOfferAnswered;
    if (typeof pictureOfferAnswered !== 'boolean') damaged();
    const offerNote: unknown = h.offerNote ?? true;
    if (typeof offerNote !== 'boolean') damaged();
    const sentSlots = normalizePillSlots(h.pillSlots) ?? damaged();
    if (sentSlots.some((s) => s.time && !time(s.time))) damaged();
    const slotWrite = applyPillSlots([], [], picture, timesPerDay, {
      slots: sentSlots,
      timesSent: sentSlots.some((s) => s.time),
      reminderTimes,
      clearReminder: false,
    });
    if (slotWrite.error) damaged();
    const pillSlots = slotWrite.slots;
    const habit: LocalHabit = {
      id: h.id,
      name: validName(h.name, limits.habitName) ?? damaged(),
      frequency,
      weeklyTarget:
        frequency === 'weekly' && weeks === null
          ? weeklyTarget === null
            ? defaultWeeklyTarget
            : int(weeklyTarget, 1, limits.weeklyTarget)
          : null,
      ...(weeks !== null ? { periodWeeks: weeks } : {}),
      ...(reminderDay !== null ? { reminderDay } : {}),
      days: frequency === 'weekdays' ? (parseWeekdays(h.days) ?? damaged()) : null,
      timesPerDay,
      timerMinutes: timerMinutes === null ? null : int(timerMinutes, 1, limits.timerMinutes),
      picture: picture as LocalHabit['picture'],
      portionAmount: portionAmount as LocalHabit['portionAmount'],
      portionUnit: portionUnit as LocalHabit['portionUnit'],
      pictureOfferAnswered,
      ...(pillSlots.length ? { pillSlots } : {}),
      reminderTime: reminderTimes[0] ?? null,
      reminderTimes,
      reminderChannels: channels(h.reminderExclusions),
      pausedFrom,
      pausedUntil,
      createdAt: new Date(createdAt).toISOString(),
      ...(startedOn ? { startedOn } : {}),
      routineId,
      routinePosition: position === null ? null : int(position, 0, Number.MAX_SAFE_INTEGER),
      offerNote,
    };
    if ((frequency !== 'weekly' || weeks !== null) && weeklyTarget !== null) damaged();
    if (weeks !== null)
      habit.periodAnchor =
        anchor && weekdayIndex(anchor) === 0
          ? anchor
          : startOfWeek(habitStartDate(habit, timezone));
    if (kind === 'letGo') {
      if (
        frequency !== 'daily' ||
        timesPerDay !== 1 ||
        reminderTimes.length > 1 ||
        routineId !== null ||
        timerMinutes !== null
      )
        damaged();
      habit.kind = 'letGo';
      habit.routinePosition = null;
    }
    habitsById.set(habit.id, habit);
    return habit;
  });
  for (const routine of routines) {
    habits
      .filter((h) => h.routineId === routine.id)
      .sort(
        (a, b) =>
          (a.routinePosition ?? Infinity) - (b.routinePosition ?? Infinity) ||
          compareIds(a.id, b.id),
      )
      .forEach((h, position) => (h.routinePosition = position));
  }
  for (const habit of habits) if (habit.routineId === null) habit.routinePosition = null;

  const seenDays = new Set<string>();
  const logs = doc.logs.map((l): LocalLog => {
    const habit = habitsById.get(l.habitId) ?? damaged();
    if (habit.kind === 'letGo') damaged();
    const date = optionalDate(l.date) ?? damaged();
    const completed: unknown = l.completed;
    if (typeof completed !== 'boolean') damaged();
    const count = int(l.count, 0, habit.timesPerDay);
    const skipped: unknown = l.skipped;
    if (typeof skipped !== 'boolean' || (skipped && (completed || count >= habit.timesPerDay)))
      damaged();
    const key = `${habit.id}|${date}`;
    if (seenDays.has(key)) damaged();
    seenDays.add(key);
    const slots: unknown = l.slots;
    if (
      slots != null &&
      (!Array.isArray(slots) || slots.length !== count || !validSlots(slots, habit.timesPerDay))
    )
      damaged();
    const log: LocalLog = {
      habitId: habit.id,
      date,
      completed: completed || count >= habit.timesPerDay,
      count,
      ...explicitSlots(slotsOf({ count, slots: slots as number[] | undefined })),
    };
    return skipped ? { ...log, skipped } : log;
  });

  const slipDays = new Set<string>();
  const slips = doc.slips.map((s): LocalSlip => {
    const habit = habitsById.get(s.habitId) ?? damaged();
    if (habit.kind !== 'letGo') damaged();
    const date = optionalDate(s.date) ?? damaged();
    if (date > today || date < habitStartDate(habit, timezone)) damaged();
    const key = `${habit.id}|${date}`;
    if (slipDays.has(key)) damaged();
    slipDays.add(key);
    const reasons = list(s.reasons).map((reason) =>
      (slipReasons as readonly unknown[]).includes(reason) ? (reason as SlipReason) : damaged(),
    );
    return {
      habitId: habit.id,
      date,
      count: int(s.count, 1, Number.MAX_SAFE_INTEGER),
      reasons: [...new Set(reasons)],
    };
  });

  const markedDays = new Set<string>();
  const madeIt = doc.madeItDays.flatMap((m): LocalMadeItDay[] => {
    const habit = habitsById.get(m.habitId) ?? damaged();
    if (habit.kind !== 'letGo') damaged();
    const date = optionalDate(m.date) ?? damaged();
    if (date > today || date < habitStartDate(habit, timezone)) damaged();
    const key = `${habit.id}|${date}`;
    if (markedDays.has(key)) damaged();
    markedDays.add(key);
    return slipDays.has(key) ? [] : [{ habitId: habit.id, date }];
  });

  const lowDays = new Set<string>();
  for (const mark of doc.dayMarks) {
    const date = optionalDate(mark.date) ?? damaged();
    if (typeof mark.kind !== 'string') damaged();
    if (mark.kind === 'lowDay') lowDays.add(date);
  }

  let skippedEncrypted = 0;
  const moodIds = new Set<string>();
  const encryptedMoods = new Set<string>();
  const moods: LocalMood[] = [];
  for (const m of doc.moods ?? []) {
    if (m.encrypted !== null) {
      encryptedMoods.add(m.id);
      skippedEncrypted++;
      continue;
    }
    const emoji: unknown = m.emoji ?? null;
    if (emoji !== null && !isEmoji(emoji)) damaged();
    const archived: unknown = m.archived;
    if (typeof archived !== 'boolean') damaged();
    moods.push({
      id: m.id,
      label: validName(m.label, limits.moodLabel) ?? damaged(),
      emoji,
      archived,
    });
    moodIds.add(m.id);
  }
  if (moods.filter((m) => !m.archived).length > limits.activeMoods) throw new Rejected(copy.moods);

  const noteDays = new Set<string>();
  const notes: LocalNote[] = [];
  for (const n of doc.dayNotes ?? []) {
    const date = optionalDate(n.date) ?? damaged();
    if (noteDays.has(date)) damaged();
    noteDays.add(date);
    if (n.encrypted !== null) {
      skippedEncrypted++;
      continue;
    }
    const rawText: unknown = n.text ?? null;
    if (rawText !== null && typeof rawText !== 'string') damaged();
    const text = rawText?.trim() || null;
    if (text !== null && text.length > limits.noteText) damaged();
    const note: LocalNote = { date, text, mood: noteMood(n.mood ?? null, moodIds, encryptedMoods) };
    if (note.text !== null || note.mood !== null) notes.push(note);
  }

  const habitNoteDays = new Set<string>();
  const habitNotes: LocalHabitNote[] = [];
  for (const n of doc.habitNotes ?? []) {
    const habit = habitsById.get(n.habitId) ?? damaged();
    const date = optionalDate(n.date) ?? damaged();
    const key = `${habit.id}|${date}`;
    if (habitNoteDays.has(key) || date > today) damaged();
    habitNoteDays.add(key);
    if (n.encrypted !== null) {
      skippedEncrypted++;
      continue;
    }
    const text: unknown = n.text;
    if (typeof text !== 'string' || !text.trim() || text.trim().length > limits.habitNoteText)
      damaged();
    habitNotes.push({ habitId: habit.id, date, text: text.trim() });
  }

  return {
    summary: {
      habits: habits.length,
      checkIns: logs.length,
      lowDays: lowDays.size,
      routines: routines.length,
      notes: notes.length + habitNotes.length,
      moods: moods.length,
      skippedEncrypted,
    },
    data: {
      settings: { timezone, dayEndHour, graceDaysPerWeek, theme: theme as ThemeId | null },
      habits,
      logs,
      slips,
      madeIt,
      lowDays: [...lowDays].sort(),
      routines,
      moods,
      notes,
      habitNotes,
    },
  };
}

function noteMood(value: unknown, moodIds: Set<string>, encrypted: Set<string>): MoodKey | null {
  if (value === null) return null;
  if ((builtinMoods as readonly unknown[]).includes(value)) return value as MoodKey;
  const match = typeof value === 'string' ? /^custom:(.+)$/.exec(value) : null;
  if (!match) damaged();
  const id = match[1]!;
  if (moodIds.has(id)) return `custom:${id}`;
  return encrypted.has(id) ? null : damaged();
}

/**
 * Backup files of no-account mode and the 30-day backup reminder. Backups are written as data document v3; restore
 * reads v3 and, until the v2 sunset, v2 files. Restored records get new ids of this device.
 */
export class BackupService implements BackupApi {
  constructor(private readonly store: LocalStore) {}

  exportBackup(): Promise<ExportFile> {
    return exportBackupFile(this.store);
  }

  parseBackup(text: string): ParsedBackup | { error: string } {
    try {
      return parse(text);
    } catch (error) {
      return { error: error instanceof Rejected ? error.message : copy.notBackup };
    }
  }

  async restoreBackup(backup: ParsedBackup): Promise<void> {
    const { settings, ...data } = backup.data;
    await this.store.upsert((stored) => {
      const current =
        stored ?? newLocalData({ timezone: settings.timezone, theme: settings.theme }, new Date());
      const next: LocalData = {
        profile: {
          ...current.profile,
          timezone: settings.timezone,
          dayEndHour: settings.dayEndHour,
          graceDaysPerWeek: settings.graceDaysPerWeek,
          theme: settings.theme,
          todayOrder: null,
        },
        habits: data.habits.map((h) => ({
          ...h,
          days: h.days && [...h.days],
          reminderTimes: h.reminderTimes && [...h.reminderTimes],
          reminderChannels: [...h.reminderChannels],
        })),
        logs: data.logs.map((l) => ({ ...l })),
        slips: (data.slips ?? []).map((sl) => ({ ...sl, reasons: [...sl.reasons] })),
        madeIt: (data.madeIt ?? []).map((m) => ({ ...m })),
        lowDays: [...data.lowDays],
        routines: data.routines.map((r) => ({ ...r, reminderChannels: [...r.reminderChannels] })),
        moods: data.moods.map((m) => ({ ...m })),
        notes: data.notes.map((n) => ({ ...n })),
        habitNotes: (data.habitNotes ?? []).map((n) => ({ ...n })),
      };
      return next;
    });
  }

  async backupReminderDue(now: Date = new Date()): Promise<boolean> {
    const data = await this.store.load();
    if (!data) return false;
    const { lastBackupAt, createdAt, backupReminderSnoozedUntil } = data.profile;
    if (backupReminderSnoozedUntil && now.getTime() < Date.parse(backupReminderSnoozedUntil))
      return false;
    return now.getTime() - Date.parse(lastBackupAt ?? createdAt) >= reminderMs;
  }

  async markBackedUp(now: Date = new Date()): Promise<void> {
    await this.store.update((d) => {
      d.profile.lastBackupAt = now.toISOString();
      return d;
    });
  }

  async snoozeBackupReminder(now: Date = new Date()): Promise<void> {
    await this.store.update((d) => {
      d.profile.backupReminderSnoozedUntil = new Date(now.getTime() + reminderMs).toISOString();
      return d;
    });
  }
}
