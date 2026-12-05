import { LifeBuoy } from 'lucide-react';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CrisisLines } from '@/components/moment/crisis-lines';
import { LeaveDraftConfirm } from '@/components/moment/leave-draft-confirm';
import { Button } from '@/components/ui/button';
import { momentCopy } from '@/lib/moment/copy';

/**
 * The moment flow's persistent header: Leave, and "Urgent help" opening the crisis lines in place. With an unsaved
 * `draft`, Leave first asks inline (`confirming`, opened and closed through `onConfirm`); Escape or "Keep writing"
 * cancels.
 */
export function MomentHeader({
  onLeave,
  open,
  onToggle,
  draft,
  confirming,
  onConfirm,
}: {
  onLeave: () => void;
  open: boolean;
  onToggle: () => void;
  draft: boolean;
  confirming: boolean;
  onConfirm: (confirming: boolean) => void;
}) {
  useTranslation();
  const panelId = useId();
  const leaveRef = useRef<HTMLButtonElement>(null);

  function leave(): void {
    if (draft) onConfirm(true);
    else onLeave();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button ref={leaveRef} type="button" variant="ghost" className="-ml-2" onClick={leave}>
          {momentCopy.leave}
        </Button>
        <Button
          type="button"
          variant="outline"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <LifeBuoy aria-hidden />
          {momentCopy.urgentHelp}
        </Button>
      </div>
      {confirming && draft && (
        <LeaveDraftConfirm opener={leaveRef} onClose={() => onConfirm(false)} onLeave={onLeave} />
      )}
      <div id={panelId} hidden={!open} className="rounded-lg border border-border p-4">
        {open && <CrisisLines />}
      </div>
    </div>
  );
}
