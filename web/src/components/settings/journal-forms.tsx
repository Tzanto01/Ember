import { Download, Trash2, Wand2 } from 'lucide-react';
import { type SubmitEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '@/components/auth/busy-button';
import { type Field, useField, type Validator, validateAll } from '@/components/auth/use-field';
import { FormField, focusFirstInvalid } from '@/components/form-field';
import { useJournal } from '@/components/journal/journal-context';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, PasswordInput } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { saveFile } from '@/lib/browser-download';
import { env } from '@/lib/env';
import { t } from '@/lib/i18n';
import { normalizeRecoveryCode } from '@/lib/journal/crypto';
import {
  checkPassphrase,
  minPassphraseLength,
  PassphraseCheckUnavailableError,
  preparePassphraseCheck,
  suggestPassphrase,
  WeakPassphraseError,
} from '@/lib/journal/passphrase';
import { JournalLockedError, WrongSecretError } from '@/lib/journal/types';
import type { Me } from '@/lib/models';
import { ApiError, problemToMessage } from '@/lib/problem';
import { useStore } from '@/lib/store';
import { ReceiveLinkPanel } from './journal-link';
import { CopyButton, GroupedCode } from './secret-codes';

const passphraseRule: Validator = (value) => {
  if (!value) return t('journalSettings.passphrase.empty');
  return Array.from(value.normalize('NFC')).length >= minPassphraseLength ? null : t('journalSettings.passphrase.short');
};
const requiredPassphrase: Validator = (value) => (value ? null : t('journalSettings.passphrase.required'));
const requiredRecovery: Validator = (value) =>
  value.trim() ? null : t('journalSettings.recovery.required');
const loginPasswordRule: Validator = (value) =>
  value ? null : t('journalSettings.loginPassword.required');
const noRule: Validator = () => null;
const deleteRule: Validator = (value) => {
  const word = value.trim().normalize('NFC');
  const expected = t('delete.word');
  if (!word) return t('settings.delete.typeDelete', { word: expected });
  return word === expected ? null : t('settings.delete.typeDeleteCaps', { word: expected });
};

/** A gentle message for a failed journal action, or null when the app already handled it. */
export function journalProblem(error: unknown): string | null {
  if (error instanceof JournalLockedError) return t('journalSettings.problem.locked');
  if (error instanceof WeakPassphraseError) return t('journalSettings.passphrase.weak');
  if (error instanceof PassphraseCheckUnavailableError) return t('journalSettings.passphrase.checkUnavailable');
  if (error instanceof ApiError) return error.handled ? null : problemToMessage(error).message;
  return t('journalSettings.problem.device');
}

function ProblemNotice({ text }: { text: string | null }) {
  return text ? (
    <Notice tone="notice">
      <p>{text}</p>
    </Notice>
  ) : null;
}

export function CheckRow({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <div className="flex min-h-[44px] items-center">
        <Checkbox
          id={id}
          checked={checked}
          aria-describedby={`${id}-hint`}
          onCheckedChange={(value) => onChange(value === true)}
        />
      </div>
      <div className="flex min-w-0 flex-col pt-[10px]">
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        <p id={`${id}-hint`} className="text-[0.875rem] text-muted-foreground">
          {hint}
        </p>
      </div>
    </div>
  );
}

export function Remember({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <CheckRow
      checked={checked}
      onChange={onChange}
      label={t('journalSettings.remember.label')}
      hint={t('journalSettings.remember.hint')}
    />
  );
}

/** The login password, for accounts that have one, with a hidden username for password managers. */
export function LoginPassword({ me, field, error }: { me: Me; field: Field; error: string | null }) {
  const { t } = useTranslation();
  if (!me.hasPassword) return null;
  return (
    <>
      <input
        className="sr-only"
        type="email"
        name="username"
        autoComplete="username"
        value={me.email ?? ''}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
      />
      <FormField
        label={t('journalSettings.loginPassword.label')}
        hint={t('journalSettings.loginPassword.hint')}
        error={error}
      >
        {(control) => (
          <PasswordInput {...control} {...field.input} autoComplete="current-password" />
        )}
      </FormField>
    </>
  );
}

type NewPassphrase = ReturnType<typeof useNewPassphrase>;

