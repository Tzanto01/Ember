import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '@/components/auth/busy-button';
import { JournalLocked } from '@/components/journal/day-journal';
import { useJournal } from '@/components/journal/journal-context';
import { Button } from '@/components/ui/button';
import { controlClass } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { SheetClose, SheetContent } from '@/components/ui/sheet';
import { maxHabitNote } from '@/lib/journal/journal';
import { JournalLockedError } from '@/lib/journal/types';
import { addDays, formatDate } from '@/lib/local-date';
import type { AnyHabit, LocalDateString } from '@/lib/models';
import { asApiError, problemToMessage } from '@/lib/problem';
import { journalKey } from '@/lib/query-keys';
import { api, auth } from '@/lib/services';
import { useStore } from '@/lib/store';
import { cn } from '@/lib/utils';

/** How far back the sheet looks for earlier notes on the habit, and how many it shows. */
const earlierDays = 60;
const earlierShown = 3;
const earlierDate: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
};
const actionRow = 'flex flex-col gap-3 sm:flex-row-reverse sm:flex-wrap';

/** Query key of one habit's notes around `date`, so History and Today read the same cache. */
export const habitNotesKey = (habitId: string, date: LocalDateString) =>
  [...journalKey, 'habit', habitId, date] as const;

export interface NoteSheetProps {
  habit: { id: string; name: string };
  date: LocalDateString;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Opened right after a check-in (the note offer): adds the gentle "you can skip this" line and "Not for this habit",
   * which turns the habit's own note offer off.
   */
  afterCheckIn?: boolean;
  /** Called after the note was saved (`saved: true`) or deleted. */
  onSaved?: (saved: boolean) => void;
  /** Called with the updated habit after "Not for this habit" turned its note offer off, just before the sheet closes. */
  onOfferOff?: (habit: AnyHabit) => void;
}

/**
 * The short note on one habit's day: up to 280 characters with a counter, "Save note" and "Not now" (after a check-in
 * also "Not for this habit"), and the habit's earlier notes. Online only; when the save fails the text stays. Encrypted
 * like day notes while the private journal is on; while it is locked on this device the sheet says so and shows
 * no notes, only "Not now" and "Not for this habit". Mount it with a new `key` each time it opens so it starts from the stored note.
 */
