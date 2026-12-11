import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { uid } from '@/test/test-support';
import { isNewId } from '../ids';
import { newLocalData } from '../local/backend';
import type { LocalData } from '../local/types';
import { readDocument } from './read';
import { DocumentError } from './types';
import { v2ToV3 } from './v2';
import { deviceDocument } from './write';

const golden = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(`../tests/Ember.Tests/Golden/${name}`, 'utf8')) as Record<
    string,
    unknown
  >;

function deviceData(): LocalData {
  const data = newLocalData(
    { timezone: 'Europe/Berlin', theme: null },
    new Date('2026-10-01T00:00:00Z'),
  );
  data.habits = [
    {
      id: uid(1),
      name: 'Read',
      frequency: 'daily',
      weeklyTarget: null,
      days: null,
      timesPerDay: 2,
      reminderTime: '08:00',
      reminderTimes: ['08:00'],
      reminderChannels: ['mobile'],
      pausedFrom: null,
      pausedUntil: null,
      createdAt: '2026-10-01T08:00:00.000Z',
      routineId: uid(11),
      routinePosition: 0,
    },
    {
      kind: 'letGo',
      id: uid(2),
      name: 'Coffee',
      frequency: 'daily',
      weeklyTarget: null,
      days: null,
      timesPerDay: 1,
      reminderTime: null,
      reminderChannels: [],
      pausedFrom: null,
      pausedUntil: null,
      createdAt: '2026-10-01T08:00:00.000Z',
      routineId: null,
      routinePosition: null,
    },
  ];
  data.routines = [
    { id: uid(11), name: 'Morning', reminderTime: null, reminderChannels: ['mobile'] },
  ];
  data.logs = [{ habitId: uid(1), date: '2026-10-02', completed: false, count: 1 }];
  data.slips = [{ habitId: uid(2), date: '2026-10-02', count: 1, reasons: [] }];
  data.madeIt = [{ habitId: uid(2), date: '2026-10-03' }];
  data.habitNotes = [{ habitId: uid(1), date: '2026-10-02', text: 'Two pages' }];
  data.lowDays = ['2026-10-03'];
  data.moods = [{ id: uid(21), label: 'Calm', emoji: null, archived: false }];
  data.notes = [{ date: '2026-10-02', text: 'Quiet', mood: `custom:${uid(21)}` }];
  return data;
}

/** The member names of every record in `value`, by document path with list indexes dropped. */
function members(
  value: unknown,
  path = '',
  out = new Map<string, string[]>(),
): Map<string, string[]> {
  if (Array.isArray(value)) value.forEach((item) => members(item, `${path}[]`, out));
  else if (value && typeof value === 'object') {
    out.set(path, Object.keys(value).sort());
    for (const [name, child] of Object.entries(value)) members(child, `${path}.${name}`, out);
  }
  return out;
}

