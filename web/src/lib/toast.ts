import { Store } from './store';

/** A short confirmation in the app-wide toast stack; `id` tells two toasts with the same text apart. */
export interface Toast {
  id: number;
  text: string;
}

/** How long a confirmation stays, in milliseconds. */
export const toastMs = 4000;

/** The confirmation showing now, if any; a newer one replaces it. */
export const toast = new Store<Toast | null>(null);

let lastId = 0;

/** Shows `text` as a short confirmation that hides by itself after {@link toastMs}; screen readers hear it once. */
export function showToast(text: string): void {
  toast.set({ id: ++lastId, text });
}
