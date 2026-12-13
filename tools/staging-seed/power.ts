import type { Session } from './http';

/** How far back the power account's history reaches; the API takes check-ins on any day from a habit's start date to today. */
export const DEFAULT_HISTORY_DAYS = 120;

type Schedule =
  | { type: 'daily'; timesPerDay?: number }
  | { type: 'weekdays'; days: string[] }
  | { type: 'weekly'; target?: number; periodWeeks?: number }
  | { type: 'monthly'; day: number }
  | { type: 'letGo' };

interface HabitPlan {
  name: string;
  schedule: Schedule;
  /** The `POST /api/habits` body besides name, frequency, kind and startDate. */
  extra: Record<string, unknown>;
  /** Share of scheduled days checked in. */
  rate: number;
  pills?: boolean;
  notes?: string[];
  pause?: boolean;
}

/** Every habit kind and schedule the API knows, each picture, a timer, several check-ins a day, pill slots and reminders. */
export const HABITS: HabitPlan[] = [
  {
    name: 'Drink water',
    schedule: { type: 'daily', timesPerDay: 6 },
    extra: { picture: 'bottle', portionAmount: 250, portionUnit: 'ml', reminderTimes: ['09:00', '13:00', '17:00'] },
    rate: 0.85,
  },
  {
    name: 'Vitamins',
    schedule: { type: 'daily', timesPerDay: 2 },
    extra: {
      picture: 'pills',
      reminderTimes: ['08:00', '20:00'],
      pillSlots: [{ name: 'Morning', note: 'With breakfast', time: '08:00' }, { name: 'Evening', note: '', time: '20:00' }],
    },
    rate: 0.9,
    pills: true,
  },
  {
    name: 'Read',
    schedule: { type: 'daily' },
    extra: { picture: 'shelf', portionAmount: 20, portionUnit: 'pages', reminderTime: '21:30' },
    rate: 0.75,
    notes: ['Finished a chapter', 'Slow going tonight', 'Started a new book', 'Read on the balcony'],
  },
  {
    name: 'Morning stretch',
    schedule: { type: 'daily' },
    extra: { timerMinutes: 10, picture: 'trail', portionAmount: 10, portionUnit: 'min', reminderTime: '07:30' },
    rate: 0.7,
  },
  { name: 'Light the evening candle', schedule: { type: 'daily' }, extra: { picture: 'kindling' }, rate: 0.6 },
  { name: 'Tidy the desk', schedule: { type: 'weekdays', days: ['mon', 'tue', 'wed', 'thu', 'fri'] }, extra: { reminderTime: '17:30' }, rate: 0.8 },
  { name: 'Long walk', schedule: { type: 'weekdays', days: ['sat', 'sun'] }, extra: { picture: 'trail', portionAmount: 3000, portionUnit: 'm' }, rate: 0.7 },
  { name: 'Workout', schedule: { type: 'weekly', target: 3 }, extra: { reminderTime: '18:00', reminderDay: 1 }, rate: 0.45 },
  { name: 'Water the plants', schedule: { type: 'weekly', periodWeeks: 2 }, extra: { reminderTime: '10:00', reminderDay: 6 }, rate: 1 },
  { name: 'Review the budget', schedule: { type: 'monthly', day: 3 }, extra: { reminderTime: '19:00', reminderDay: 3 }, rate: 1 },
  { name: 'Meditate', schedule: { type: 'daily' }, extra: { timerMinutes: 15 }, rate: 0.5, pause: true },
  { name: 'Late-night scrolling', schedule: { type: 'letGo' }, extra: { reminderTime: '22:30' }, rate: 0.12 },
  { name: 'Sugary snacks', schedule: { type: 'letGo' }, extra: {}, rate: 0.2 },
];

