import type { PillSlotLabel } from '@/lib/habit-visuals/progress';
import { currentLanguage, t } from '@/lib/i18n';
import { formatTime } from '@/lib/local-date';

/** A pill box slot's label as shown: its name, its reminder time, or its ordinal ("2nd", "2." in German). */
export function pillSlotText(label: PillSlotLabel): string {
  const locale = currentLanguage();
  switch (label.kind) {
    case 'name':
      return label.name;
    case 'time':
      return formatTime(label.time, locale);
    case 'ordinal': {
      const form = new Intl.PluralRules(locale, { type: 'ordinal' }).select(label.position);
      return t(
        `habitVisuals.today.ordinal.${form === 'one' || form === 'two' || form === 'few' ? form : 'other'}`,
        { n: label.position },
      );
    }
  }
}
