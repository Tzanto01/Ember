import { Dialog } from 'radix-ui';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { SheetContent } from '@/components/ui/sheet';
import type { TimerView } from '@/lib/timer/habit-timer';

export interface TimerSwitchProps {
  /** The timer that would make room. */
  current: TimerView;
  /** The habit whose timer was tapped. */
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSwitch: () => void;
  /** Takes the focus back once the dialog closed. */
  onClosed: () => void;
}

/** The soft question before another habit's timer replaces the current one: switch, or keep it. */
export function TimerSwitch({ current, name, open, onOpenChange, onSwitch, onClosed }: TimerSwitchProps) {
  const { t } = useTranslation();
  const values = { current: current.record.name, name };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <SheetContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        className="[overflow-wrap:anywhere]"
      >
        <Dialog.Title className="text-[1.375rem]">{t('timer.switch.title')}</Dialog.Title>
        <Dialog.Description className="text-muted-foreground">
          {t(current.phase === 'paused' ? 'timer.switch.bodyPaused' : 'timer.switch.body', values)}
        </Dialog.Description>
        <div className="flex flex-col gap-3">
          <Button
            type="button"
            block
            onClick={() => {
              onSwitch();
              onOpenChange(false);
            }}
          >
            {t('timer.switch.yes', values)}
          </Button>
          <Dialog.Close asChild>
            <Button type="button" variant="ghost" block>
              {t('timer.switch.keep', values)}
            </Button>
          </Dialog.Close>
        </div>
      </SheetContent>
    </Dialog.Root>
  );
}
