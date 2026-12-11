import { type PillSlotLabel, pillSlots } from '@/lib/habit-visuals/progress';
import { currentLanguage, t } from '@/lib/i18n';
import { formatTime } from '@/lib/local-date';
import type { Habit } from '@/lib/models';
import type { PillChange } from './shared';

/**
 * A pill box slot's label as shown: its name with its reminder time ("8:00 AM, Morning"), its reminder time alone,
 * "Today's pill" for a lone slot, or its ordinal ("2nd", "2." in German).
 */
export function pillSlotText(label: PillSlotLabel): string {
  const locale = currentLanguage();
  switch (label.kind) {
    case 'name':
      return label.time ? `${formatTime(label.time, locale)}, ${label.name}` : label.name;
    case 'time':
      return formatTime(label.time, locale);
    case 'single':
      return t('habitVisuals.today.pills.single');
    case 'ordinal': {
      const form = new Intl.PluralRules(locale, { type: 'ordinal' }).select(label.position);
      return t(
        `habitVisuals.today.ordinal.${form === 'one' || form === 'two' || form === 'few' ? form : 'other'}`,
        { n: label.position },
      );
    }
  }
}

/** The pill box slot a day edit changed, from the slots before and after it: taken, taken back, or null for any other change. */
export function pillChangeOf(
  habit: Pick<Habit, 'timesPerDay' | 'pillSlots'>,
  before: readonly number[],
  after: readonly number[],
): PillChange | null {
  const added = after.filter((slot) => !before.includes(slot));
  const removed = before.filter((slot) => !after.includes(slot));
  const slot = added.length + removed.length === 1 ? (added[0] ?? removed[0]!) : null;
  const labelled = slot === null ? undefined : pillSlots(habit, [])[slot];
  return labelled
    ? { kind: added.length === 1 ? 'take' : 'takeBack', slot: pillSlotText(labelled.label) }
    : null;
}

/** What the page says after a pill box change: "Morning taken, 1 of 2. Next: Evening." */
export function pillChangeText(
  habit: Pick<Habit, 'name' | 'timesPerDay' | 'pillSlots'>,
  ticked: readonly number[],
  change: PillChange,
): string {
  const next = pillSlots(habit, ticked).find((slot) => !slot.taken);
  const said = t(
    change.kind === 'take'
      ? 'habitVisuals.today.pills.announceTaken'
      : 'habitVisuals.today.pills.announceTakenBack',
    { name: habit.name, slot: change.slot, done: ticked.length, target: habit.timesPerDay },
  );
  return `${said} ${
    next
      ? t('habitVisuals.today.pills.announceNext', { slot: pillSlotText(next.label) })
      : t('habitVisuals.today.pills.announceAll')
  }`;
}
