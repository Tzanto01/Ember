import type { JournalApi } from '@/lib/journal/types';
import { type AnyHabit, type HabitNote, isLetGo, type LocalDateString } from '@/lib/models';
import { api } from '@/lib/services';
import { type ExportRange, exportSpan, type HabitData } from './build';

/** What an export read: each habit's data, the habits that failed, and, only when asked for, the notes per habit id. */
export interface LoadedExport {
  entries: HabitData[];
  failed: AnyHabit[];
  notes: ReadonlyMap<string, readonly HabitNote[]>;
}

async function loadHabit(
  habit: AnyHabit,
  range: ExportRange,
  today: LocalDateString,
  journal: JournalApi | null,
): Promise<{ entry: HabitData; notes: readonly HabitNote[] }> {
  const span = exportSpan(habit, range, today);
  if (isLetGo(habit)) {
    const slips = span ? await api.getSlips(habit.id, span.from, span.to) : [];
    return { entry: { habit, slips }, notes: [] };
  }
  const days = span ? await api.getDays(habit.id, span.from, span.to) : [];
  const notes =
    journal && span ? (await journal.habitNotes(span.from, span.to, habit.id)).notes : [];
  return { entry: { habit, days }, notes };
}

/**
 * Reads the days (or slips) of each habit over `range`, only from the habit's start to today. A habit whose read
 * fails goes to `failed` and never into the report as an empty habit. Notes are read only with a `journal`, which
 * the caller passes only when the user turned notes on and the journal is open; let-go habits have none.
 */
export async function loadExport(
  habits: readonly AnyHabit[],
  range: ExportRange,
  today: LocalDateString,
  journal: JournalApi | null,
): Promise<LoadedExport> {
  const settled = await Promise.allSettled(
    habits.map((habit) => loadHabit(habit, range, today, journal)),
  );
  const loaded: LoadedExport = { entries: [], failed: [], notes: new Map() };
  const notes = new Map<string, readonly HabitNote[]>();
  settled.forEach((result, i) => {
    if (result.status === 'rejected') {
      loaded.failed.push(habits[i]);
      return;
    }
    loaded.entries.push(result.value.entry);
    if (result.value.notes.length) notes.set(habits[i].id, result.value.notes);
  });
  return { ...loaded, notes };
}
