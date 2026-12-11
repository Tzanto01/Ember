import { cn } from '@/lib/utils';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { type SubmitEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, type Location, useLocation, useNavigate } from 'react-router';
import { FormField, fieldMessages, focusFirstInvalid } from '@/components/form-field';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { cardVariants } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Notice, type NoticeTone } from '@/components/ui/notice';
import { env } from '@/lib/env';
import { uuidv7 } from '@/lib/ids';
import { t } from '@/lib/i18n';
import type { Habit, NewRoutine, Routine, RoutinePatch } from '@/lib/models';
import { asApiError, type FriendlyProblem, problemToMessage } from '@/lib/problem';
import { routinesKey, todayKey } from '@/lib/query-keys';
import {
  clearRoutineDraft,
  type HabitReturn,
  readRoutineDraft,
  routineFormReturn,
  saveRoutineDraft,
} from '@/lib/routine-draft';
import { api, localMode } from '@/lib/services';
import { useStore } from '@/lib/store';
import { RoutineHabits } from './routine-habits';

/** Contract name rule: 1 to 50 characters after trimming. Null when valid. */
export function routineNameError(name: string): string | null {
  const length = name.trim().length;
  if (length === 0) return t('routine.nameMissing');
  if (length > 50) return fieldMessages.maxLength(50);
  return null;
}

/** The notice copy for a failed call (with `creating`, 409 is the limit), or null when the HTTP layer already acted. */
function failure(error: unknown, creating = false): FriendlyProblem | null {
  const apiError = asApiError(error);
  if (apiError.handled) return null;
  const problem = problemToMessage(apiError);
  return creating && apiError.status === 409 ? { ...problem, message: t('routines.limit') } : problem;
}

/** The form's values as sent: the trimmed name, the listed habits and the reminder time ('' for none). */
interface RoutineValues {
  name: string;
  habitIds: string[];
  reminderTime: string;
}

/**
 * The `PATCH /api/routines/{id}` body that brings `routine` to `values`, comparing only its habits in `known`; empty when
 * nothing changed.
 */
function routinePatch(routine: Routine, values: RoutineValues, known: Set<string>): RoutinePatch {
  const patch: RoutinePatch = {};
  if (values.name !== routine.name) patch.name = values.name;
  if (values.habitIds.join() !== routine.habitIds.filter((id) => known.has(id)).join())
    patch.habitIds = values.habitIds;
  if (!values.reminderTime && routine.reminderTime !== null) patch.clearReminder = true;
  else if (values.reminderTime && values.reminderTime !== routine.reminderTime)
    patch.reminderTime = values.reminderTime;
  return patch;
}

interface Feedback {
  tone: NoticeTone;
  text: string;
}

/**
 * The form's first values: the routine's own, or those kept when the user left for "Create a new habit", with the
 * habit made there added last. Only habits in `known` are listed.
 */
function startValues(
  routine: Routine | null,
  known: Set<string>,
  { pathname, state }: Location,
): { values: RoutineValues; addedHabitId: string | null } {
  const back = routineFormReturn(state);
  const draft = back ? readRoutineDraft(pathname) : null;
  const habitIds = (draft?.habitIds ?? routine?.habitIds ?? []).filter((id) => known.has(id));
  const added = draft && back?.addedHabitId && known.has(back.addedHabitId) ? back.addedHabitId : null;
  if (added && !habitIds.includes(added)) habitIds.push(added);
  return {
    values: {
      name: draft?.name ?? routine?.name ?? '',
      habitIds,
      reminderTime: draft?.reminderTime ?? routine?.reminderTime ?? '',
    },
    addedHabitId: added,
  };
}

export interface RoutineDetailsProps {
  /** Null while creating. */
  routine: Routine | null;
  habits: Habit[];
  routines: Routine[];
}

/**
 * The routine form: name, ordered habits and reminder time. Creating posts everything and lands on `/routines`;
 * editing sends only the changed fields, or says "Nothing has changed yet.".
 */