/**
 * A new passphrase typed twice, with "Suggest one" and the strength check (`strong`). The check runs on submit: the
 * estimator is a lazy chunk, and when it can't load the passphrase is refused, as it is optional.
 */
export function useNewPassphrase(email: string | null | undefined) {
  const passphrase = useField(passphraseRule);
  const confirm = useField((value) =>
    !value
      ? t('journalSettings.passphrase.againEmpty')
      : value === passphrase.value
        ? null
        : t('journalSettings.passphrase.mismatch'),
  );
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ value: string; unavailable: boolean } | null>(null);
  useEffect(() => preparePassphraseCheck(), []);

  async function suggest(): Promise<void> {
    try {
      const words = await suggestPassphrase();
      passphrase.set(words);
      confirm.set(words);
      setSuggestion(words);
      setRefused(null);
    } catch {
      setRefused({ value: passphrase.value, unavailable: true });
    }
  }

  async function strong(): Promise<boolean> {
    try {
      const result = await checkPassphrase(passphrase.value, [email ?? '']);
      if (!result.ok) setRefused({ value: passphrase.value, unavailable: false });
      return result.ok;
    } catch {
      setRefused({ value: passphrase.value, unavailable: true });
      return false;
    }
  }

  const strengthError =
    refused && refused.value === passphrase.value
      ? t(refused.unavailable ? 'journalSettings.passphrase.checkUnavailable' : 'journalSettings.passphrase.weak')
      : null;
  return { passphrase, confirm, suggestion, suggest, strong, strengthError };
}

