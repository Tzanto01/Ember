import { useQuery } from '@tanstack/react-query';
import { Dialog } from 'radix-ui';
import { type SubmitEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { BusyButton, TapLink } from '@/components/auth/busy-button';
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
import { dismissedNotices, dismissNotice } from '@/lib/notices';
import { asApiError, problemToMessage } from '@/lib/problem';
import { journalKey } from '@/lib/query-keys';
import { api, auth, localMode } from '@/lib/services';
import { useStore } from '@/lib/store';
import { showToast } from '@/lib/toast';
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
const journalSetup = '/settings/journal#journal';
const noNotes: ReadonlySet<string> = new Set();

/** Moves focus to the element as it mounts, so the sheet opens on it instead of its close button. */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** Query key of one habit's notes around `date`, so History and Today read the same cache. */
export const habitNotesKey = (habitId: string, date: LocalDateString) =>
  [...journalKey, 'habit', habitId, date] as const;

/**
 * The id under which this device remembers (in the dismissed notices) that the account answered the first-note
 * question, "Private (encrypted)" or "Normal".
 */
export const noteChoiceId = (accountId: string) => `note-choice.${accountId}`;

/**
 * Ids of the habits with a readable note on `date`, for the note mark on Today's cards. Empty while unknown: loading,
 * failed, or the private journal locked on this device.
 */
export function useNotedHabits(
  date: LocalDateString | null,
  enabled: boolean,
): ReadonlySet<string> {
  const journal = useJournal();
  const state = useStore(journal.state);
  const changed = useStore(journal.changed);
  const readable = enabled && !!date && state !== 'locked';
  const query = useQuery({
    queryKey: [...journalKey, 'noted', date, changed],
    queryFn: () => journal.habitNotes(date!, date!),
    enabled: readable,
  });
  const notes = query.data?.notes;
  return useMemo(
    () => (readable && notes ? new Set(notes.map((n) => n.habitId)) : noNotes),
    [readable, notes],
  );
}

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
  /**
   * The element that gets focus back when the sheet closes, when it isn't the one focused as it opened (a menu item
   * that is gone by then); null falls back to that one.
   */
  returnFocus?: () => HTMLElement | null;
  /** Called with the updated habit after "Not for this habit" turned its note offer off, just before the sheet closes. */
  onOfferOff?: (habit: AnyHabit) => void;
}

/**
 * The short note on one habit's day: up to 280 characters with a counter, "Save note" and "Not now" (after a check-in
 * also "Not for this habit"), and the habit's earlier notes. Online only; when the save fails the text stays, and a save
 * or removal shows a short toast. Encrypted like day notes while the private journal is on; while it is off the sheet
 * says notes are readable on the server and links to the journal setup. The first time an account with the journal
 * off and no notes on the habit opens it, it asks "Normal" or "Private (encrypted)" once (remembered on this device);
 * Private leads to the journal setup. While the journal is locked on this device the sheet says so and shows no notes,
 * only "Not now" and "Not for this habit". Opens on the text box (or the first answer); mount it with a new `key` each
 * time it opens so it starts from the stored note.
 */