const SLIP_REASONS = ['stressed', 'bored', 'tired', 'lonely', 'sad', 'aroundOthers', 'other'];
const MOODS = [
  { label: 'Cozy', emoji: '🫖' },
  { label: 'Restless', emoji: '🌀' },
];
const DAY_NOTES = [
  'Good energy today.',
  'Rough morning, better evening.',
  'Busy day, kept the basics going.',
  'Slept badly.',
  'Felt calm and focused.',
  'Spent time outside.',
];
const BUILT_IN_MOODS = ['low', 'meh', 'okay', 'good', 'great'];
const HELPS = ['A short walk', 'Tea and a blanket', 'Writing down three things', 'Calling a friend'];
const ROUTINES = [
  { name: 'Morning', reminderTime: '07:15', habits: ['Drink water', 'Vitamins', 'Morning stretch'] },
  { name: 'Evening', reminderTime: '21:00', habits: ['Read', 'Light the evening candle'] },
];
const TIPS = ['streaks', 'routines'];

export function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const weekday = (date: string) => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
/** Days since 1970-01-05, a Monday, so `Math.floor(epochDay / 7)` numbers ISO weeks. */
const mondayEpochDay = (date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.UTC(1970, 0, 5)) / 86_400_000);

/** A small seeded generator, so the same account gets the same history pattern on every server. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Write = { method: string; path: string; body?: unknown };

/** The day writes that give `habit` (id `id`) a history from `start` to `today`. */
export function historyWrites(plan: HabitPlan, index: number, id: string, start: string, today: string): Write[] {
  const next = random(index + 1);
  const writes: Write[] = [];
  const habit = `/api/habits/${id}`;
  for (let date = start; date <= today; date = addDays(date, 1)) {
    const roll = next();
    const s = plan.schedule;
    switch (s.type) {
      case 'letGo':
        if (roll < plan.rate) {
          writes.push({ method: 'POST', path: `${habit}/slips`, body: { date, reason: SLIP_REASONS[Math.floor(next() * SLIP_REASONS.length)] } });
        } else if (roll > 0.85 && date < today) {
          writes.push({ method: 'PUT', path: `${habit}/made-it/${date}` });
        }
        break;
      case 'daily': {
        const times = s.timesPerDay ?? 1;
        if (roll < plan.rate) {
          if (plan.pills) {
            writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { slots: next() < 0.8 ? [0, 1] : [0] } });
          } else if (times > 1) {
            const count = date === today ? Math.ceil(times / 2) : Math.max(1, Math.round(times * (0.5 + next() / 2)));
            writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { count } });
          } else {
            writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { completed: true } });
          }
        } else if (roll > 0.95 && date < today) {
          writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { completed: false } });
        }
        break;
      }
      case 'weekdays':
        if (s.days.includes(weekday(date)) && roll < plan.rate) {
          writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { completed: true } });
        }
        break;
      case 'weekly': {
        const period = s.periodWeeks ?? 1;
        const due = period === 1 ? roll < plan.rate : weekday(date) === 'sat' && Math.floor(mondayEpochDay(date) / 7) % period === 0;
        if (due) writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { completed: true } });
        break;
      }
      case 'monthly':
        if (Number(date.slice(8)) === s.day) writes.push({ method: 'PUT', path: `${habit}/days/${date}`, body: { completed: true } });
        break;
    }
  }
  if (plan.notes) {
    const done = writes.filter((w) => w.method === 'PUT' && (w.body as { completed?: boolean })?.completed === true);
    plan.notes.forEach((text, i) => {
      const day = done[Math.floor(((i + 1) * done.length) / (plan.notes!.length + 1))];
      if (day) writes.push({ method: 'PUT', path: `${habit}/notes/${day.path.slice(-10)}`, body: { text } });
    });
  }
  return writes;
}

function createBody(plan: HabitPlan, startDate: string): Record<string, unknown> {
  const s = plan.schedule;
  const schedule: Record<string, unknown> =
    s.type === 'letGo' ? { kind: 'letGo', frequency: 'daily' }
    : s.type === 'daily' ? { frequency: 'daily', ...(s.timesPerDay ? { timesPerDay: s.timesPerDay } : {}) }
    : s.type === 'weekdays' ? { frequency: 'weekdays', days: s.days }
    : s.type === 'weekly' ? { frequency: 'weekly', ...(s.periodWeeks ? { periodWeeks: s.periodWeeks } : { weeklyTarget: s.target }) }
    : { frequency: 'monthly' };
  return { name: plan.name, startDate, pictureOfferAnswered: true, ...schedule, ...plan.extra };
}