export function RoutineDetails({ routine, habits, routines }: RoutineDetailsProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const root = useRef<HTMLFormElement>(null);
  const location = useLocation();
  const known = new Set(habits.map((h) => h.id));
  const [start] = useState(() => startValues(routine, known, location));
  const [name, setName] = useState(start.values.name);
  const [habitIds, setHabitIds] = useState(start.values.habitIds);
  const [reminderTime, setReminderTime] = useState(start.values.reminderTime);
  const [newId] = useState(uuidv7);
  const localWeb = useStore(localMode.mode) === 'local' && !env.native;
  const [touched, setTouched] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Feedback | null>(() => {
    const created = habits.find((h) => h.id === start.addedHabitId);
    return created ? { tone: 'success', text: t('routine.habits.created', { name: created.name }) } : null;
  });

  useEffect(clearRoutineDraft, []);

  const triedCreate = useRef(false);

  const save = useMutation({
    mutationFn: async (body: NewRoutine | RoutinePatch) => {
      if (routine) return api.updateRoutine(routine.id, body);
      const created = body as NewRoutine;
      const resent = triedCreate.current;
      triedCreate.current = true;
      const saved = await api.createRoutine({ ...created, id: newId });
      const values = { name: created.name, habitIds: created.habitIds ?? [], reminderTime: created.reminderTime ?? '' };
      const patch = resent ? routinePatch(saved, values, known) : {};
      return Object.keys(patch).length ? api.updateRoutine(saved.id, patch) : saved;
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<Routine[]>(routinesKey, (list) =>
        list && (routine ? list.map((r) => (r.id === saved.id ? saved : r)) : [...list, saved]),
      );
      void queryClient.invalidateQueries({ queryKey: routinesKey });
      void queryClient.invalidateQueries({ queryKey: todayKey });
      if (!routine) {
        void navigate('/routines');
        return;
      }
      setTouched(false);
      setFeedback({ tone: 'success', text: t('habitEdit.saved') });
    },
    onError: (error) => {
      const problem = failure(error, !routine);
      if (!problem) return;
      setFieldErrors(problem.fields);
      setFeedback({ tone: 'notice', text: problem.message });
    },
  });

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (save.isPending) return;
    flushSync(() => {
      setFeedback(null);
      setTouched(true);
    });
    if (routineNameError(name)) {
      focusFirstInvalid(root.current);
      return;
    }
    const trimmed = name.trim();
    setFieldErrors({});
    if (!routine) {
      const body: NewRoutine = { name: trimmed, habitIds };
      if (reminderTime) body.reminderTime = reminderTime;
      save.mutate(body);
      return;
    }
    const patch = routinePatch(routine, { name: trimmed, habitIds, reminderTime }, known);
    if (Object.keys(patch).length === 0) {
      setFeedback({ tone: 'info', text: t('habitEdit.unchanged') });
      return;
    }
    save.mutate(patch);
  }

  const nameError = (touched ? routineNameError(name) : null) ?? fieldErrors['name'] ?? null;

  return (
    <form
      ref={root}
      noValidate
      onSubmit={submit}
      aria-labelledby="routine-details-heading"
      className={cardVariants({ className: 'gap-5' })}
    >
      <h2 id="routine-details-heading" className="text-[1.375rem]">
        {t('habitEdit.details')}
      </h2>
      <FormField label={t('habitFields.name')} error={nameError} id="routine-name">
        {(field) => (
          <>
            <Input
              {...field}
              aria-describedby={cn(field['aria-describedby'], name.trim().length >= 40 && `${field.id}-count`) || undefined}
              autoComplete="off"
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setTouched(true)}
            />
            {name.trim().length >= 40 && (
              <p id={`${field.id}-count`} className="self-end text-[0.875rem] text-muted-foreground">
                {t('habitFields.nameCounter', { count: name.trim().length, max: 50 })}
              </p>
            )}
          </>
        )}
      </FormField>
      <RoutineHabits
        value={habitIds}
        onChange={setHabitIds}
        habits={habits}
        routines={routines}
        routineId={routine?.id ?? null}
        error={fieldErrors['habitIds'] ?? null}
      />
      <div>
        <Button variant="secondary" asChild>
          <Link
            to="/habits/new"
            state={{ returnTo: location.pathname } satisfies HabitReturn}
            onClick={() => saveRoutineDraft(location.pathname, { name, habitIds, reminderTime })}
          >
            <Plus aria-hidden />
            {t('routine.habits.createNew')}
          </Link>
        </Button>
      </div>
      {!localWeb && (
        <>
          <FormField
            label={t('habitFields.reminderTime')}
            optional
            hint={t('routine.reminderHint')}
            error={fieldErrors['reminderTime'] ?? null}
          >
            {(field) => (
              <Input
                {...field}
                type="time"
                className="max-w-[12rem]"
                value={reminderTime}
                onChange={(event) => setReminderTime(event.target.value)}
              />
            )}
          </FormField>
          {!routine && (
            <p className="text-[0.875rem] text-muted-foreground">
              {t('routine.afterSave')}
            </p>
          )}
        </>
      )}
      {feedback && <Notice tone={feedback.tone}>{feedback.text}</Notice>}
      <div className="flex flex-col gap-3">
        <Button type="submit" block aria-disabled={save.isPending || undefined}>
          {save.isPending ? (
            <>
              <Spinner />
              {t('habitEdit.saving')}
            </>
          ) : routine ? (
            t('habitEdit.save')
          ) : (
            t('routine.create')
          )}
        </Button>
        <Button variant="ghost" block asChild>
          <Link to="/routines">{routine ? t('routine.back') : t('habitNew.cancel')}</Link>
        </Button>
      </div>
    </form>
  );
}

