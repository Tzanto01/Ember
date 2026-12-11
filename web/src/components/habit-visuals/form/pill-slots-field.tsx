import { CircleAlert } from 'lucide-react';
import { Fragment, type ReactNode, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useJournal } from '@/components/journal/journal-context';
import { Input } from '@/components/ui/input';
import { useStore } from '@/lib/store';
import { pillSlotText } from '@/components/habit-visuals/pictures/pill-slot-text';
import { limits } from '@/lib/local/limits';
import { cn } from '@/lib/utils';
import {
  type PictureFieldState,
  pillSlotNameError,
  pillSlotNoteError,
  pillSlotRows,
  pillSlotTimeError,
  typePillSlot,
} from './picture-form';

export interface PillSlotsFieldProps<T extends PictureFieldState> {
  value: T;
  onChange: (value: T) => void;
  /** False hides the slot times, where reminders can't go out. */
  showTimes?: boolean;
  /** The server's `pillSlots` or `reminderTimes` message. */
  error?: string | null;
}

/**
 * The pill box slots, always open: one compact row per check-in a day, labelled "1st", "2nd", … (as Today labels a
 * slot without a name or time), with an optional reminder time, name and note side by side under shared column
 * headers. On a narrow container the label moves above its inputs, and with times the time gets its own line with the
 * name and note side by side under it, each with its own small heading. A time not later than the times above it is
 * flagged on its row.
 */
export function PillSlotsField<T extends PictureFieldState>({
  value,
  onChange,
  showTimes = true,
  error = null,
}: PillSlotsFieldProps<T>) {
  const { t } = useTranslation();
  const id = useId();
  const journal = useJournal();
  const journalState = useStore(journal.state);
  const turningOff = useStore(journal.turningOff);
  const privateText = journalState !== 'off' && !turningOff;
  const textLocked = journalState === 'locked' && !turningOff;
  const rows = pillSlotRows(value);

  return (
    <div
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={cn(`${id}-hint`, error && `${id}-error`)}
      className="@container flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <p id={`${id}-title`} className="font-medium">
          {t('habitVisuals.form.pillSlots.title')}{' '}
          <span className="font-normal text-muted-foreground">{t('form.optional')}</span>
        </p>
        <p id={`${id}-hint`} className="text-[0.875rem] text-muted-foreground">
          {t(
            showTimes
              ? 'habitVisuals.form.pillSlots.hintTimes'
              : 'habitVisuals.form.pillSlots.hint',
          )}{' '}
          {privateText &&
            t(
              textLocked
                ? 'habitVisuals.form.pillSlots.locked'
                : 'habitVisuals.form.pillSlots.private',
            )}
        </p>
      </div>
      <div
        className={cn(
          'grid items-center gap-x-2 gap-y-2',
          showTimes
            ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @[26rem]:grid-cols-[auto_auto_minmax(0,2fr)_minmax(0,3fr)]'
            : 'grid-cols-[minmax(6rem,2fr)_minmax(0,3fr)] @[16rem]:grid-cols-[auto_minmax(6rem,2fr)_minmax(0,3fr)]',
        )}
      >
        <span
          aria-hidden
          className={cn('hidden', showTimes ? '@[26rem]:block' : '@[16rem]:block')}
        />
        {showTimes && (
          <span aria-hidden className={headerClass(showTimes)}>
            {t('habitVisuals.form.pillSlots.time')}
          </span>
        )}
        <span aria-hidden className={headerClass(showTimes)}>
          {t('habitVisuals.form.pillSlots.name')}
        </span>
        <span aria-hidden className={headerClass(showTimes)}>
          {t('habitVisuals.form.pillSlots.note')}
        </span>
        {rows.map((slot, index) => {
          const label = pillSlotText({ kind: 'ordinal', position: index + 1 });
          const timeError = showTimes ? pillSlotTimeError(rows, index) : null;
          const nameError = pillSlotNameError(slot.name);
          const noteError = pillSlotNoteError(slot.note);
          const errorId = (field: string) => `${id}-${index}-${field}-error`;
          return (
            <Fragment key={index}>
              <span
                aria-hidden
                className={cn(
                  'col-span-full -mb-1 text-[0.875rem] font-semibold text-muted-foreground',
                  showTimes
                    ? '@[26rem]:col-span-1 @[26rem]:mb-0'
                    : '@[16rem]:col-span-1 @[16rem]:mb-0',
                )}
              >
                {label}
              </span>
              {showTimes && (
                <SlotInput
                  label={t('habitVisuals.form.pillSlots.time')}
                  className="col-span-full @[26rem]:col-span-1"
                >
                  <Input
                    type="time"
                    aria-label={t('habitVisuals.form.pillSlots.timeFor', { slot: label })}
                    aria-describedby={timeError ? errorId('time') : undefined}
                    aria-invalid={timeError ? true : undefined}
                    className="w-auto px-2"
                    value={slot.time ?? ''}
                    onChange={(event) =>
                      onChange(typePillSlot(value, index, { time: event.target.value || null }))
                    }
                  />
                </SlotInput>
              )}
              <SlotInput label={showTimes ? t('habitVisuals.form.pillSlots.name') : null}>
                <Input
                  aria-label={t('habitVisuals.form.pillSlots.nameFor', { slot: label })}
                  aria-describedby={nameError ? errorId('name') : undefined}
                  aria-invalid={nameError ? true : undefined}
                  autoComplete="off"
                  className="px-2.5"
                  maxLength={limits.pillSlotName}
                  disabled={textLocked}
                  value={slot.name}
                  onChange={(event) =>
                    onChange(typePillSlot(value, index, { name: event.target.value }))
                  }
                />
              </SlotInput>
              <SlotInput label={showTimes ? t('habitVisuals.form.pillSlots.note') : null}>
                <Input
                  aria-label={t('habitVisuals.form.pillSlots.noteFor', { slot: label })}
                  aria-describedby={noteError ? errorId('note') : undefined}
                  aria-invalid={noteError ? true : undefined}
                  autoComplete="off"
                  className="px-2.5"
                  maxLength={limits.pillSlotNote}
                  disabled={textLocked}
                  value={slot.note}
                  onChange={(event) =>
                    onChange(typePillSlot(value, index, { note: event.target.value }))
                  }
                />
              </SlotInput>
              {timeError && <SlotError id={errorId('time')} message={timeError} />}
              {nameError && <SlotError id={errorId('name')} message={nameError} />}
              {noteError && <SlotError id={errorId('note')} message={noteError} />}
            </Fragment>
          );
        })}
      </div>
      {error && <SlotError id={`${id}-error`} message={error} />}
    </div>
  );
}

/** The shared column headers; with times they only show on a wide container, where the inputs sit in one row. */
function headerClass(showTimes: boolean): string {
  return cn('text-[0.875rem] font-medium', showTimes && 'hidden @[26rem]:block');
}

/** One slot input with its own small heading on a narrow container (none when `label` is null). */
function SlotInput({
  label,
  className,
  children,
}: {
  label: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      {label && (
        <span aria-hidden className="text-[0.875rem] font-medium @[26rem]:hidden">
          {label}
        </span>
      )}
      {children}
    </div>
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
