import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '@/components/auth/busy-button';
import { useJournal } from '@/components/journal/journal-context';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { t } from '@/lib/i18n';
import {
  LinkCodeError,
  LinkGoneError,
  LinkKeyError,
  type LinkReceiver,
  type LinkSender,
  type LinkStatus,
  LinkTakenError,
  LinkUnavailableError,
} from '@/lib/journal/types';
import { ApiError } from '@/lib/problem';
import { useStore } from '@/lib/store';
import { journalProblem, Remember, UnlockForm } from './journal-forms';
import { QrCode } from './qr-code';
import { frameReader } from './qr-frame';

const pollMs = 2000;
const scanMs = 250;

/** Calls `tick` every 2 seconds while `active`, one call at a time, and stops on unmount. */
function usePoll(active: boolean, tick: () => Promise<void>): void {
  const latest = useRef(tick);
  useEffect(() => {
    latest.current = tick;
  });
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const run = async (): Promise<void> => {
      await latest.current().catch(() => undefined);
      if (live) timer = setTimeout(() => void run(), pollMs);
    };
    timer = setTimeout(() => void run(), pollMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [active]);
}

/** The 6-digit check code as "123 456", read out digit by digit. */
function CheckCode({ code }: { code: string }) {
  const { t } = useTranslation();
  return (
    <p className="flex flex-col gap-1">
      <span className="text-[0.875rem] text-muted-foreground">{t('journalSettings.link.codeLabel')}</span>
      <span className="sr-only">{code.split('').join(' ')}</span>
      <span aria-hidden className="font-mono text-[2rem] font-semibold leading-tight tracking-widest text-foreground">
        {`${code.slice(0, 3)} ${code.slice(3)}`}
      </span>
    </p>
  );
}

type Receive =
  | { step: 'starting' }
  | { step: 'failed'; message: string }
  | { step: 'waiting' }
  | { step: 'code'; code: string }
  | { step: 'accepting'; code: string; remember: boolean }
  | { step: 'ended'; message: string };

/**
 * The locked device's side of a device link (contract "Device link v1.49"): shows the QR code, then the check code
 * once the other device scanned it. Only "Same code" accepts the key; anything else ends the link without unlocking.
 */