/** "Delete routine" with an inline confirm: Escape or "Keep it" cancels; its habits stay. Success goes to `/routines`. */
export function RoutineDelete({ routine }: { routine: Routine }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const deleting = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<FriendlyProblem | null>(null);

  const remove = useMutation({
    mutationFn: () => api.deleteRoutine(routine.id),
    onSuccess: () => {
      queryClient.setQueryData<Routine[]>(routinesKey, (list) => list?.filter((r) => r.id !== routine.id));
      void queryClient.invalidateQueries({ queryKey: todayKey });
      void navigate('/routines');
    },
    onError: (error) => setProblem(failure(error)),
    onSettled: () => {
      deleting.current = false;
    },
  });

  function ask(): void {
    flushSync(() => {
      setProblem(null);
      setConfirming(true);
    });
    document.getElementById('routine-delete-confirm')?.focus();
  }

  function cancel(): void {
    if (deleting.current) return;
    flushSync(() => setConfirming(false));
    document.getElementById('routine-delete-start')?.focus();
  }

  function confirm(): void {
    if (deleting.current) return;
    deleting.current = true;
    setProblem(null);
    remove.mutate();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') cancel();
  }

  return (
    <section aria-labelledby="routine-delete-heading" className={cardVariants({ variant: 'farewell' })}>
      <h2 id="routine-delete-heading" className="text-[1.375rem]">
        {t('routine.delete')}
      </h2>
      {confirming ? (
        <div
          id="routine-delete-confirm"
          role="group"
          aria-labelledby="routine-delete-question"
          tabIndex={-1}
          onKeyDown={onKeyDown}
          className="flex flex-col gap-3 focus:outline-none"
        >
          <p id="routine-delete-question">
            {t('routine.deleteQuestion', { name: routine.name })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" onClick={cancel}>
              {t('habitEdit.keep')}
            </Button>
            <Button type="button" variant="destructive" aria-disabled={remove.isPending || undefined} onClick={confirm}>
              {remove.isPending ? (
                <>
                  <Spinner />
                  {t('habitEdit.deleting')}
                </>
              ) : (
                <>
                  <Trash2 aria-hidden />
                  {t('habitEdit.deleteYes')}
                </>
              )}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-[0.875rem]">{t('routine.deleteHint')}</p>
          <Button id="routine-delete-start" type="button" variant="outline" block onClick={ask}>
            <Trash2 aria-hidden />
            {t('routine.delete')}
          </Button>
        </>
      )}
      {problem && <Notice tone="notice">{problem.message}</Notice>}
    </section>
  );
}
