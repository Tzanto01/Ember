import { X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import type { ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The dimmer behind a modal sheet, in the app's `--scrim` colour. */
export function SheetOverlay() {
  return <Dialog.Overlay data-testid="sheet-scrim" className="fixed inset-0 z-40 bg-scrim" />;
}

/**
 * A modal sheet's portal, dimmer and panel: a bottom sheet on phones, a centred 28rem card from `sm`.
 * `className` is merged onto the panel and every other prop goes to Radix's `Dialog.Content`.
 */
export function SheetContent({ className, ...props }: ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Portal>
      <SheetOverlay />
      <Dialog.Content
        className={cn(
          'fixed z-40 flex flex-col gap-4 overflow-y-auto border-border bg-card text-card-foreground shadow-card focus:outline-none',
          'motion-safe:animate-[ember-arrive_var(--ember-dur)_var(--ember-ease)_both]',
          'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-2xl border-t p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]',
          'sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-[28rem] sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:border sm:p-6',
          className,
        )}
        {...props}
      />
    </Dialog.Portal>
  );
}

/** A sheet's round X button; `label` is its accessible name and the other props go to the button. */
export function SheetClose({
  label,
  ...props
}: Omit<ComponentProps<'button'>, 'children' | 'className'> & { label: string }) {
  return (
    <Dialog.Close asChild>
      <Button
        variant="ghost"
        size="icon"
        className="-mr-2 shrink-0 rounded-full"
        aria-label={label}
        {...props}
      >
        <X aria-hidden />
      </Button>
    </Dialog.Close>
  );
}