/** Runs `writes` with a few requests in flight; counts the ones that worked and failed, and adds each distinct failure to `failures`. */
async function runAll(session: Session, writes: Write[], failures: string[]): Promise<{ ok: number; failed: number }> {
  let nextIndex = 0;
  let ok = 0;
  let failed = 0;
  const worker = async () => {
    while (nextIndex < writes.length) {
      const write = writes[nextIndex++]!;
      try {
        await session.call(write.method, write.path, write.body);
        ok++;
      } catch (error) {
        failed++;
        const message = (error as Error).message.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '{id}').replace(/\d{4}-\d{2}-\d{2}/g, '{date}');
        if (!failures.includes(message)) failures.push(message);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { ok, failed };
}

interface Me {
  localToday: string;
  consent: { given: boolean; currentPolicyVersion: string };
}

export async function giveConsent(session: Session): Promise<Me> {
  const me = (await session.call<Me>('GET', '/api/me')).body;
  if (!me.consent.given) {
    await session.call('POST', '/api/me/consent', { policyVersion: me.consent.currentPolicyVersion, ageConfirmed: true });
  }
  return me;
}

/**
 * Fills the power account. Each part checks what the account already has, so a rerun adds nothing twice: habits by name (only a
 * new habit gets its history and notes, and one whose history or pause failed is deleted again), moods by label, routines by name, day notes and low days only when the history window
 * holds none, the "What helps me" list only while empty. Returns one summary line per part; failures go to `failures`.
 */
export async function seedPower(session: Session, installId: string, historyDays: number, failures: string[]): Promise<string[]> {
  const summary: string[] = [];
  const step = async (name: string, run: () => Promise<string>) => {
    try {
      summary.push(`${name} ${await run()}`);
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message}`);
    }
  };

  await step('settings', async () => {
    await session.call('PATCH', '/api/me', {
      timezone: 'Europe/Berlin', graceDaysPerWeek: 1, theme: 'tidepool', secondReminderMinutes: 30, showStreaks: true,
      language: 'en', calmMode: false, offerHabitNote: true, suggestPictures: true, units: 'metric',
    });
    return 'saved';
  });
  const me = await giveConsent(session);
  const today = me.localToday;
  const start = addDays(today, -historyDays);

  const moodIds = new Map<string, string>();
  await step('moods', async () => {
    const existing = (await session.call<{ id: string; label?: string }[]>('GET', '/api/moods')).body;
    let added = 0;
    for (const mood of MOODS) {
      const found = existing.find((m) => m.label === mood.label);
      if (found) {
        moodIds.set(mood.label, found.id);
        continue;
      }
      const created = await session.call<{ id: string }>('POST', '/api/moods', mood);
      moodIds.set(mood.label, created.body.id);
      added++;
    }
    return `${MOODS.length} (${added} new)`;
  });

  const habitIds = new Map<string, string>();
  let checkIns = 0;
  await step('habits', async () => {
    const existing = (await session.call<{ id: string; name: string }[]>('GET', '/api/habits')).body;
    for (const habit of existing) habitIds.set(habit.name, habit.id);
    let added = 0;
    for (const [index, plan] of HABITS.entries()) {
      if (habitIds.has(plan.name)) continue;
      let id: string;
      try {
        id = (await session.call<{ id: string }>('POST', '/api/habits', createBody(plan, start))).body.id;
      } catch (error) {
        failures.push(`habit ${plan.name}: ${(error as Error).message}`);
        continue;
      }
      try {
        const history = await runAll(session, historyWrites(plan, index, id, start, today), failures);
        if (history.failed > 0) throw new Error(`${history.failed} history writes failed`);
        if (plan.pause) await session.call('POST', `/api/habits/${id}/pause`, { until: addDays(today, 7) });
        habitIds.set(plan.name, id);
        added++;
        checkIns += history.ok;
      } catch (error) {
        // A half-seeded habit would be skipped by name on every rerun, so it goes and the next run starts it over.
        const removed = await session.call('DELETE', `/api/habits/${id}`).then(() => true, () => false);
        failures.push(`habit ${plan.name}: ${(error as Error).message}; ${removed ? 'deleted it, the next run creates it again' : 'could not delete it, delete it in the app'}`);
      }
    }
    return `${HABITS.filter((h) => habitIds.has(h.name)).length} (${added} new, ${checkIns} new history entries)`;
  });

  await step('routines', async () => {
    const existing = (await session.call<{ id: string; name: string }[]>('GET', '/api/routines')).body;
    let added = 0;
    const order: string[] = [];
    const inRoutine = new Set<string>();
    for (const routine of ROUTINES) {
      let id = existing.find((r) => r.name === routine.name)?.id;
      if (!id) {
        const habitIdsOf = routine.habits.map((name) => habitIds.get(name)).filter((x): x is string => !!x);
        id = (await session.call<{ id: string }>('POST', '/api/routines', { name: routine.name, reminderTime: routine.reminderTime, habitIds: habitIdsOf })).body.id;
        added++;
      }
      order.push(`r:${id}`);
      for (const name of routine.habits) inRoutine.add(name);
    }
    for (const plan of HABITS) {
      const id = habitIds.get(plan.name);
      if (id && !inRoutine.has(plan.name)) order.push(`h:${id}`);
    }
    await session.call('PUT', '/api/me/today-order', { order });
    return `${ROUTINES.length} (${added} new), Today order set`;
  });

  await step('day notes', async () => {
    const existing = (await session.call<unknown[]>('GET', `/api/day-notes?from=${start}&to=${today}`)).body;
    if (existing.length > 0) return 'already present';
    const custom = [...moodIds.values()].map((id) => `custom:${id}`);
    const moods = [...BUILT_IN_MOODS, ...custom];
    const writes: Write[] = [];
    for (let i = 0, date = addDays(start, 2); date <= today; i++, date = addDays(date, 4)) {
      writes.push({ method: 'PUT', path: `/api/day-notes/${date}`, body: { text: DAY_NOTES[i % DAY_NOTES.length], mood: moods[i % moods.length] } });
    }
    return `${(await runAll(session, writes, failures)).ok} new`;
  });

  await step('low days', async () => {
    const existing = (await session.call<unknown[]>('GET', `/api/low-days?from=${start}&to=${today}`)).body;
    if (existing.length > 0) return 'already present';
    const writes = [9, 23, 41, 58, 77, 96].map((offset) => addDays(today, -offset)).filter((date) => date > start)
      .map((date) => ({ method: 'PUT', path: `/api/low-days/${date}` }));
    return `${(await runAll(session, writes, failures)).ok} new`;
  });

  await step('what helps me', async () => {
    const current = await session.call<{ items?: unknown[] | null; version?: number }>('GET', '/api/me/helps', undefined, [200, 404]);
    if ((current.body?.items?.length ?? 0) > 0) return 'already present';
    const addedAt = new Date().toISOString();
    const items = HELPS.map((text, i) => ({ id: `seed-${i + 1}`, text, addedAt }));
    await session.call('PUT', '/api/me/helps', { items, version: current.status === 200 ? (current.body?.version ?? 0) : 0 });
    return `${items.length} items`;
  });

  await step('tips seen', async () => {
    for (const tip of TIPS) await session.call('PUT', `/api/me/tips/${tip}`);
    return TIPS.join(', ');
  });

  await step('fireside', async () => {
    const state = (await session.call<{ consentVersion: string }>('GET', '/api/fireside')).body;
    await session.call('PUT', '/api/fireside', { enabled: true, name: 'Power seed', notify: true, consentVersion: state.consentVersion });
    return 'on';
  });

  await step('reminder phone', async () => {
    await session.call('POST', '/api/me/phones', { installId, label: 'Seed test phone' });
    return 'registered';
  });

  return summary;
}
