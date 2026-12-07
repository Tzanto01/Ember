import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlameMark } from '@/components/flame-mark';
import { LiveRegion } from '@/components/live-region';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useFireside } from '@/hooks/use-fireside';
import { firesideApi, firesideKey, patchFireside, warmthText } from '@/lib/fireside';
import { SendSheet } from './send-sheet';

/**
 * Fireside on Today: one banner for the newest warmth received (screen 6, "Send some back" and "Okay"; "{count} more
 * waiting" and "Okay to all" when more are waiting; "Okay" shows the next). Nothing while Fireside is off or in
 * no-account mode; the "Could use some warmth today" switch lives on the Fireside page (`FiresideAskSwitch`).
 * Focus moves only after a click on "Okay" or "Okay to all": to the next banner's "Okay", else to "For today" or the
 * page heading.
 */
export function FiresideToday() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data } = useFireside();
  const [sendTo, setSendTo] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const focusAfter = useRef<{ after: 'next' | 'past'; dismissed: number } | null>(null);
  const okay = useRef<HTMLButtonElement>(null);
  const dismissals = useRef({ open: 0, reload: false });

  useLayoutEffect(() => {
    const pending = focusAfter.current;
    if (!pending || data?.warmth[0]?.id === pending.dismissed) return;
    focusAfter.current = null;
    const { after } = pending;
    const target =
      (after === 'next' && okay.current) ||
      document.getElementById('for-today-heading') ||
      document.querySelector<HTMLElement>('h1');
    target?.focus();
  });

  if (!data?.enabled) return null;
  const friend = data.friends.find((f) => f.id === sendTo) ?? null;
  const shown = data.warmth[0];
  const from = shown && data.friends.find((f) => f.id === shown.friendId);
  const more = data.warmth.length - 1;

  function okayClicked(ids: number[]): void {
    focusAfter.current = { after: ids.length < (data?.warmth.length ?? 0) ? 'next' : 'past', dismissed: ids[0] };
    dismiss(ids);
  }

  /** Hides `ids` at once; a reload under way is dropped and fetched again once every dismissal has settled. */
  function dismiss(ids: number[]): void {
    if (queryClient.isFetching({ queryKey: firesideKey }) > 0) dismissals.current.reload = true;
    void queryClient.cancelQueries({ queryKey: firesideKey });
    patchFireside(queryClient, (old) => ({
      ...old,
      warmth: old.warmth.filter((w) => !ids.includes(w.id)),
    }));
    dismissals.current.open++;
    void Promise.allSettled(ids.map((id) => firesideApi.dismiss(id))).then((results) => {
      const pending = dismissals.current;
      pending.open--;
      if (results.some((r) => r.status === 'rejected')) {
        focusAfter.current = null;
        pending.reload = true;
      }
      if (pending.open > 0 || !pending.reload) return;
      pending.reload = false;
      void queryClient.invalidateQueries({ queryKey: firesideKey });
    });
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
      <LiveRegion message={announcement} />
      <SendSheet friend={friend} onClose={() => setSendTo(null)} onSent={setAnnouncement} />
    </>
  );
}