export function NewPassphraseFields({ state, label }: { state: NewPassphrase; label?: string }) {
  const { t } = useTranslation();
  const { passphrase, confirm, suggestion, strengthError } = state;
  return (
    <>
      <FormField
        label={label ?? t('journalSettings.passphrase.label')}
        hint={t('journalSettings.passphrase.hint')}
        error={passphrase.error ?? strengthError}
      >
        {(control) => (
          <PasswordInput {...control} {...passphrase.input} autoComplete="new-password" />
        )}
      </FormField>
      <FormField label={t('journalSettings.passphrase.again')} error={confirm.error}>
        {(control) => <PasswordInput {...control} {...confirm.input} autoComplete="new-password" />}
      </FormField>
      <div className="flex flex-col items-start gap-2">
        <Button type="button" variant="secondary" onClick={() => void state.suggest()}>
          <Wand2 aria-hidden />
          {t('journalSettings.passphrase.suggest')}
        </Button>
        <div role="status" className="flex flex-col items-start gap-2">
          {suggestion && (
            <>
              <p>{t('journalSettings.passphrase.suggested')}</p>
              <code className="select-all break-words rounded-md bg-muted px-3 py-2 font-mono text-foreground">{suggestion}</code>
              <CopyButton text={suggestion}>{t('journalSettings.passphrase.copySuggestion')}</CopyButton>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Turns the private journal on. `onSubmit` resolves once the key exists and entries are encrypted. */
export function EnableForm({
  me,
  onSubmit,
  progress,
}: {
  me: Me;
  onSubmit: (passphrase: string | null, remember: boolean, password?: string) => Promise<void>;
  progress: ReactNode;
}) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const newPassphrase = useNewPassphrase(me.email);
  const { passphrase, confirm } = newPassphrase;
  const password = useField(me.hasPassword ? loginPasswordRule : noRule);
  const [withPassphrase, setWithPassphrase] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const fields = [...(withPassphrase ? [passphrase, confirm] : []), ...(me.hasPassword ? [password] : [])];
    if (busy || !validateAll(form.current, fields)) return;
    setBusy(true);
    if (withPassphrase && !(await newPassphrase.strong())) {
      setBusy(false);
      focusFirstInvalid(form.current);
      return;
    }
    setMismatch(false);
    setProblem(null);
    try {
      await onSubmit(withPassphrase ? passphrase.value : null, remember, me.hasPassword ? password.value : undefined);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && me.hasPassword && error.problem?.errors?.['password']) {
        flushSync(() => setMismatch(true));
        focusFirstInvalid(form.current);
      } else {
        setProblem(journalProblem(error));
      }
      setBusy(false);
    }
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <CheckRow
        checked={withPassphrase}
        onChange={setWithPassphrase}
        label={t('journalSettings.passphrase.optionalLabel')}
        hint={t('journalSettings.passphrase.optionalHint')}
      />
      {withPassphrase && <NewPassphraseFields state={newPassphrase} />}
      <Remember checked={remember} onChange={setRemember} />
      <LoginPassword
        me={me}
        field={password}
        error={password.error ?? (mismatch ? t('journalSettings.loginPassword.mismatch') : null)}
      />
      <ProblemNotice text={problem} />
      <div>
        <BusyButton type="submit" busy={busy} busyLabel={t('settings.turningOn')}>
          {t('journalSettings.turnOn')}
        </BusyButton>
      </div>
      {busy && progress}
    </form>
  );
}

const recoveryGroupSize = 4;

/** Two distinct group positions of a recovery code, in order. */
function pickGroups(count: number): [number, number] {
  const draw = crypto.getRandomValues(new Uint8Array(2));
  const first = draw[0]! % count;
  const second = (first + 1 + (draw[1]! % (count - 1))) % count;
  return first < second ? [first, second] : [second, first];
}

/**
 * The one-time recovery code of Private mode, with Copy and (web) Download. Finishing needs two of its groups typed
 * back, which shows the code was written down or saved, and a password manager can fill it from either.
 */
export function RecoveryStep({ code, onFinish }: { code: string; onFinish: () => void }) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const groups = normalizeRecoveryCode(code).match(new RegExp(`.{${recoveryGroupSize}}`, 'g')) ?? [];
  const [asked] = useState(() => pickGroups(groups.length));
  const groupRule = (position: number): Validator => (value) =>
    !value.trim()
      ? t('journalSettings.recoveryStep.groupRequired')
      : normalizeRecoveryCode(value) === groups[position]
        ? null
        : t('journalSettings.recoveryStep.groupWrong', { n: position + 1 });
  const first = useField(groupRule(asked[0]));
  const second = useField(groupRule(asked[1]));

  function download(): void {
    saveFile({
      blob: new Blob([`${t('journalSettings.recoveryStep.fileHeading')}\n\n${code}\n`], { type: 'text/plain' }),
      fileName: 'ember-private-mode-recovery-code.txt',
    });
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (validateAll(form.current, [first, second])) onFinish();
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <Notice tone="info" heading={t('journalSettings.recoveryStep.heading')}>
        <p>{t('journalSettings.recoveryStep.text')}</p>
      </Notice>
      <GroupedCode value={code} label={t('journalSettings.recoveryStep.code')} />
      <div className="flex flex-wrap items-start gap-3">
        <CopyButton text={code}>{t('journalSettings.recoveryStep.copy')}</CopyButton>
        {!env.native && (
          <Button type="button" variant="secondary" onClick={download}>
            <Download aria-hidden />
            {t('journalSettings.recoveryStep.download')}
          </Button>
        )}
      </div>
      <p>{t('journalSettings.recoveryStep.retype', { first: asked[0] + 1, second: asked[1] + 1 })}</p>
      {[first, second].map((field, index) => (
        <FormField key={asked[index]} label={t('journalSettings.recoveryStep.group', { n: asked[index]! + 1 })} error={field.error}>
          {(control) => (
            <Input
              {...control}
              {...field.input}
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono"
            />
          )}
        </FormField>
      ))}
      <div>
        <Button type="submit">{t('journalSettings.recoveryStep.finish')}</Button>
      </div>
    </form>
  );
}

/**
 * Unlocks this device with the passphrase or the recovery code, or (locked, not turning off) with another device by QR
 * code. `keepRemembered` asks again on an unlocked device and keeps its "remember on this device" choice.
 */
