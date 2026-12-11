import { Store } from './store';

/** A short confirmation in the app-wide toast stack; `id` tells two toasts with the same text apart. */
export interface Toast {
  id: number;
  text: string;
  /** A button that takes the change back (or repeats it); the toast hides after it runs. */
  action?: { label: string; run: () => void };
}

/** How long a confirmation stays, in milliseconds. */
export const toastMs = 4000;

/** How long a confirmation with an action stays, so it can be reached; hovering or focusing it holds it open. */
export const toastActionMs = 12000;

/** The confirmation showing now, if any; a newer one replaces it. */
export const toast = new Store<Toast | null>(null);

let lastId = 0;

/**
 * Shows `text` as a short confirmation that hides by itself after {@link toastMs}; screen readers hear it once. With `action` the
 * toast carries a button, for example "Undo".
 */
export function showToast(text: string, action?: Toast['action']): void {
  toast.set({ id: ++lastId, text, action });
}