export function NoteSheet({
  habit,
  date,
  open,
  onOpenChange,
  afterCheckIn = false,
  onSaved,
  onOfferOff,
}: NoteSheetProps) {
  const { t } = useTranslation();
  const journal = useJournal();
  const state = useStore(journal.state);
  const changed = useStore(journal.changed);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<'note' | 'offers' | null>(null);
  const [problem, setProblem] = useState<{ heading: string; text: string } | null>(null);
  const query = useQuery({
    queryKey: [...habitNotesKey(habit.id, date), changed],
    queryFn: () => journal.habitNotes(addDays(date, -earlierDays), date, habit.id),
    enabled: open && state !== 'locked',
  });
  const notes = query.data?.notes ?? [];
  const stored = notes.find((n) => n.date === date)?.text ?? '';
  const earlier = notes
    .filter((n) => n.date < date)
    .reverse()
    .slice(0, earlierShown);
  const text = draft ?? stored;
  const length = text.trim().length;
  const counterId = `habit-note-${habit.id}-count`;
  const locked = state === 'locked';
  const canSave = query.isSuccess && draft !== null && draft.trim() !== stored;
  const isToday = useStore(auth.me)?.localToday === date;

  function change(next: boolean): void {
    if (!busy) onOpenChange(next);
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy('note');
    setProblem(null);
    try {
      await journal.saveHabitNote(habit.id, date, text);
      onSaved?.(length > 0);
      onOpenChange(false);
    } catch (error) {
      if (error instanceof JournalLockedError || error instanceof RangeError)
        setProblem({ heading: t('habitNote.notSaved'), text: error.message });
      else if (!asApiError(error).handled)
        setProblem({ heading: t('habitNote.notSaved'), text: t('habitNote.saveFailed') });
    } finally {
      setBusy(null);
    }
  }

  async function stopOffer(): Promise<void> {
    if (busy) return;
    setBusy('offers');
    setProblem(null);
    try {
      onOfferOff?.(await api.updateHabit(habit.id, { offerNote: false }));
      onOpenChange(false);
    } catch (error) {
      const apiError = asApiError(error);
      if (!apiError.handled)
        setProblem({
          heading: t('habitNote.offersStillOn'),
          text: problemToMessage(apiError).message,
        });
    } finally {
      setBusy(null);
    }
  }

  const problemNotice = problem && (
    <Notice tone="notice" heading={problem.heading}>
      <p>{problem.text}</p>
    </Notice>
  );
  const offerActions = (
    <>
      <Dialog.Close asChild>
        <Button
          type="button"
          variant="ghost"
          block
          className="sm:w-auto"
          aria-disabled={!!busy || undefined}
        >
          {t('habitNote.notNow')}
        </Button>
      </Dialog.Close>
      {afterCheckIn && (
        <BusyButton
          type="button"
          variant="ghost"
          block
          className="text-muted-foreground sm:mr-auto sm:w-auto"
          busy={busy === 'offers'}
          busyLabel={t('habitNote.saving')}
          aria-disabled={!!busy || undefined}
          onClick={() => void stopOffer()}
        >
          {t('habitNote.notForHabit')}
        </BusyButton>
      )}
    </>
  );

  return (
    <Dialog.Root open={open} onOpenChange={change}>
      <SheetContent>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1 pt-2">
            <Dialog.Title className="text-[1.375rem] [overflow-wrap:anywhere]">
              {habit.name}
            </Dialog.Title>
            <Dialog.Description className="text-muted-foreground">
              {afterCheckIn
                ? t('habitNote.offer')
                : formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' })}
            </Dialog.Description>
          </div>
          <SheetClose label={t('habitNote.close')} aria-disabled={!!busy || undefined} />
        </div>
        {locked ? (
          <div className="flex flex-col gap-4">
            <JournalLocked>{t('habitNote.locked')}</JournalLocked>
            {problemNotice}
            <div className={actionRow}>{offerActions}</div>
          </div>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(event) => void save(event)}>
            <div className="flex flex-col gap-2">
              <label htmlFor={`habit-note-${habit.id}`} className="font-medium">
                {isToday ? t('habitNote.label') : t('habitNote.labelDay')}
              </label>
              <textarea
                id={`habit-note-${habit.id}`}
                aria-describedby={`${counterId} habit-note-privacy`}
                value={text}
                maxLength={maxHabitNote}
                rows={3}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setProblem(null);
                }}
                className={cn(controlClass, 'min-h-[6rem] resize-y leading-relaxed')}
              />
              <p className="flex justify-between gap-3 text-[0.875rem] text-muted-foreground">
                <span id="habit-note-privacy">{t('habitNote.privacy')}</span>
                <span aria-hidden="true" className="shrink-0 tabular-nums">
                  {t('habitNote.counter', { count: length, max: maxHabitNote })}
                </span>
                <span id={counterId} className="sr-only">
                  {t('journal.counter', { count: length, max: maxHabitNote })}
                </span>
              </p>
            </div>
            {query.isError && (
              <Notice tone="notice" heading={t('habitNote.loadFailed')}>
                <Button type="button" variant="secondary" onClick={() => void query.refetch()}>
                  {t('today.tryAgain')}
                </Button>
              </Notice>
            )}
            {problemNotice}
            <div className={actionRow}>
              <BusyButton
                type="submit"
                block
                className="sm:w-auto"
                busy={busy === 'note'}
                busyLabel={t('habitNote.saving')}
                aria-disabled={!canSave || !!busy || undefined}
              >
                {t('habitNote.save')}
              </BusyButton>
              {offerActions}
            </div>
            {earlier.length > 0 && (
              <section
                aria-labelledby={`habit-note-${habit.id}-earlier`}
                className="flex flex-col gap-2"
              >
                <h3 id={`habit-note-${habit.id}-earlier`} className="text-[1rem]">
                  {t('habitNote.earlier', { name: habit.name })}
                </h3>
                <ul role="list" className="flex flex-col gap-1.5 text-[0.875rem]">
                  {earlier.map((note) => (
                    <li key={note.date} className="[overflow-wrap:anywhere]">
                      <span className="font-medium">{formatDate(note.date, earlierDate)}</span>
                      <span className="text-muted-foreground"> · {note.text}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </form>
        )}
      </SheetContent>
    </Dialog.Root>
  );
}