export function NoteSheet({
  habit,
  date,
  open,
  onOpenChange,
  afterCheckIn = false,
  returnFocus,
  onOfferOff,
}: NoteSheetProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const journal = useJournal();
  const state = useStore(journal.state);
  const changed = useStore(journal.changed);
  const turningOff = useStore(journal.turningOff);
  const local = useStore(localMode.mode) === 'local';
  const me = useStore(auth.me);
  const dismissed = useStore(dismissedNotices);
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
  const isToday = me?.localToday === date;
  const choiceId = me && !local && state === 'off' ? noteChoiceId(me.id) : null;
  const unanswered = !!choiceId && !dismissed.includes(choiceId);
  const asking = unanswered && query.isSuccess && notes.length === 0;
  const privacy = local
    ? 'habitNote.privacyLocal'
    : state === 'unlocked' && !turningOff
      ? 'habitNote.privacy'
      : 'habitNote.privacyServer';

  function change(next: boolean): void {
    if (!busy) onOpenChange(next);
  }

  function choosePrivate(): void {
    dismissNotice(choiceId!);
    onOpenChange(false);
    void navigate(journalSetup);
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy('note');
    setProblem(null);
    try {
      await journal.saveHabitNote(habit.id, date, text);
      showToast(t(length > 0 ? 'habitNote.saved' : 'habitNote.deleted', { name: habit.name }));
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

  let body;
  if (locked) {
    body = (
      <div className="flex flex-col gap-4">
        <JournalLocked>{t('habitNote.locked')}</JournalLocked>
        {problemNotice}
        <div className={actionRow}>{offerActions}</div>
      </div>
    );
  } else if (asking) {
    const choiceHeading = `habit-note-${habit.id}-choice`;
    body = (
      <div className="flex flex-col gap-4">
        <div role="group" aria-labelledby={choiceHeading} className="flex flex-col gap-3">
          <p id={choiceHeading} className="font-medium">
            {t('habitNote.choice.question')}
          </p>
          <NoteChoice
            id={`${choiceHeading}-normal`}
            buttonRef={focusOnMount}
            title={t('habitNote.choice.normal')}
            hint={t('habitNote.choice.normalHint')}
            onChoose={() => dismissNotice(choiceId!)}
          />
          <NoteChoice
            id={`${choiceHeading}-private`}
            title={t('habitNote.choice.private')}
            hint={t('habitNote.choice.privateHint')}
            onChoose={choosePrivate}
          />
          <p className="text-[0.875rem] text-muted-foreground">{t('habitNote.choice.later')}</p>
        </div>
        {problemNotice}
        <div className={actionRow}>{offerActions}</div>
      </div>
    );
  } else if (unanswered && query.isPending) {
    body = <div className={actionRow}>{offerActions}</div>;
  } else {
    body = (
      <form className="flex flex-col gap-4" onSubmit={(event) => void save(event)}>
        <div className="flex flex-col gap-2">
          <label htmlFor={`habit-note-${habit.id}`} className="font-medium">
            {isToday ? t('habitNote.label') : t('habitNote.labelDay')}
          </label>
          <textarea
            ref={focusOnMount}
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
            <span id="habit-note-privacy">{t(privacy)}</span>
            <span aria-hidden="true" className="shrink-0 tabular-nums">
              {t('habitNote.counter', { count: length, max: maxHabitNote })}
            </span>
            <span id={counterId} className="sr-only">
              {t('journal.counter', { count: length, max: maxHabitNote })}
            </span>
          </p>
          {state === 'off' && !local && (
            <TapLink to={journalSetup} className="self-start text-[0.875rem] font-normal">
              {t('habitNote.makePrivate')}
            </TapLink>
          )}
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
    );
  }

  return (
    <Dialog.Root open={open} onOpenChange={change}>
      <SheetContent
        onCloseAutoFocus={(event) => {
          const target = returnFocus?.();
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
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
        {body}
      </SheetContent>
    </Dialog.Root>
  );
}

/** One answer to the first-note question: its title is the button's name, its one-line hint the description. */
function NoteChoice({
  id,
  buttonRef,
  title,
  hint,
  onChoose,
}: {
  id: string;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  title: string;
  hint: string;
  onChoose: () => void;
}) {
  return (
    <Button
      ref={buttonRef}
      type="button"
      variant="outline"
      block
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-hint`}
      className="flex-col items-start gap-0.5 py-3 text-left"
      onClick={onChoose}
    >
      <span id={`${id}-title`}>{title}</span>
      <span id={`${id}-hint`} className="text-[0.875rem] font-normal text-muted-foreground">
        {hint}
      </span>
    </Button>
  );
}
