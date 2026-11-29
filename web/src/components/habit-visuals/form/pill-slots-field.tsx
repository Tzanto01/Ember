import { ChevronRight, CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from '@/components/form-field';
import { Input } from '@/components/ui/input';
import { pillSlotText } from '@/components/habit-visuals/pictures/pill-slot-text';
import { pillSlots } from '@/lib/habit-visuals/progress';
import { limits } from '@/lib/local/limits';
import type { TimeOfDay } from '@/lib/models';
import {
  type PictureFieldState,
  pillSlotNameError,
  pillSlotNoteError,
  pillSlotRows,
  typePillSlot,
} from './picture-form';

export interface PillSlotsFieldProps<T extends PictureFieldState> {
  value: T;
  onChange: (value: T) => void;
  /** The habit's reminder times, sorted; with one per slot they are the name placeholders. */
  reminderTimes: readonly TimeOfDay[];
  /** The server's `pillSlots` message. */
  error?: string | null;
}

/**
 * The pill box's optional slot names and notes, folded away by default so a plain pill box stays one switch. It
 * opens on its own when a shown slot already has a name or a note, or when the server rejected them. One row per
 * check-in a day; an empty name shows the label Today would use instead (reminder time or "1st", "2nd", …).
 */
export function PillSlotsField<T extends PictureFieldState>({
  value,
  onChange,
  reminderTimes,
  error = null,
}: PillSlotsFieldProps<T>) {
  const { t } = useTranslation();
  const rows = pillSlotRows(value);
  const [open, setOpen] = useState(() => rows.some((slot) => slot.name || slot.note));
  const placeholders = pillSlots(
    { timesPerDay: rows.length, reminderTimes: [...reminderTimes] },
    0,
  ).map((slot) => pillSlotText(slot.label));

  const invalid =
    !!error || rows.some((slot) => pillSlotNameError(slot.name) || pillSlotNoteError(slot.note));

  return (
    <details
      open={open || invalid}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group rounded-lg border border-border"
    >
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-[1.125rem] shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span>{t('habitVisuals.form.pillSlots.summary')}</span>
        <span className="-ml-1 font-normal text-muted-foreground">{t('form.optional')}</span>
      </summary>
      <div className="flex flex-col gap-4 px-3 pt-1 pb-4">
        <p className="text-[0.875rem] text-muted-foreground">
          {t('habitVisuals.form.pillSlots.hint')}
        </p>
        {rows.map((slot, index) => (
          <fieldset key={index} className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 text-[0.875rem] font-semibold">
              {t('habitVisuals.form.pillSlots.slot', { n: index + 1 })}
            </legend>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <FormField
                label={t('habitVisuals.form.pillSlots.name')}
                optional
                error={pillSlotNameError(slot.name)}
              >
                {(field) => (
                  <Input
                    {...field}
                    autoComplete="off"
                    maxLength={limits.pillSlotName}
                    placeholder={placeholders[index]}
                    value={slot.name}
                    onChange={(event) =>
                      onChange(typePillSlot(value, index, { name: event.target.value }))
                    }
                  />
                )}
              </FormField>
              <FormField
                label={t('habitVisuals.form.pillSlots.note')}
                optional
                error={pillSlotNoteError(slot.note)}
              >
                {(field) => (
                  <Input
                    {...field}
                    autoComplete="off"
                    maxLength={limits.pillSlotNote}
                    value={slot.note}
                    onChange={(event) =>
                      onChange(typePillSlot(value, index, { note: event.target.value }))
                    }
                  />
                )}
              </FormField>
            </div>
          </fieldset>
        ))}
        {error && (
          <p role="alert" className="flex items-start gap-2 text-[0.875rem] text-destructive">
            <CircleAlert aria-hidden className="mt-[0.125rem] size-[1.125rem] shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </details>
  );
}
