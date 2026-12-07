import { type KeyboardEvent, type RefObject, useEffect, useId, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { momentCopy } from '@/lib/moment/copy';

/**
 * Inline "Leave without saving this note?" group, focused when it opens and again whenever `opener`, the control that
 * opened it, is used while it is open. Escape and "Keep writing" close it (`onClose`) and return focus to `opener`;
 * "Leave" calls `onLeave`.
 */
export function LeaveDraftConfirm({
  opener,
  onClose,
  onLeave,
}: {
  opener: RefObject<HTMLElement | null>;
  onClose: () => void;
  onLeave: () => void;
}) {
  useTranslation();
  const id = useId();
  const group = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const control = opener.current;
    const refocus = () => group.current?.focus();
    refocus();
    control?.addEventListener('click', refocus);
    return () => control?.removeEventListener('click', refocus);
  }, [opener]);

  function keepWriting(): void {
    flushSync(onClose);
    opener.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') keepWriting();
  }

  return (
    <div
      ref={group}
      role="group"
      aria-labelledby={`${id}-question`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 rounded-lg border border-border p-4 focus:outline-none"
    >
      <p id={`${id}-question`}>{momentCopy.leaveDraft}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          className="[overflow-wrap:anywhere]"
          onClick={keepWriting}
        >
          {momentCopy.keepWriting}
        </Button>
        <Button type="button" variant="outline" onClick={onLeave}>
          {momentCopy.leave}
        </Button>
      </div>
    </div>
  );
}
