import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlameMark } from '@/components/flame-mark';
import { LiveRegion } from '@/components/live-region';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Switch } from '@/components/ui/switch';
import { useFireside } from '@/hooks/use-fireside';
import { firesideApi, firesideKey, isAsking, patchFireside, warmthText } from '@/lib/fireside';
import { asApiError, problemToMessage } from '@/lib/problem';
import { SendSheet } from './send-sheet';

/**
 * Fireside on Today: one banner for the newest warmth received (screen 6, "Send some back" and "Okay"; "{count} more
 * waiting" and "Okay to all" when more are waiting; "Okay" shows the next) and the "Could use some
 * warmth today" switch (screen 7) once there is a friend. Nothing while Fireside is off or in no-account mode.
 * Focus moves only after a click on "Okay" or "Okay to all": to the next banner's "Okay", else to "For today" or the
 * page heading.
 */
export function FiresideToday() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data } = useFireside();
  const [sendTo, setSendTo] = useState<number | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusAfter = useRef<'next' | 'past' | null>(null);
  const okay = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const after = focusAfter.current;
    if (!after) return;
    focusAfter.current = null;
    const target =
      (after === 'next' && okay.current) ||
      document.getElementById('for-today-heading') ||
      document.querySelector<HTMLElement>('h1');
    target?.focus();
  });

  if (!data?.enabled) return null;
  const asking = isAsking(data);
  const friend = data.friends.find((f) => f.id === sendTo) ?? null;
  const shown = data.warmth[0];
  const from = shown && data.friends.find((f) => f.id === shown.friendId);
  const more = data.warmth.length - 1;

  function okayClicked(ids: number[]): void {
    focusAfter.current = ids.length < (data?.warmth.length ?? 0) ? 'next' : 'past';
    dismiss(ids);
  }

  function dismiss(ids: number[]): void {
    patchFireside(queryClient, (old) => ({ ...old, warmth: old.warmth.filter((w) => !ids.includes(w.id)) }));
    for (const id of ids) firesideApi.dismiss(id).catch(() => queryClient.invalidateQueries({ queryKey: firesideKey }));
  }

  async function changeAsk(on: boolean): Promise<void> {
    if (askBusy) return;
    setAskBusy(true);
    setProblem(null);
    try {
      if (on) {
        const { askingUntil } = await firesideApi.ask();
        patchFireside(queryClient, (old) => ({ ...old, askingUntil }));
      } else {
        await firesideApi.stopAsking();
        patchFireside(queryClient, (old) => ({ ...old, askingUntil: null }));
      }
    } catch (error) {
      const apiError = asApiError(error);
      if (!apiError.handled) setProblem(problemToMessage(apiError).message);
    } finally {
      setAskBusy(false);
    }
  }

  return (
    <>
      {shown && (
        <Card
          key={shown.id}
          data-testid="fireside-warmth"
          className="grid grid-cols-[18px_minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 md:py-4"
        >
          <FlameMark className="mt-[1px] size-[18px]" />
          <div className="min-w-0">
            <h2 className="text-[0.875rem] leading-[1.2] [overflow-wrap:anywhere]">
              {t('fireside.warmth.from', { name: shown.name })}
            </h2>
            <p id={`warmth-message-${shown.id}`} className="font-display text-[1.125rem] leading-[1.3]">
              {warmthText(shown.message)}
            </p>
          </div>
          <Button
            ref={okay}
            variant="ghost"
            size="icon"
            className="-me-2 -mt-1"
            aria-label={t('fireside.warmth.okayName', { name: shown.name })}
            aria-describedby={`warmth-message-${shown.id}`}
            onClick={() => okayClicked([shown.id])}
          >
            <X aria-hidden />
          </Button>
          {from?.canSendWarmth && (
            <div className="col-start-2 col-end-4 flex">
              <Button variant="secondary" onClick={() => setSendTo(from.id)}>
                {t('fireside.warmth.sendBack')}
              </Button>
            </div>
          )}
          <p className="col-start-2 col-end-4 text-[0.875rem] text-muted-foreground [overflow-wrap:anywhere]">
            {t('fireside.warmth.quiet', { name: shown.name })}
          </p>
          {more > 0 && (
            <div className="col-start-2 col-end-4 flex flex-wrap items-center justify-between gap-x-2">
              <p className="text-[0.875rem] text-muted-foreground">{t('fireside.warmth.more', { count: more })}</p>
              <Button
                variant="ghost"
                className="-me-2"
                onClick={() => okayClicked(data.warmth.map((w) => w.id))}
              >
                {t('fireside.warmth.okayAll')}
              </Button>
            </div>
          )}
        </Card>
      )}
      {data.friends.length > 0 && (
        <Card data-testid="fireside-ask-today" className="gap-2">
          <div className="flex min-h-[44px] items-center justify-between gap-4">
            <Label htmlFor="fireside-asking" className="min-w-0 font-normal">
              {t('fireside.asking')}
            </Label>
            <Switch
              id="fireside-asking"
              aria-describedby="fireside-asking-hint"
              checked={asking}
              aria-disabled={askBusy || undefined}
              onCheckedChange={(on) => void changeAsk(on)}
            />
          </div>
          <p id="fireside-asking-hint" className="text-[0.875rem] text-muted-foreground">
            {t('fireside.ask.todayHint')}
          </p>
          {problem && (
            <Notice tone="notice">
              <p>{problem}</p>
            </Notice>
          )}
        </Card>
      )}
      <LiveRegion message={announcement} />
      <SendSheet friend={friend} onClose={() => setSendTo(null)} onSent={setAnnouncement} />
    </>
  );
}