export function UnlockForm({
  onUnlocked,
  keepRemembered = false,
  submitLabel,
}: {
  onUnlocked: (needsNewPassphrase: boolean) => void;
  keepRemembered?: boolean;
  submitLabel?: string;
}) {
  const { t } = useTranslation();
  const journal = useJournal();
  const state = useStore(journal.state);
  const turningOff = useStore(journal.turningOff);
  const form = useRef<HTMLFormElement>(null);
  const linkButton = useRef<HTMLButtonElement>(null);
  const [chooseRecovery, setUseRecovery] = useState(false);
  const [hasPassphrase, setHasPassphrase] = useState<boolean | null>(null);
  const passphrase = useField(requiredPassphrase);
  const recovery = useField(requiredRecovery);
  const [remember, setRemember] = useState(false);
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const useRecovery = chooseRecovery || hasPassphrase === false;
  const field = useRecovery ? recovery : passphrase;
  const canReceive = state === 'locked' && !turningOff && !keepRemembered;

  useEffect(() => {
    let current = true;
    journal.hasPassphrase().then(
      (has) => current && setHasPassphrase(has),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [journal]);

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || !validateAll(form.current, [field])) return;
    setBusy(true);
    setWrong(false);
    setProblem(null);
    try {
      const result = await journal.unlock(
        useRecovery ? { recoveryCode: recovery.value } : { passphrase: passphrase.value },
        keepRemembered ? journal.remembered.get() : remember,
      );
      onUnlocked(result.needsNewPassphrase);
    } catch (error) {
      if (error instanceof WrongSecretError) {
        flushSync(() => setWrong(true));
        focusFirstInvalid(form.current);
      } else {
        setProblem(journalProblem(error));
      }
      setBusy(false);
    }
  }

  function toggle(): void {
    setUseRecovery(!useRecovery);
    setWrong(false);
    setProblem(null);
  }

  function closeLink(): void {
    flushSync(() => setLinking(false));
    linkButton.current?.focus();
  }

  if (linking && canReceive) {
    return <ReceiveLinkPanel remember={remember} onUnlocked={() => onUnlocked(false)} onBack={closeLink} />;
  }

  const error =
    field.error ??
    (wrong ? (useRecovery ? t('journalSettings.recovery.wrong') : t('journalSettings.passphrase.wrong')) : null);
  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      {useRecovery ? (
        <FormField
          key="recovery"
          label={t('journalSettings.recovery.label')}
          hint={t('journalSettings.recovery.hint')}
          error={error}
        >
          {(control) => (
            <Input
              {...control}
              {...recovery.input}
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono"
            />
          )}
        </FormField>
      ) : (
        <FormField key="passphrase" label={t('journalSettings.passphrase.label')} error={error}>
          {(control) => <PasswordInput {...control} {...passphrase.input} autoComplete="current-password" />}
        </FormField>
      )}
      {hasPassphrase !== false && (
        <div>
          <Button type="button" variant="link" className="px-0 text-left [overflow-wrap:anywhere]" onClick={toggle}>
            {useRecovery ? t('journalSettings.unlock.usePassphrase') : t('journalSettings.unlock.useRecovery')}
          </Button>
        </div>
      )}
      {!keepRemembered && <Remember checked={remember} onChange={setRemember} />}
      <ProblemNotice text={problem} />
      <div>
        <BusyButton type="submit" busy={busy} busyLabel={t('journalSettings.unlock.busy')}>
          {submitLabel ?? t('journalSettings.unlock.submit')}
        </BusyButton>
      </div>
      {canReceive && (
        <div>
          <Button
            ref={linkButton}
            type="button"
            variant="link"
            className="px-0 text-left [overflow-wrap:anywhere]"
            onClick={() => setLinking(true)}
          >
            {t('journalSettings.link.open')}
          </Button>
        </div>
      )}
    </form>
  );
}

/**
 * Chooses a new passphrase (`setPassphrase`). `unlockWith` says what it first asks for to open the key: the current
 * passphrase (change it) or the recovery code (add one); null follows an unlock that just happened.
 */