export function ReceiveLinkPanel({
  remember: initialRemember,
  onUnlocked,
  onBack,
}: {
  remember: boolean;
  onUnlocked: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const journal = useJournal();
  const [attempt, setAttempt] = useState(0);
  const [receiver, setReceiver] = useState<LinkReceiver | null>(null);
  const [phase, setPhase] = useState<Receive>({ step: 'starting' });
  const [remember, setRemember] = useState(initialRemember);
  const status = useRef<HTMLParagraphElement>(null);
  const taking = useRef(false);

  useEffect(() => {
    let current = true;
    journal.receiveLink().then(
      (next) => {
        if (!current) {
          void next.cancel();
          return;
        }
        setReceiver(next);
        setPhase({ step: 'waiting' });
      },
      (error: unknown) =>
        current && setPhase({ step: 'failed', message: journalProblem(error) ?? t('journalSettings.problem.device') }),
    );
    return () => {
      current = false;
    };
  }, [journal, attempt, t]);

  useEffect(() => (receiver ? () => void receiver.cancel() : undefined), [receiver]);
  useEffect(() => status.current?.focus(), [phase.step]);

  const end = (message: string) =>
    setPhase((now) => (now.step === 'ended' || now.step === 'failed' ? now : { step: 'ended', message }));

  async function check(link: LinkReceiver): Promise<void> {
    try {
      const result = await link.status();
      if (result.state === 'gone') {
        setPhase((now) => (now.step === 'waiting' || now.step === 'code' ? { step: 'ended', message: t('journalSettings.link.gone') } : now));
      } else if (result.state === 'code') {
        setPhase((now) => (now.step === 'waiting' ? { step: 'code', code: result.code } : now));
      }
    } catch (error) {
      if (error instanceof LinkCodeError) end(t('journalSettings.link.answerFailed'));
    }
  }

  async function take(link: LinkReceiver, keep: boolean): Promise<void> {
    if (taking.current) return;
    taking.current = true;
    try {
      if ((await link.accept(keep)) === 'unlocked') onUnlocked();
    } catch (error) {
      if (error instanceof LinkGoneError) end(t('journalSettings.link.gone'));
      else if (error instanceof LinkKeyError) end(t('journalSettings.link.keyFailed'));
      else if (error instanceof LinkCodeError) end(t('journalSettings.link.answerFailed'));
      else if (!(error instanceof ApiError)) end(journalProblem(error) ?? t('journalSettings.problem.device'));
    } finally {
      taking.current = false;
    }
  }

  function same(link: LinkReceiver, code: string): void {
    setPhase({ step: 'accepting', code, remember });
    void take(link, remember);
  }

  usePoll(phase.step === 'waiting' || phase.step === 'code' || phase.step === 'accepting', async () => {
    if (!receiver) return;
    if (phase.step === 'accepting') await take(receiver, phase.remember);
    else await check(receiver);
  });

  function different(): void {
    void receiver?.cancel();
    end(t('journalSettings.link.notUnlocked'));
  }

  function again(): void {
    setReceiver(null);
    setPhase({ step: 'starting' });
    setAttempt((n) => n + 1);
  }

  const message =
    phase.step === 'starting'
      ? t('journalSettings.link.starting')
      : phase.step === 'waiting'
        ? t('journalSettings.link.waiting')
        : phase.step === 'code'
          ? t('journalSettings.link.compare')
          : phase.step === 'accepting'
            ? t('journalSettings.link.receiving')
            : phase.message;

  return (
    <div className="flex flex-col gap-4">
      <p ref={status} role="status" tabIndex={-1} className="focus:outline-none">
        {message}
      </p>
      {phase.step === 'waiting' && receiver && (
        <>
          <p>{t('journalSettings.link.steps')}</p>
          <QrCode value={receiver.qrText} label={t('journalSettings.link.qrLabel')} />
        </>
      )}
      {(phase.step === 'code' || phase.step === 'accepting') && (
        <>
          <CheckCode code={phase.code} />
          {phase.step === 'code' && <Remember checked={remember} onChange={setRemember} />}
          <div className="flex flex-wrap gap-3">
            <BusyButton
              type="button"
              busy={phase.step === 'accepting'}
              busyLabel={t('journalSettings.link.receivingShort')}
              onClick={() => {
                if (phase.step === 'code' && receiver) same(receiver, phase.code);
              }}
            >
              {t('journalSettings.link.same')}
            </BusyButton>
            {phase.step === 'code' && (
              <Button type="button" variant="secondary" onClick={different}>
                {t('journalSettings.link.different')}
              </Button>
            )}
          </div>
        </>
      )}
      {(phase.step === 'ended' || phase.step === 'failed') && (
        <div>
          <Button type="button" variant="secondary" onClick={again}>
            {t('journalSettings.link.newCode')}
          </Button>
        </div>
      )}
      <div>
        <Button type="button" variant="link" className="px-0 text-left [overflow-wrap:anywhere]" onClick={onBack}>
          {t('journalSettings.link.back')}
        </Button>
      </div>
    </div>
  );
}

type Camera = 'starting' | 'on' | 'none' | 'refused' | 'failed';

const cameraDevices = () => navigator.mediaDevices as MediaDevices | undefined;

function cameraProblem(error: unknown): Camera {
  const name = error instanceof Error || error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'refused';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none';
  return 'failed';
}

/**
 * The back camera in a small framed preview, read a few times a second until `onScan` resolves false (done). A text it
 * resolves true for keeps scanning and is skipped from then on. Every camera track stops on a result and on unmount.
 */
function QrScanner({ onScan }: { onScan: (text: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const [camera, setCamera] = useState<Camera>(() => (cameraDevices()?.getUserMedia ? 'starting' : 'none'));
  const [attempt, setAttempt] = useState(0);
  const scan = useRef(onScan);
  useEffect(() => {
    scan.current = onScan;
  });

  useEffect(() => {
    const devices = cameraDevices();
    if (!devices?.getUserMedia) return;
    let live = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      live = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (video.current) video.current.srcObject = null;
    };

    void (async () => {
      try {
        stream = await devices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (error) {
        if (live) setCamera(cameraProblem(error));
        return;
      }
      if (!live) {
        stop();
        return;
      }
      if (video.current) video.current.srcObject = stream;
      setCamera('on');
      let read: Awaited<ReturnType<typeof frameReader>>;
      try {
        read = await frameReader();
      } catch {
        if (live) {
          stop();
          setCamera('failed');
        }
        return;
      }
      let skipped = '';
      const tick = async (): Promise<void> => {
        const text = video.current ? read(video.current) : null;
        if (text && text !== skipped) {
          if (!(await scan.current(text))) {
            stop();
            return;
          }
          skipped = text;
        }
        if (live) timer = setTimeout(() => void tick(), scanMs);
      };
      if (live) timer = setTimeout(() => void tick(), scanMs);
    })();
    return stop;
  }, [attempt]);

  function retry(): void {
    flushSync(() => {
      setCamera('starting');
      setAttempt((n) => n + 1);
    });
    status.current?.focus();
  }

  if (camera === 'none' || camera === 'refused' || camera === 'failed') {
    return (
      <Notice tone="notice">
        <p>
          {t(
            camera === 'none'
              ? 'journalSettings.linkSend.noCamera'
              : camera === 'refused'
                ? 'journalSettings.linkSend.refused'
                : 'journalSettings.linkSend.cameraFailed',
          )}
        </p>
        {camera !== 'none' && (
          <Button type="button" variant="secondary" onClick={retry}>
            {t('journalSettings.linkSend.tryAgain')}
          </Button>
        )}
      </Notice>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        aria-label={t('journalSettings.linkSend.cameraLabel')}
        className="aspect-square w-full max-w-[240px] rounded-md border border-border bg-muted object-cover"
      />
      <p ref={status} role="status" tabIndex={-1} className="text-[0.875rem] text-muted-foreground focus:outline-none">
        {camera === 'starting' ? t('journalSettings.linkSend.starting') : ''}
      </p>
    </div>
  );
}

type Send =
  | { step: 'scan'; hint: boolean }
  | { step: 'waiting'; sender: LinkSender }
  | { step: 'code'; sender: LinkSender; code: string }
  | { step: 'sent'; sender: LinkSender; code: string }
  | { step: 'ended'; message: string };

function sendProblem(error: unknown): string {
  if (error instanceof LinkGoneError) return t('journalSettings.linkSend.gone');
  if (error instanceof LinkTakenError) return t('journalSettings.linkSend.taken');
  if (error instanceof LinkUnavailableError) return t('journalSettings.linkSend.unavailable');
  return journalProblem(error) ?? t('journalSettings.problem.device');
}

/**
 * The unlocked device's side of a device link: asks once for the passphrase or recovery code when this device can't
 * send its key (`canLink`), scans the new device's QR code, waits for the check code (the new device reveals its key
 * first) and sends the key only after "Same code".
 */
export function SendLinkPanel({ onDone, onCancel }: { onDone: (text: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const journal = useJournal();
  const canLink = useStore(journal.canLink);
  const [phase, setPhase] = useState<Send>({ step: 'scan', hint: false });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const sender = phase.step === 'scan' || phase.step === 'ended' ? null : phase.sender;
  const sent = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!sender) return;
    sent.current = false;
    return () => {
      if (!sent.current) void sender.cancel();
    };
  }, [sender]);
  useEffect(() => status.current?.focus(), [phase.step, canLink]);

  function end(message: string): void {
    setProblem(null);
    setPhase({ step: 'ended', message });
  }

  function scanAgain(): void {
    setProblem(null);
    setPhase({ step: 'scan', hint: false });
  }

  async function scanned(text: string): Promise<boolean> {
    try {
      const next = await journal.sendLink(text);
      if (!mounted.current) {
        void next.cancel();
        return false;
      }
      setPhase({ step: 'waiting', sender: next });
      return false;
    } catch (error) {
      if (error instanceof LinkCodeError) {
        setPhase({ step: 'scan', hint: true });
        return true;
      }
      end(sendProblem(error));
      return false;
    }
  }

  async function confirm(link: LinkSender, code: string): Promise<void> {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await link.confirm();
      sent.current = true;
      setPhase({ step: 'sent', sender: link, code });
    } catch (error) {
      if (error instanceof ApiError) setProblem(journalProblem(error));
      else end(sendProblem(error));
    }
    setBusy(false);
  }

  function different(link: LinkSender): void {
    void link.cancel();
    end(t('journalSettings.linkSend.nothingSent'));
  }

  const endOpen = (message: string) => {
    if (phase.step === 'waiting' || phase.step === 'code') setProblem(null);
    setPhase((now) => (now.step === 'waiting' || now.step === 'code' ? { step: 'ended', message } : now));
  };

  usePoll(sender !== null, async () => {
    if (!sender) return;
    let result: LinkStatus;
    try {
      result = await sender.status();
    } catch (error) {
      if (error instanceof LinkCodeError) endOpen(t('journalSettings.linkSend.untrusted'));
      return;
    }
    if (result.state === 'code') {
      const { code } = result;
      setPhase((now) => (now.step === 'waiting' ? { step: 'code', sender: now.sender, code } : now));
    } else if (result.state === 'gone') {
      if (phase.step === 'sent') onDone(t('journalSettings.linkSend.done'));
      else endOpen(t('journalSettings.linkSend.gone'));
    }
  });

  const cancel = (
    <div>
      <Button type="button" variant="ghost" onClick={onCancel}>
        {phase.step === 'sent' ? t('journalSettings.linkSend.close') : t('settings.cancel')}
      </Button>
    </div>
  );

  if (!canLink) {
    return (
      <div className="flex flex-col gap-4">
        <p ref={status} tabIndex={-1} className="focus:outline-none">
          {t('journalSettings.linkSend.unlockFirst')}
        </p>
        {phase.step === 'ended' && <p role="status">{phase.message}</p>}
        <UnlockForm keepRemembered submitLabel={t('journalSettings.linkSend.continue')} onUnlocked={scanAgain} />
        {cancel}
      </div>
    );
  }

  const message =
    phase.step === 'scan'
      ? t('journalSettings.linkSend.scan')
      : phase.step === 'waiting'
        ? t('journalSettings.linkSend.waiting')
        : phase.step === 'code'
          ? t('journalSettings.linkSend.compare')
          : phase.step === 'sent'
            ? t('journalSettings.linkSend.sent')
            : phase.message;

  return (
    <div className="flex flex-col gap-4">
      <p ref={status} role="status" tabIndex={-1} className="focus:outline-none">
        {message}
      </p>
      {phase.step === 'scan' && (
        <>
          <p className="text-muted-foreground">{t('journalSettings.linkSend.steps')}</p>
          <QrScanner onScan={scanned} />
          <p role="status" className="text-[0.875rem]">
            {phase.hint ? t('journalSettings.linkSend.notLink') : ''}
          </p>
        </>
      )}
      {(phase.step === 'code' || phase.step === 'sent') && <CheckCode code={phase.code} />}
      {phase.step === 'code' && (
        <div className="flex flex-wrap gap-3">
          <BusyButton
            type="button"
            busy={busy}
            busyLabel={t('journalSettings.linkSend.sending')}
            onClick={() => void confirm(phase.sender, phase.code)}
          >
            {t('journalSettings.link.same')}
          </BusyButton>
          <Button
            type="button"
            variant="secondary"
            aria-disabled={busy || undefined}
            onClick={() => !busy && different(phase.sender)}
          >
            {t('journalSettings.link.different')}
          </Button>
        </div>
      )}
      {problem && (
        <Notice tone="notice">
          <p>{problem}</p>
        </Notice>
      )}
      {phase.step === 'ended' && (
        <div>
          <Button type="button" variant="secondary" onClick={scanAgain}>
            {t('journalSettings.linkSend.scanAgain')}
          </Button>
        </div>
      )}
      {cancel}
    </div>
  );
}
