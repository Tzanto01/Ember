import { isRecordId } from './ids';

/** The routine form's fields as typed, so "Create a new habit" can leave the form and come back to it. */
export interface RoutineDraft {
  name: string;
  habitIds: string[];
  reminderTime: string;
}

interface StoredDraft extends RoutineDraft {
  path: string;
}

const draftKey = 'ember.routineDraft';

/** True for `/routines/new` and `/routines/{id}/edit`, the only places the habit form may send a user back to. */
export function isRoutineFormPath(path: unknown): path is string {
  if (typeof path !== 'string') return false;
  if (path === '/routines/new') return true;
  const [, routines, id, edit, ...rest] = path.split('/');
  return routines === 'routines' && isRecordId(id) && edit === 'edit' && rest.length === 0;
}

/** The router state `/habits/new` is opened with from the routine form at `returnTo`. */
export interface HabitReturn {
  returnTo: string;
}

/** The routine form to go back to from router `state`, or null when the habit form wasn't opened from one. */
export function habitReturnPath(state: unknown): string | null {
  const returnTo = (state as Partial<HabitReturn> | null)?.returnTo;
  return isRoutineFormPath(returnTo) ? returnTo : null;
}

/** The router state a return to the routine form carries: the habit just created, when there is one. */
export interface RoutineFormReturn {
  fromHabitForm: true;
  addedHabitId?: string;
}

/** The return state of the routine form's `location.state`, or null for any other way in. */
export function routineFormReturn(state: unknown): RoutineFormReturn | null {
  const value = state as Partial<RoutineFormReturn> | null;
  if (value?.fromHabitForm !== true) return null;
  return {
    fromHabitForm: true,
    ...(isRecordId(value.addedHabitId) && { addedHabitId: value.addedHabitId }),
  };
}

/** Keeps `draft` of the routine form at `path` for this tab until the form comes back or is next opened. */
export function saveRoutineDraft(path: string, draft: RoutineDraft): void {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify({ path, ...draft } satisfies StoredDraft));
  } catch {
    // Storage refused: the form then comes back as saved.
  }
}

/** The draft kept for the form at `path`, or null when none was kept for it. */
export function readRoutineDraft(path: string): RoutineDraft | null {
  try {
    const stored = JSON.parse(
      sessionStorage.getItem(draftKey) ?? 'null',
    ) as Partial<StoredDraft> | null;
    if (
      stored?.path !== path ||
      typeof stored.name !== 'string' ||
      typeof stored.reminderTime !== 'string' ||
      !Array.isArray(stored.habitIds) ||
      !stored.habitIds.every(isRecordId)
    )
      return null;
    return { name: stored.name, habitIds: stored.habitIds, reminderTime: stored.reminderTime };
  } catch {
    return null;
  }
}

/** Drops any kept draft. */
export function clearRoutineDraft(): void {
  try {
    sessionStorage.removeItem(draftKey);
  } catch {
    // Nothing kept that could be dropped.
  }
}