export function PassphraseForm({
  me,
  unlockWith,
  submitLabel,
  onDone,
  onCancel,
  onExpired,
}: {
  me: Me;
  unlockWith: 'passphrase' | 'recovery' | null;
  submitLabel: string;
  onDone: () => void;
  onCancel?: () => void;
  /** The unlock is too old to re-wrap the key. */
  onExpired?: () => void;
}) {
  const { t } = useTranslation();
  const journal = useJournal();
  const form = useRef<HTMLFormElement>(null);
  const old = useField(unlockWith === 'passphrase' ? requiredPassphrase : unlockWith === 'recovery' ? requiredRecovery : noRule);
  const newPassphrase = useNewPassphrase(me.email);
  const { passphrase, confirm } = newPassphrase;
  const password = useField(me.hasPassword ? loginPasswordRule : noRule);
  const [remember, setRemember] = useState(() => journal.remembered.get());
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<'old' | 'password' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const fields = [
      ...(unlockWith ? [old] : []),
      passphrase,
      confirm,
      ...(me.hasPassword ? [password] : []),
    ];
    if (busy || !validateAll(form.current, fields)) return;
    setBusy(true);
    if (!(await newPassphrase.strong())) {
      setBusy(false);
      focusFirstInvalid(form.current);
      return;
    }
    setWrong(null);
    setProblem(null);
    try {
      if (unlockWith) {
        await journal.unlock(unlockWith === 'passphrase' ? { passphrase: old.value } : { recoveryCode: old.value }, remember);
      }
      await journal.setPassphrase(passphrase.value, me.hasPassword ? password.value : undefined);
      onDone();
      return;
    } catch (error) {
      if (error instanceof WrongSecretError) {
        flushSync(() => setWrong('old'));
        focusFirstInvalid(form.current);
      } else if (error instanceof ApiError && error.status === 400 && me.hasPassword && error.problem?.errors?.['password']) {
        flushSync(() => setWrong('password'));
        focusFirstInvalid(form.current);
      } else if (error instanceof JournalLockedError && onExpired) {
        onExpired();
        return;
      } else {
        setProblem(journalProblem(error));
      }
    }
    setBusy(false);
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      {unlockWith === 'passphrase' && (
        <FormField
          label={t('journalSettings.passphrase.current')}
          error={old.error ?? (wrong === 'old' ? t('journalSettings.passphrase.wrong') : null)}
        >
          {(control) => <PasswordInput {...control} {...old.input} autoComplete="current-password" />}
        </FormField>
      )}
      {unlockWith === 'recovery' && (
        <FormField
          label={t('journalSettings.recovery.label')}
          hint={t('journalSettings.recovery.hint')}
          error={old.error ?? (wrong === 'old' ? t('journalSettings.recovery.wrong') : null)}
        >
          {(control) => (
            <Input {...control} {...old.input} type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono" />
          )}
        </FormField>
      )}
      <NewPassphraseFields
        state={newPassphrase}
        label={unlockWith === 'recovery' ? t('journalSettings.passphrase.label') : t('journalSettings.passphrase.new')}
      />
      {unlockWith && <Remember checked={remember} onChange={setRemember} />}
      <LoginPassword
        me={me}
        field={password}
        error={password.error ?? (wrong === 'password' ? t('journalSettings.loginPassword.mismatch') : null)}
      />
      <ProblemNotice text={problem} />
      <div className="flex flex-wrap gap-3">
        <BusyButton type="submit" busy={busy} busyLabel={t('settings.saving')}>
          {submitLabel}
        </BusyButton>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t('settings.cancel')}
          </Button>
        )}
      </div>
    </form>
  );
}

/** Drops the passphrase wrap (`removePassphrase`) after the recovery code, which stays the way in, is typed. */
export function RemovePassphraseForm({ me, onDone, onCancel }: { me: Me; onDone: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const journal = useJournal();
  const form = useRef<HTMLFormElement>(null);
  const recovery = useField(requiredRecovery);
  const password = useField(me.hasPassword ? loginPasswordRule : noRule);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<'recovery' | 'password' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy || !validateAll(form.current, me.hasPassword ? [recovery, password] : [recovery])) return;
    setBusy(true);
    setWrong(null);
    setProblem(null);
    try {
      await journal.unlock({ recoveryCode: recovery.value }, journal.remembered.get());
      await journal.removePassphrase(me.hasPassword ? password.value : undefined);
      onDone();
      return;
    } catch (error) {
      if (error instanceof WrongSecretError) {
        flushSync(() => setWrong('recovery'));
        focusFirstInvalid(form.current);
      } else if (error instanceof ApiError && error.status === 400 && me.hasPassword && error.problem?.errors?.['password']) {
        flushSync(() => setWrong('password'));
        focusFirstInvalid(form.current);
      } else {
        setProblem(journalProblem(error));
      }
    }
    setBusy(false);
  }

  return (
    <form ref={form} noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      <p>{t('journalSettings.removePassphrase.text')}</p>
      <FormField
        label={t('journalSettings.recovery.label')}
        hint={t('journalSettings.recovery.hint')}
        error={recovery.error ?? (wrong === 'recovery' ? t('journalSettings.recovery.wrong') : null)}
      >
        {(control) => (
          <Input {...control} {...recovery.input} type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono" />
        )}
      </FormField>
      <LoginPassword
        me={me}
        field={password}
        error={password.error ?? (wrong === 'password' ? t('journalSettings.loginPassword.mismatch') : null)}
      />
      <ProblemNotice text={problem} />
      <div className="flex flex-wrap gap-3">
        <BusyButton type="submit" busy={busy} busyLabel={t('settings.saving')}>
          {t('journalSettings.removePassphrase.submit')}
        </BusyButton>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('settings.cancel')}
        </Button>
      </div>
    </form>
  );
}

