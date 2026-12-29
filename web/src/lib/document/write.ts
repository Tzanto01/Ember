import { resizeSlots, slotsOf } from '../day-slots';
import { deviceLanguage } from '../i18n';
import { isNewId } from '../ids';
import { offersNote, reminderTimesOf } from '../models';
import { deviceTipsSeen, restoreTodayOrder } from '../local/backend';
import { pillSlotsOf } from '../local/picture-rules';
import type { LocalData } from '../local/types';
import type { AccountRecord, DataDocument } from './types';

/** The reminder destination id a device's document uses for its own reminders (`reminderChannels` without `mobile`). */
export const deviceDestination = 'phone';

/** The `account` section of a document that reports no account. */
export function noAccount(): AccountRecord {
  return {
    email: null,
    discordId: null,
    createdAt: null,
    twoFactorEnabled: false,
    healthDataConsentAt: null,
    consentPolicyVersion: null,
    consentPromptedOn: null,
    consentWithdrawnAt: null,
    dmFailureCount: 0,
    dmRemindersPausedAt: null,
    dmPauseNoticeSentAt: null,
    discordReminders: null,
    discordRemindersAskedAt: null,
    firesideEnabled: false,
    firesideName: null,
    firesideNotify: false,
    pushSubscriptions: null,
    phones: null,
    sessions: null,
    feedback: null,
  };
}

/** When a UUIDv7 was made; `fallback` for any other id. */
function madeAt(id: string, fallback: string): string {
  return isNewId(id)
    ? new Date(parseInt(id.slice(0, 8) + id.slice(9, 13), 16)).toISOString()
    : fallback;
}

function exclusions(channels: readonly string[]): string[] {
  return channels.includes('mobile') ? [] : [deviceDestination];
}

/**
 * The device data (no-account mode) as a data document v3, keeping every record's id: the backup file and the body of
 * the upgrade's import. Settings carry the device language and the Today order (backfilled when the device never ran
 * the backfill). Records of a habit that is gone are left out, a log's count is capped at its habit's times a day, and
 * the journal is plaintext; the `account` section is empty.
 */
export function deviceDocument(data: LocalData): DataDocument {
  const { profile } = data;
  const order = new Map(data.habits.map((habit, index) => [habit.id, index]));
  const timesPerDay = new Map(data.habits.map((habit) => [habit.id, habit.timesPerDay]));
  const byHabit = <T extends { habitId: string; date: string }>(records: readonly T[]): T[] =>
    records
      .filter((r) => order.has(r.habitId))
      .sort(
        (a, b) => order.get(a.habitId)! - order.get(b.habitId)! || a.date.localeCompare(b.date),
      );

  return {
    formatVersion: 3,
    settings: {
      timezone: profile.timezone,
      ...(profile.dayEndHour ? { dayEndHour: profile.dayEndHour } : {}),
      graceDaysPerWeek: profile.graceDaysPerWeek,
      theme: profile.theme,
      secondReminderMinutes: profile.secondReminderMinutes ?? 0,
      showStreaks: profile.showStreaks ?? true,
      language: deviceLanguage(),
      calmMode: profile.calmMode ?? false,
      tipsSeen: deviceTipsSeen(data),
      todayOrder: restoreTodayOrder(data).profile.todayOrder ?? null,
      offerHabitNote: profile.offerHabitNote ?? false,
      suggestPictures: profile.suggestPictures ?? true,
      units: profile.units ?? 'metric',
      discordWeeklySummary: true,
    },
    habits: data.habits.map((h) => ({
      id: h.id,
      name: h.name,
      kind: h.kind === 'letGo' ? 'letGo' : 'build',
      frequency: h.frequency,
      weeklyTarget: h.weeklyTarget,
      days: h.days,
      timesPerDay: h.timesPerDay,
      reminderTimes: reminderTimesOf(h),
      timerMinutes: h.timerMinutes ?? null,
      picture: h.picture ?? null,
      portionAmount: h.portionAmount ?? null,
      portionUnit: h.portionUnit ?? null,
      pictureOfferAnswered: h.pictureOfferAnswered ?? false,
      pillSlots: pillSlotsOf({ ...h, reminderTimes: reminderTimesOf(h) }),
      routineId: h.routineId,
      routinePosition: h.routinePosition,
      reminderExclusions: exclusions(h.reminderChannels),
      pausedFrom: h.pausedFrom,
      pausedUntil: h.pausedUntil,
      createdAt: h.createdAt,
      nextReminderUtc: null,
      offerNote: offersNote(h),
      pillSlotText: null,
      ...(h.periodWeeks ? { periodWeeks: h.periodWeeks } : {}),
      ...(h.periodWeeks && h.periodAnchor ? { periodAnchor: h.periodAnchor } : {}),
      ...(h.reminderDay ? { reminderDay: h.reminderDay } : {}),
      ...(h.startedOn ? { startedOn: h.startedOn } : {}),
    })),
    routines: data.routines.map((r) => ({
      id: r.id,
      name: r.name,
      reminderTime: r.reminderTime,
      reminderExclusions: exclusions(r.reminderChannels),
      createdAt: madeAt(r.id, profile.createdAt),
      nextReminderUtc: null,
    })),
    logs: byHabit(data.logs).map((log) => {
      const target = timesPerDay.get(log.habitId)!;
      const count = Math.min(log.count, target);
      return {
        habitId: log.habitId,
        date: log.date,
        count,
        completed: log.completed,
        skipped: log.skipped === true,
        guildId: null,
        slots: resizeSlots(slotsOf(log), count, target),
      };
    }),
    slips: byHabit(data.slips ?? []).map((s) => ({
      habitId: s.habitId,
      date: s.date,
      count: s.count,
      reasons: s.reasons,
    })),
    madeItDays: byHabit(data.madeIt ?? []).map((m) => ({ habitId: m.habitId, date: m.date })),
    habitNotes: byHabit(data.habitNotes ?? []).map((n) => ({
      habitId: n.habitId,
      date: n.date,
      text: n.text,
      encrypted: null,
    })),
    dayMarks: [...data.lowDays].sort().map((date) => ({ date, kind: 'lowDay' })),
    dayNotes: [...data.notes]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((n) => ({ date: n.date, text: n.text, mood: n.mood, encrypted: null })),
    moods: data.moods.map((m) => ({
      id: m.id,
      label: m.label,
      emoji: m.emoji,
      archived: m.archived,
      encrypted: null,
      createdAt: madeAt(m.id, profile.createdAt),
    })),
    journalKey: null,
    helps: null,
    account: noAccount(),
  };
}
