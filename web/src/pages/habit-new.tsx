import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Feather, Plus } from 'lucide-react';
import { type SubmitEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Trans, useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router';
import { focusFirstInvalid } from '@/components/form-field';
import {
  cadenceText,
  emptyHabitForm,
  habitDaysError,
  HabitFields,
  habitFormValue,
  habitNameError,
  habitPatch,
  habitTimerError,
  type HabitFormState,
  setsReminderTimes,
} from '@/components/habits/habit-fields';
import { PictureOffer, useOfferedPicture } from '@/components/habit-visuals/form/picture-offer';
import {
  habitGoalError,
  habitPictureError,
  habitPillSlotsError,
  useUnits,
} from '@/components/habit-visuals/form/picture-form';
import {
  allowDeviceReminders,
  canAskDevice,
  DeviceRemindersOff,
} from '@/components/habits/device-reminders';
import { ChannelChoices, phoneChoice } from '@/components/habits/habit-edit-sections';
import { HabitPreview } from '@/components/habits/habit-preview';
import { useReminderReach, useReminderSettingsHash } from '@/components/habits/reminder-reach';
import { BackLink } from '@/components/back-link';
import { PageHeader } from '@/components/page-header';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { Card, cardVariants } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { uuidv7 } from '@/lib/ids';
import { routineHabitsKey } from '@/lib/query-keys';
import { habitReturnPath, type RoutineFormReturn } from '@/lib/routine-draft';
import { Skeleton } from '@/components/ui/skeleton';
import { env } from '@/lib/env';
import { formatTime } from '@/lib/local-date';
import { limits } from '@/lib/local/limits';
import { splitTemplateName, templateDescription, templateName } from '@/lib/local/templates';
import type { HabitKind, HabitTemplate, NewHabit } from '@/lib/models';
import { isPeriodic } from '@/lib/periods';
import { asApiError, type FriendlyProblem, problemToMessage } from '@/lib/problem';
import { api, localMode } from '@/lib/services';
import { useStore } from '@/lib/store';
import { cn } from '@/lib/utils';

const nameId = 'habit-name';

/** The state that makes the routine form restore what the user had typed, with `addedHabitId` added to its habits. */
const backToRoutine = (addedHabitId?: string): RoutineFormReturn => ({
  fromHabitForm: true,
  ...(addedHabitId && { addedHabitId }),
});

/** A template's name with its leading emoji hidden from screen readers. */
function TemplateTitle({ template }: { template: HabitTemplate }) {
  const { emoji, text } = splitTemplateName(templateName(template));
  return (
    <span className="font-display text-[1.125rem]">
      {emoji && <span aria-hidden="true">{emoji} </span>}
      {text}
    </span>
  );
}

/**
 * `/habits/new`: pick a template (skipped when none load), then the habit form; "Create habit" lands on `/today`, or back on the routine
 * form it was opened from. With the most habits Ember keeps already there, it says so instead of offering either.
 */
export default function HabitNewPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const routineForm = habitReturnPath(useLocation().state);
  const root = useRef<HTMLDivElement>(null);
  const units = useUnits();
  const templates = useQuery({
    queryKey: ['habit-templates'],
    queryFn: () => api.listTemplates(),
    retry: false,
  });
  const habitCount = useQuery({
    queryKey: ['habit-count'],
    queryFn: async () => (await api.listHabits()).length,
    retry: false,
  });
  const full = (habitCount.data ?? 0) >= limits.habits;
  const [chosen, setChosen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [form, setForm] = useState(emptyHabitForm);
  const pictureOffered = useOfferedPicture(form) !== null;
  const [touched, setTouched] = useState(false);
  const [problem, setProblem] = useState<FriendlyProblem | null>(null);
  const submitting = useRef(false);
  const [habitId] = useState(uuidv7);
  const triedBodies = useRef<string[]>([]);
  const reach = useReminderReach();
  const reminderHash = useReminderSettingsHash();
  const reminders = reach !== 'local';
  const localPhone = useStore(localMode.mode) === 'local' && env.native;
  const [phoneOn, setPhoneOn] = useState(true);
  const [createdOff, setCreatedOff] = useState(false);
  const offRef = useRef<HTMLDivElement>(null);
  const silent = localPhone && !phoneOn;

  const create = useMutation({
    mutationFn: async ({
      body,
      ask,
      sent,
    }: {
      body: NewHabit;
      ask: boolean;
      sent: HabitFormState;
    }) => {
      const allowed = ask ? await allowDeviceReminders() : true;
      const json = JSON.stringify(body);
      const resent = triedBodies.current.some((tried) => tried !== json);
      triedBodies.current.push(json);
      const stored = await api.createHabit({ ...body, id: habitId });
      const patch = resent ? habitPatch(stored, sent, units) : {};
      if (Object.keys(patch).length) await api.updateHabit(habitId, patch);
      return allowed;
    },
    onSuccess: (allowed) => {
      if (routineForm) queryClient.removeQueries({ queryKey: routineHabitsKey });
      if (allowed) {
        void navigate(routineForm ?? '/today', {
          ...(routineForm && { replace: true, state: backToRoutine(habitId) }),
        });
        return;
      }
      flushSync(() => setCreatedOff(true));
      offRef.current?.focus();
    },
    onError: (error) => {
      submitting.current = false;
      const apiError = asApiError(error);
      if (!apiError.handled) setProblem(problemToMessage(apiError));
    },
  });

  const hasTemplates = (templates.data?.length ?? 0) > 0;
  const showForm = chosen || templates.isError || templates.data?.length === 0;

  function startForm(template: HabitTemplate | null, kind: HabitKind = 'build'): void {
    flushSync(() => {
      setForm(
        template
          ? {
              ...emptyHabitForm,
              name: templateName(template),
              frequency: template.frequency,
              weeklyTarget: template.weeklyTarget ?? 3,
              reminderTimes: [template.suggestedReminderTime],
            }
          : { ...emptyHabitForm, kind },
      );
      setTouched(false);
      setPicked(template ? templateName(template) : null);
      setPhoneOn(true);
      setProblem(null);
      setChosen(true);
    });
    document.getElementById(nameId)?.focus();
  }

  function backToSuggestions(): void {
    flushSync(() => {
      setProblem(null);
      setChosen(false);
    });
    root.current?.querySelector<HTMLElement>('h1')?.focus();
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (submitting.current) return;
    flushSync(() => setTouched(true));
    if (
      habitNameError(form.name) ||
      habitDaysError(form) ||
      habitTimerError(form) ||
      habitGoalError(form, units) ||
      habitPictureError(form, units) ||
      habitPillSlotsError(form)
    ) {
      focusFirstInvalid(root.current);
      return;
    }
    const value = habitFormValue(form, units);
    const body: NewHabit = { name: value.name, frequency: value.frequency };
    if (form.kind === 'letGo') body.kind = 'letGo';
    if (value.days !== null) body.days = value.days;
    if (!isPeriodic(value.frequency)) body.timesPerDay = value.timesPerDay;
    if (value.periodWeeks !== null && value.periodWeeks > 1) body.periodWeeks = value.periodWeeks;
    if (value.timerMinutes !== null) body.timerMinutes = value.timerMinutes;
    if (value.picture !== null) body.picture = value.picture;
    if (value.portionAmount !== null) {
      body.portionAmount = value.portionAmount;
      body.portionUnit = value.portionUnit;
    }
    const times = reminders && !silent ? value.reminderTimes : [];
    if (value.pillSlots)
      body.pillSlots = times.length
        ? value.pillSlots
        : value.pillSlots.map((slot) => ({ ...slot, time: null }));
    if (form.pictureOfferAnswered) body.pictureOfferAnswered = true;
    if (value.offerNote === false) body.offerNote = false;
    if (value.weeklyTarget !== null) body.weeklyTarget = value.weeklyTarget;
    if (value.startDate !== null) body.startDate = value.startDate;
    if (reminders && localPhone) body.reminderChannels = phoneOn ? ['mobile'] : [];
    if (times.length || value.pillSlots) body.reminderTimes = times;
    if (times.length && value.reminderDay !== null) body.reminderDay = value.reminderDay;
    submitting.current = true;
    setProblem(null);
    create.mutate({
      body,
      ask: setsReminderTimes(body) && canAskDevice(),
      sent: times.length
        ? form
        : {
            ...form,
            reminderTimes: [],
            pillSlots: form.pillSlots.map((slot) => ({ ...slot, time: null })),
          },
    });
  }

  const preview = habitFormValue(form);
  const lede = full
    ? t('habitNew.full', { max: limits.habits })
    : showForm
      ? picked
        ? t('habitNew.basedOn', { name: picked })
        : t('habitNew.keepSmall')
      : t('habitNew.pick');

  return (
    <div ref={root} className="flex flex-col gap-6 2xl:mx-auto 2xl:w-full 2xl:max-w-[56rem]">
      {routineForm ? (
        <BackLink
          to={routineForm}
          replace
          state={backToRoutine()}
          label={t('habitNew.routineLabel')}
          name={t('habitNew.backToRoutine')}
        />
      ) : (
        <BackLink to="/today" label={t('title.today')} name={t('habitEdit.backToToday')} />
      )}
      <PageHeader title={t('habitNew.title')} lede={lede} />

      {full && (
        <Button block asChild className="max-w-[36rem]">
          {routineForm ? (
            <Link to={routineForm} replace state={backToRoutine()}>
              {t('habitNew.backToRoutine')}
            </Link>
          ) : (
            <Link to="/today">{t('habitNew.goToday')}</Link>
          )}
        </Button>
      )}

      {!full && !showForm && !templates.data && (
        <div className="grid gap-3 md:grid-cols-2">
          <p role="status" className="sr-only">
            {t('habitNew.loading')}
          </p>
          {[1, 2, 3, 4].map((n) => (
            <Skeleton key={n} className="h-[7rem] rounded-xl" />
          ))}
        </div>
      )}

      {!full && !showForm && templates.data && (
        <>
          <Button type="button" variant="secondary" block onClick={() => startForm(null)}>
            <Plus aria-hidden />
            {t('habitNew.scratch')}
          </Button>
          <Button type="button" variant="secondary" block onClick={() => startForm(null, 'letGo')}>
            <Feather aria-hidden />
            {t('letgo.kind.letGo')}
          </Button>
          <ul className="grid gap-3 md:grid-cols-2">
            {templates.data.map((template) => (
              <li key={template.key} className="flex">
                <button
                  type="button"
                  onClick={() => startForm(template)}
                  className={cn(
                    cardVariants(),
                    'w-full cursor-pointer gap-1 text-left transition-colors duration-[var(--ember-dur-fast)] ease-ember hover:border-ring focus-visible:border-ring',
                  )}
                >
                  <TemplateTitle template={template} />
                  <span className="text-muted-foreground">{templateDescription(template)}</span>
                  <span className="text-[0.875rem] text-muted-foreground">
                    {reminders
                      ? t('habitNew.cadenceReminder', {
                          cadence: cadenceText(template.frequency, template.weeklyTarget),
                          time: formatTime(template.suggestedReminderTime),
                        })
                      : cadenceText(template.frequency, template.weeklyTarget)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {createdOff && (
        <Card ref={offRef} tabIndex={-1} className="w-full max-w-[36rem] focus:outline-none">
          <p className="font-semibold">{t('habitNew.ready')}</p>
          <DeviceRemindersOff />
          <Button block asChild>
            {routineForm ? (
              <Link to={routineForm} replace state={backToRoutine(habitId)}>
                {t('habitNew.backToRoutine')}
              </Link>
            ) : (
              <Link to="/today">{t('habitNew.goToday')}</Link>
            )}
          </Button>
        </Card>
      )}

      {!full && showForm && !createdOff && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,36rem)_18rem] lg:items-start">
          <Card className="w-full max-w-[36rem]">
            <form noValidate onSubmit={submit} className="flex flex-col gap-6">
              <HabitFields
                value={form}
                onChange={setForm}
                touched={touched}
                onTouched={() => setTouched(true)}
                errors={problem?.fields ?? {}}
                nameId={nameId}
                startBottleGoal
                afterName={
                  <PictureOffer value={form} onChange={setForm} units={units} nameId={nameId} />
                }
                pictureOffered={pictureOffered}
                showReminder={reminders}
                silent={silent}
                unreachable={reach === 'none'}
                reminderNote={
                  reach === 'none' && (
                    <Trans
                      t={t}
                      i18nKey="habitNew.reachNote"
                      components={{
                        anchor: <Link to={{ pathname: '/settings', hash: reminderHash }} />,
                      }}
                    />
                  )
                }
              />
              {localPhone && (
                <div className="-mt-3 flex flex-col gap-2">
                  <p className="font-medium">{t('habitNew.howReminds')}</p>
                  <ChannelChoices
                    options={phoneChoice}
                    current={phoneOn ? ['mobile'] : []}
                    idPrefix="new-channel"
                    onToggle={(_, checked) => setPhoneOn(checked)}
                  />
                </div>
              )}
              {problem && <Notice tone="notice">{problem.message}</Notice>}
              <div className="flex flex-col gap-3">
                <Button type="submit" block aria-disabled={create.isPending || undefined}>
                  {create.isPending ? (
                    <>
                      <Spinner />
                      {t('habitNew.creating')}
                    </>
                  ) : (
                    t('habitNew.create')
                  )}
                </Button>
                {hasTemplates && (
                  <Button type="button" variant="ghost" block onClick={backToSuggestions}>
                    {t('habitNew.back')}
                  </Button>
                )}
                <Button variant="ghost" block asChild>
                  <Link
                    to={routineForm ?? '/today'}
                    replace={!!routineForm}
                    state={routineForm && backToRoutine()}
                  >
                    {t('habitNew.cancel')}
                  </Link>
                </Button>
              </div>
            </form>
          </Card>
          <HabitPreview
            className="hidden lg:flex"
            name={form.name}
            cadence={
              form.kind === 'letGo'
                ? t('letgo.kind.letGo')
                : cadenceText(
                    preview.frequency,
                    preview.weeklyTarget,
                    preview.days,
                    preview.timesPerDay,
                    preview.periodWeeks,
                  )
            }
          />
        </div>
      )}
    </div>
  );
}