/** A last question before a journal-wide action: `keep` is the safe answer, first and focused; `proceed` goes on. */
export interface JournalQuestion {
  question: string;
  text: string;
  keep: string;
  proceed: string;
}

/**
 * Confirms a journal-wide action with the login password (when the account has one) and, with `typeDelete`, a
 * typed delete word. With `ask`, the submit first asks {@link JournalQuestion} in place of the buttons; its safe
 * answer (or Escape) takes the question away again without calling `onSubmit`.
 */
export function ConfirmJournalForm({
  me,
  typeDelete,
  ask,
  submitLabel,
  busyLabel,
  onSubmit,
  onCancel,
}: {
  me: Me;
  typeDelete?: boolean;
  ask?: JournalQuestion;
  submitLabel: string;
  busyLabel: string;
  onSubmit: (password?: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const password = useField(me.hasPassword ? loginPasswordRule : noRule);
  const confirm = useField(typeDelete ? deleteRule : noRule);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function keep(): void {
    if (busy) return;
    flushSync(() => setAsking(false));
    document.getElementById(`${id}-submit`)?.focus();
  }

  function submit(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (busy || !validateAll(form.current, [password, confirm])) return;
    if (!ask) {
      void run();
      return;
    }
    flushSync(() => {
      setProblem(null);
      setAsking(true);
    });
    document.getElementById(`${id}-keep`)?.focus();
  }

  function proceed(): void {
    if (busy) return;
    if (validateAll(form.current, [password, confirm])) void run();
    else setAsking(false);
  }

  async function run(): Promise<void> {
    setBusy(true);
    setMismatch(false);
    setProblem(null);
    try {
      await onSubmit(me.hasPassword ? password.value : undefined);
      return;
    } catch (error) {
      if (error instanceof ApiError && error.status === 400 && me.hasPassword && error.problem?.errors?.['password']) {
        flushSync(() => {
          setMismatch(true);
          setAsking(false);
        });
        focusFirstInvalid(form.current);
      } else {
        const wasAsking = asking;
        flushSync(() => {
          setAsking(false);
          setProblem(journalProblem(error));
        });
        if (wasAsking) document.getElementById(`${id}-submit`)?.focus();
      }
    }
    setBusy(false);
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4"
    >
      <LoginPassword
        me={me}
        field={password}
        error={password.error ?? (mismatch ? t('journalSettings.loginPassword.mismatch') : null)}
      />
      {typeDelete && (
        <FormField label={t('settings.delete.confirmLabel', { word: t('delete.word') })} error={confirm.error}>
          {(control) => (
            <Input
              {...control}
              {...confirm.input}
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
          )}
        </FormField>
      )}
      <ProblemNotice text={problem} />
      {ask && asking ? (
        <div
          role="group"
          aria-labelledby={`${id}-question`}
          aria-describedby={`${id}-text`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') keep();
          }}
          className="flex flex-col gap-3 rounded-lg border border-border p-4"
        >
          <p id={`${id}-question`} className="font-semibold">
            {ask.question}
          </p>
          <p id={`${id}-text`}>{ask.text}</p>
          <div className="flex flex-wrap gap-3">
            <Button id={`${id}-keep`} type="button" aria-disabled={busy || undefined} onClick={keep}>
              {ask.keep}
            </Button>
            <BusyButton type="button" variant="secondary" busy={busy} busyLabel={busyLabel} onClick={proceed}>
              {ask.proceed}
            </BusyButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <BusyButton
            id={`${id}-submit`}
            type="submit"
            variant={typeDelete ? 'destructive' : 'default'}
            busy={busy}
            busyLabel={busyLabel}
          >
            {typeDelete && <Trash2 aria-hidden />}
            {submitLabel}
          </BusyButton>
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel}>
              {t('settings.cancel')}
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