describe('data document v3', () => {
  it.each(['document-v3.json', 'document-v3-discord.json'])(
    'reads the server golden %s',
    (name) => {
      expect(() => readDocument(golden(name))).not.toThrow();
    },
  );

  it('writes the device data with exactly the members of the server golden, which the reader accepts', () => {
    const written = deviceDocument(deviceData());
    const expected = members(golden('document-v3.json'));

    expect(written.formatVersion).toBe(3);
    expect(() => readDocument(JSON.parse(JSON.stringify(written)))).not.toThrow();
    for (const [path, names] of members(written))
      expect([path, names]).toEqual([path, expected.get(path)]);
  });

  it('writes period weeks, anchor and reminder day last and only when set, and reads files with or without them', () => {
    const data = deviceData();
    data.habits.push(
      {
        ...data.habits[0]!,
        id: uid(3),
        frequency: 'weekly',
        timesPerDay: 1,
        routineId: null,
        routinePosition: null,
        periodWeeks: 3,
        periodAnchor: '2026-09-28',
        reminderDay: 7,
      },
      {
        ...data.habits[0]!,
        id: uid(4),
        frequency: 'monthly',
        timesPerDay: 1,
        routineId: null,
        routinePosition: null,
        reminderDay: 31,
      },
    );
    const written = JSON.parse(JSON.stringify(deviceDocument(data))) as {
      habits: Record<string, unknown>[];
    };

    expect(written.habits.map((h) => Object.keys(h).slice(-3))).toEqual([
      ['nextReminderUtc', 'offerNote', 'pillSlotText'],
      ['nextReminderUtc', 'offerNote', 'pillSlotText'],
      ['periodWeeks', 'periodAnchor', 'reminderDay'],
      ['offerNote', 'pillSlotText', 'reminderDay'],
    ]);
    expect(written.habits[2]).toMatchObject({
      periodWeeks: 3,
      periodAnchor: '2026-09-28',
      reminderDay: 7,
    });
    expect(readDocument(written).habits.map((h) => h.reminderDay ?? null)).toEqual([
      null,
      null,
      7,
      31,
    ]);
  });

  it('writes the start day last and only when set, and reads files with or without it', () => {
    const data = deviceData();
    data.habits.push({
      ...data.habits[0]!,
      id: uid(3),
      routineId: null,
      routinePosition: null,
      startedOn: '2026-09-20',
    });
    data.habits[0]!.startedOn = null;
    const written = JSON.parse(JSON.stringify(deviceDocument(data))) as {
      habits: Record<string, unknown>[];
    };

    expect(written.habits.map((h) => Object.keys(h).at(-1))).toEqual([
      'pillSlotText',
      'pillSlotText',
      'startedOn',
    ]);
    expect(readDocument(written).habits.map((h) => h.startedOn ?? null)).toEqual([
      null,
      null,
      '2026-09-20',
    ]);
  });

  it.each<[string, (doc: Record<string, unknown>) => void, string]>([
    [
      'an unknown member',
      (doc) => ((doc['habits'] as Record<string, unknown>[])[0]!['colour'] = 'red'),
      'habits[0].colour',
    ],
    [
      'a missing member',
      (doc) => delete (doc['settings'] as Record<string, unknown>)['units'],
      'settings.units',
    ],
    [
      'an int id',
      (doc) => ((doc['logs'] as Record<string, unknown>[])[0]!['habitId'] = 5),
      'logs[0].habitId',
    ],
    ['format version 2', (doc) => (doc['formatVersion'] = 2), 'formatVersion'],
    [
      'period weeks that are not a number',
      (doc) => ((doc['habits'] as Record<string, unknown>[])[0]!['periodWeeks'] = '2'),
      'habits[0].periodWeeks',
    ],
  ])('refuses %s at its path', (_name, damage, path) => {
    const doc = golden('document-v3.json');
    damage(doc);

    expect(() => readDocument(doc)).toThrow(new DocumentError(path));
  });

  it('turns a v2 file with int ids into v3 with new UUIDv7 ids, every reference following its record', () => {
    const doc = v2ToV3({
      format_version: 2,
      settings: {
        timezone: 'UTC',
        grace_days_per_week: 1,
        theme: null,
        today_order: ['r:4', 'h:2'],
      },
      habits: [
        {
          id: 1,
          name: 'Walk',
          frequency: 'daily',
          created_at: '2026-10-01T08:00:00Z',
          routine_id: 4,
          reminder_channels: ['mobile'],
        },
        {
          id: 2,
          name: 'Sugar',
          kind: 'let_go',
          frequency: 'daily',
          created_at: '2026-10-01T08:00:00Z',
        },
      ],
      routines: [{ id: 4, name: 'Morning' }],
      logs: [{ habit_id: 1, date: '2026-10-02', completed: true }],
      slips: [{ habit_id: 2, date: '2026-10-02', count: 1 }],
      day_marks: [{ date: '2026-10-02', kind: 'low_day' }],
      moods: [{ id: 3, label: 'Calm', emoji: null, archived: false }],
      day_notes: [{ date: '2026-10-02', text: null, mood: 'custom:3' }],
      habit_notes: [{ habit_id: 1, date: '2026-10-02', text: 'Nice' }],
    });

    const [walk, sugar] = doc.habits;
    const [routine] = doc.routines;
    const [mood] = doc.moods!;
    expect([walk!.id, sugar!.id, routine!.id, mood!.id].every((id) => isNewId(id))).toBe(true);
    expect(walk).toMatchObject({
      kind: 'build',
      routineId: routine!.id,
      timesPerDay: 1,
      reminderTimes: [],
      reminderExclusions: [],
    });
    expect(sugar).toMatchObject({ kind: 'letGo', reminderExclusions: ['phone'] });
    expect(doc.logs).toEqual([
      {
        habitId: walk!.id,
        date: '2026-10-02',
        count: 1,
        completed: true,
        skipped: false,
        guildId: null,
      },
    ]);
    expect(doc.slips).toEqual([{ habitId: sugar!.id, date: '2026-10-02', count: 1, reasons: [] }]);
    expect(doc.habitNotes).toEqual([
      { habitId: walk!.id, date: '2026-10-02', text: 'Nice', encrypted: null },
    ]);
    expect(doc.dayMarks).toEqual([{ date: '2026-10-02', kind: 'lowDay' }]);
    expect(doc.dayNotes).toEqual([
      { date: '2026-10-02', text: null, mood: `custom:${mood!.id}`, encrypted: null },
    ]);
    expect(doc.settings.todayOrder).toEqual([`r:${routine!.id}`, `h:${sugar!.id}`]);
    expect(() => readDocument(JSON.parse(JSON.stringify(doc)))).not.toThrow();
  });
});
