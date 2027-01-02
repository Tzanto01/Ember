import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Switch } from '@/components/ui/switch';
import { askEnd, type Fireside, firesideApi, isAsking, patchFireside } from '@/lib/fireside';
import { asApiError, problemToMessage } from '@/lib/problem';
import { auth } from '@/lib/services';
import { useStore } from '@/lib/store';

/** The "Could use some warmth today" switch (screen 7): asks with `PUT /api/fireside/ask`, stops with `DELETE`. */
export function FiresideAskSwitch({ fireside }: { fireside: Fireside }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [askBusy, setAskBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const asking = isAsking(fireside);
  const until = askEnd(useStore(auth.me), asking ? fireside.askingUntil : null);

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
    <Card data-testid="fireside-ask-switch" className="gap-2">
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
        {t('fireside.ask.hint', { until })}
      </p>
      {problem && (
        <Notice tone="notice">
          <p>{problem}</p>
        </Notice>
      )}
    </Card>
  );
}
