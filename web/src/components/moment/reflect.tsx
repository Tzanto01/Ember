import { type MouseEvent, type SubmitEvent, useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { BusyButton, TapLink } from '@/components/auth/busy-button';
import { FiresideAsk } from '@/components/fireside/fireside-ask';
import { FormField } from '@/components/form-field';
import { useJournal } from '@/components/journal/journal-context';
import { UnlockForm } from '@/components/settings/journal-forms';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { controlClass } from '@/components/ui/input';
import { Notice } from '@/components/ui/notice';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { momentCopy } from '@/lib/moment/copy';
import { reflectQuestions } from '@/lib/moment/questions';
import { momentTime, reflectionBlock } from '@/lib/moment/reflection';
import type { Intensity, Practice } from '@/lib/moment/types';
import { deviceToday } from '@/lib/guards';
import { dayClock } from '@/lib/local-date';
import { auth, deviceSync, localMode, offlineQueue } from '@/lib/services';
import { useStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { CharactersLeft, maxReflectText } from './characters-left';
import { IntensityScale } from './intensity-scale';
import { LeaveDraftConfirm } from './leave-draft-confirm';
import { ReflectQuestions } from './reflect-questions';

const nothing = 'nothing';

const linkTargets = { journal: '/settings/journal', consent: '/consent?returnUrl=/today' } as const;

/** A way out of the reflection that asks first while there is unsaved text: "Done for now" or a notice link. */
export type ReflectExit = 'done' | keyof typeof linkTargets;

const plainPrimaryClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

type SaveCase = 'checking' | 'unlocked' | 'locked' | 'plain' | 'turningOff' | 'consent' | 'none';

function useSaveCase(): SaveCase {
  const me = useStore(auth.me);
  const mode = useStore(localMode.mode);
  const journal = useJournal();
  const state = useStore(journal.state);
  const turningOff = useStore(journal.turningOff);
  const [checking, setChecking] = useState(
    () => !auth.me.get() && localMode.mode.get() === 'account',
  );

  useEffect(() => {
    if (!checking) return;
    let live = true;
    void auth
      .loadMe()
      .catch(() => null)
      .then((loaded) => (loaded ? journal.restore().catch(() => undefined) : undefined))
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [checking, journal]);

  if (checking && mode === 'account') return 'checking';
  if (!me || mode !== 'account') return 'none';
  if (!me.consent.given || me.consent.policyVersion !== me.consent.currentPolicyVersion)
    return 'consent';
  if (turningOff) return 'turningOff';
  if (state === 'off') return 'plain';
  return state;
}

/** The cases that save: the day note in the private journal, or the plain one while Private mode is off. */
const saves = (saveCase: SaveCase): saveCase is 'unlocked' | 'plain' =>
  saveCase === 'unlocked' || saveCase === 'plain';

function problemText(error: unknown): string {
  if ((error instanceof Error && error.message === 'Offline.') || !navigator.onLine)
    return momentCopy.offline;
  if (error instanceof RangeError) return momentCopy.full;
  return momentCopy.saveFailed;
}

/**
 * Optional reflection at the end of a moment. Whether it can be saved is decided before any field shows: from memory,
 * or on a cold start with `me` not loaded yet by loading it once (which restores a remembered journal key). It saves to
 * the day note through `appendReflection`: encrypted with the private journal unlocked, plaintext with Private mode off
 * (saying so first); locked it offers the unlock, turning off it doesn't save. The draft survives every error; `onDraft`
 * reports whether there is unsaved text. While there is, "Done for now" and the notice links first ask inline below the control used
 * (`asking`, opened and closed through `onAsk`).
 */
export function Reflect({
  heading,
  startedAt,
  tile,
  before,
  after,
  tried,
  used,
  onLeave,
  onDraft,
  asking,
  onAsk,
}: {
  heading: string;
  startedAt: Date;
  tile?: string;
  before?: Intensity;
  after?: Intensity;
  tried: Practice[];
  used?: Practice;
  onLeave: () => void;
  onDraft?: (draft: boolean) => void;
  asking: ReflectExit | null;
  onAsk: (exit: ReflectExit | null) => void;
}) {
  useTranslation();
  const navigate = useNavigate();
  const id = useId();
  const saveCase = useSaveCase();
  const journal = useJournal();
  const [trigger, setTrigger] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [helped, setHelped] = useState(used?.id ?? nothing);
  const [now, setNow] = useState(after);
  const [newPassphrase, setNewPassphrase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [savedIn, setSavedIn] = useState<'unlocked' | 'plain' | null>(null);
  const saved = savedIn !== null;
  const [unlocked, setUnlocked] = useState(false);
  const savedRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (saved) savedRef.current?.focus();
  }, [saved]);

  const draft = !saved && [trigger, ...Object.values(answers)].some((text) => text.trim() !== '');
  useEffect(() => {
    onDraft?.(draft);
  }, [draft, onDraft]);

  useEffect(() => {
    if (!unlocked || saveCase !== 'unlocked') return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- returns focus after the unlock settles
    setUnlocked(false);
    triggerRef.current?.focus();
  }, [unlocked, saveCase]);

  async function save(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const me = auth.me.get();
    if (busy || !saves(saveCase) || !me) return;
    const savingIn = saveCase;
    setBusy(true);
    setProblem(null);
    try {
      if (offlineQueue.pending.get() > 0) await deviceSync.sync();
      if (offlineQueue.pending.get() > 0) throw new Error('Offline.');
      await journal.appendReflection(
        deviceToday(dayClock(me)) ?? me.localToday,
        reflectionBlock({
          time: momentTime(startedAt, me.timezone),
          tile,
          before: before && momentCopy.intensity[before],
          after: now && momentCopy.intensity[now],
          trigger,
          helped: tried.find((practice) => practice.id === helped)?.title,
          answers: reflectQuestions().map((question) => ({
            question: question.text,
            text: answers[question.id] ?? '',
          })),
        }),
      );
      setSavedIn(savingIn);
    } catch (error) {
      setProblem(problemText(error));
    } finally {
      setBusy(false);
    }
  }

  function confirmFor(exit: ReflectExit) {
    if (!draft || asking !== exit) return null;
    return (
      <LeaveDraftConfirm
        opener={exit === 'done' ? doneRef : linkRef}
        onClose={() => onAsk(null)}
        onLeave={() => (exit === 'done' ? onLeave() : void navigate(linkTargets[exit]))}
      />
    );
  }

  function exitLink(exit: keyof typeof linkTargets, label: string) {
    return (
      <TapLink
        ref={linkRef}
        to={linkTargets[exit]}
        onClick={(event) => {
          if (!draft || !plainPrimaryClick(event)) return;
          event.preventDefault();
          onAsk(exit);
        }}
      >
        {label}
      </TapLink>
    );
  }

  const done = (
    <>
      <div>
        <Button
          ref={doneRef}
          type="button"
          variant={saves(saveCase) && !saved ? 'ghost' : 'default'}
          onClick={() => (draft ? onAsk('done') : onLeave())}
        >
          {momentCopy.done}
        </Button>
      </div>
      {confirmFor('done')}
    </>
  );

  return (
    <div className="flex flex-col gap-6">
      <h1 tabIndex={-1} className="text-[1.75rem] focus:outline-none md:text-[2.25rem]">
        {heading}
      </h1>
      <FiresideAsk />
      {saved ? (
        <>
          <div
            ref={savedRef}
            tabIndex={-1}
            className="flex items-start gap-3 rounded-md border border-transparent bg-success px-4 py-3 text-success-foreground focus:outline-none"
          >
            <Check aria-hidden className="mt-[3px] size-[18px] shrink-0" />
            <p>{savedIn === 'plain' ? momentCopy.savedPlain : momentCopy.saved}</p>
          </div>
          <div>
            <TapLink to="/moments">{momentCopy.yourMoments}</TapLink>
          </div>
          {done}
        </>
      ) : saveCase === 'checking' ? (
        <>
          <p role="status" className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            {momentCopy.checking}
          </p>
          {done}
        </>
      ) : (
        <>
          {saveCase === 'unlocked' && (
            <Notice>
              <p>{momentCopy.savesPrivate}</p>
              {newPassphrase && (
                <p>
                  {momentCopy.newPassphraseLater} {exitLink('journal', momentCopy.openPrivacy)}
                </p>
              )}
            </Notice>
          )}
          {saveCase === 'locked' && (
            <section aria-labelledby={`${id}-unlock`} className="flex flex-col gap-4">
              <p id={`${id}-unlock`}>{momentCopy.savesAfterUnlock}</p>
              <UnlockForm
                onUnlocked={(needsNewPassphrase) => {
                  setNewPassphrase(needsNewPassphrase);
                  setUnlocked(true);
                }}
              />
            </section>
          )}
          {saveCase === 'plain' && (
            <Notice>
              <p>{momentCopy.savesPlain}</p>
              {exitLink('journal', momentCopy.openPrivacy)}
            </Notice>
          )}
          {saveCase === 'turningOff' && (
            <Notice>
              <p>{momentCopy.turningOff}</p>
              {exitLink('journal', momentCopy.openPrivacy)}
            </Notice>
          )}
          {saveCase === 'consent' && (
            <Notice>
              <p>{momentCopy.needsConsent}</p>
              {exitLink('consent', momentCopy.openConsent)}
            </Notice>
          )}
          {confirmFor('journal')}
          {confirmFor('consent')}
          {saveCase === 'none' && (
            <Notice>
              <p>{momentCopy.notSaved}</p>
            </Notice>
          )}
          <ReflectQuestions
            answers={answers}
            onAnswer={(questionId, text) =>
              setAnswers((current) => ({ ...current, [questionId]: text }))
            }
            onSkip={() => setAnswers({})}
          />
          <form noValidate onSubmit={(event) => void save(event)} className="flex flex-col gap-6">
            <FormField label={momentCopy.setItOff} hint={momentCopy.setItOffHint} optional>
              {(field) => (
                <>
                  <textarea
                    {...field}
                    ref={triggerRef}
                    aria-describedby={cn(field['aria-describedby'], `${field.id}-count`)}
                    value={trigger}
                    rows={3}
                    maxLength={maxReflectText}
                    onChange={(event) => setTrigger(event.target.value)}
                    className={cn(controlClass, 'min-h-[6rem] resize-y leading-relaxed')}
                  />
                  <CharactersLeft id={`${field.id}-count`} text={trigger} />
                </>
              )}
            </FormField>
            <div className="flex flex-col gap-2">
              <p id={`${id}-helped`} className="font-medium">
                {momentCopy.helped}
              </p>
              <RadioGroup
                aria-labelledby={`${id}-helped`}
                value={helped}
                onValueChange={setHelped}
                className="flex flex-col gap-2"
              >
                {[
                  ...tried.map((practice) => ({ value: practice.id, label: practice.title })),
                  { value: nothing, label: momentCopy.nothingHelped },
                ].map((option) => (
                  <label
                    key={option.value}
                    htmlFor={`${id}-helped-${option.value}`}
                    className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-lg border-[length:max(1px,var(--border-width))] border-border px-4 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent has-[[data-state=checked]]:text-accent-foreground"
                  >
                    <RadioGroupItem
                      id={`${id}-helped-${option.value}`}
                      value={option.value}
                      aria-labelledby={`${id}-helped-${option.value}-name`}
                    />
                    <span id={`${id}-helped-${option.value}-name`}>{option.label}</span>
                  </label>
                ))}
              </RadioGroup>
            </div>
            <div className="flex flex-col gap-2">
              <p id={`${id}-now`} className="font-medium">
                {momentCopy.howNow}
              </p>
              <IntensityScale
                name={`${id}-now`}
                labelledBy={`${id}-now`}
                value={now}
                onChange={setNow}
              />
            </div>
            {problem && (
              <Notice tone="notice">
                <p>{problem}</p>
              </Notice>
            )}
            {saves(saveCase) && (
              <div>
                <BusyButton type="submit" busy={busy} busyLabel={momentCopy.saving}>
                  {momentCopy.save}
                </BusyButton>
              </div>
            )}
          </form>
          {done}
        </>
      )}
    </div>
  );
}
