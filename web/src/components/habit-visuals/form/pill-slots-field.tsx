import { ChevronRight, CircleAlert } from 'lucide-react';
import { Fragment, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  /** The habit's reminder times, sorted; with one per slot they label the rows and are the name placeholders. */
  reminderTimes: readonly TimeOfDay[];
  /** The server's `pillSlots` message. */
  error?: string | null;
}

/**
 * The pill box's optional slot names and notes, folded away by default so a plain pill box stays one switch. It
 * opens on its own when a shown slot already has a name or a note, or when the server rejected them. One compact
 * row per check-in a day, labelled like Today labels an unnamed slot (reminder time or "1st", "2nd", …), with the
 * name and note side by side under shared column headers; on a narrow screen the label moves above its inputs.
 */
export function PillSlotsField<T extends PictureFieldState>({
  value,
  onChange,
  reminderTimes,
  error = null,
}: PillSlotsFieldProps<T>) {
  const { t } = useTranslation();
  const id = useId();
  const rows = pillSlotRows(value);
  const [open, setOpen] = useState(() => rows.some((slot) => slot.name || slot.note));
  const labels = pillSlots({ timesPerDay: rows.length, reminderTimes: [...reminderTimes] }, 0).map(
    (slot) => pillSlotText(slot.label),
  );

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
      <div className="@container flex flex-col gap-3 px-3 pt-1 pb-4">
        <p className="text-[0.875rem] text-muted-foreground">
          {t('habitVisuals.form.pillSlots.hint')}
        </p>
        <div className="grid grid-cols-[minmax(6rem,2fr)_minmax(0,3fr)] items-center gap-x-2 gap-y-2 @[16rem]:grid-cols-[auto_minmax(6rem,2fr)_minmax(0,3fr)]">
          <span aria-hidden className="hidden @[16rem]:block" />
          <span aria-hidden className="text-[0.875rem] font-medium">
            {t('habitVisuals.form.pillSlots.name')}
          </span>
          <span aria-hidden className="text-[0.875rem] font-medium">
            {t('habitVisuals.form.pillSlots.note')}
          </span>
          {rows.map((slot, index) => {
            const label = labels[index] ?? '';
            const nameError = pillSlotNameError(slot.name);
            const noteError = pillSlotNoteError(slot.note);
            const nameErrorId = `${id}-${index}-name-error`;
            const noteErrorId = `${id}-${index}-note-error`;
            return (
              <Fragment key={index}>
                <span
                  aria-hidden
                  className="col-span-full -mb-1 text-[0.875rem] font-semibold text-muted-foreground @[16rem]:col-span-1 @[16rem]:mb-0"
                >
                  {label}
                </span>
                <Input
                  aria-label={t('habitVisuals.form.pillSlots.nameFor', { slot: label })}
                  aria-describedby={nameError ? nameErrorId : undefined}
                  aria-invalid={nameError ? true : undefined}
                  autoComplete="off"
                  className="px-2.5"
                  maxLength={limits.pillSlotName}
                  placeholder={label}
                  value={slot.name}
                  onChange={(event) =>
                    onChange(typePillSlot(value, index, { name: event.target.value }))
                  }
                />
                <Input
                  aria-label={t('habitVisuals.form.pillSlots.noteFor', { slot: label })}
                  aria-describedby={noteError ? noteErrorId : undefined}
                  aria-invalid={noteError ? true : undefined}
                  autoComplete="off"
                  className="px-2.5"
                  maxLength={limits.pillSlotNote}
                  value={slot.note}
                  onChange={(event) =>
                    onChange(typePillSlot(value, index, { note: event.target.value }))
                  }
                />
                {nameError && <SlotError id={nameErrorId} message={nameError} />}
                {noteError && <SlotError id={noteErrorId} message={noteError} />}
              </Fragment>
            );
          })}
        </div>
        {error && <SlotError message={error} />}
      </div>
    </details>
  );
}

function SlotError({ id, message }: { id?: string; message: string }) {
  return (
    <p
      id={id}
      role="alert"
      className="col-span-full flex items-start gap-2 text-[0.875rem] text-destructive"
    >
      <CircleAlert aria-hidden className="mt-[0.125rem] size-[1.125rem] shrink-0" />
      <span>{message}</span>
    </p>
  );
}
