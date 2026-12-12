/** Most items the "What helps me" list keeps (contract companion-v1 "What helps me"). */
export const maxHelps = 20;
/** Longest item text, after trimming. */
export const maxHelpText = 80;

/** One "What helps me" item: the user's words, or a practice title with its `practiceId`. */
export interface HelpItem {
  id: string;
  text: string;
  practiceId?: string;
  /** ISO timestamp of when it was added. */
  addedAt: string;
}

/** The plaintext of the encrypted list. */
export interface HelpsList {
  v: 1;
  items: HelpItem[];
}

/**
 * The stored list (`GET /api/me/helps`, contract v1.46): exactly one of `encrypted` (sealed while Private mode is on) and
 * `items` (plaintext while it is off) is set.
 */
export interface StoredHelps {
  encrypted: string | null;
  items: HelpItem[] | null;
  version: number;
}

/** A `PUT /api/me/helps` body: the list in the journal's current form and the version last read (0 for none). */
export type HelpsBody = ({ encrypted: string } | { items: HelpItem[] }) & { version: number };
