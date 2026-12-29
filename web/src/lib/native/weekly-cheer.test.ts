import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WeeklyStats } from '../models';
import { cheerSundays, WeeklyCheer, weeklyCheerOn } from './weekly-cheer';
import type { EmberWidgetPlugin } from './widget';

const berlin = { timeZone: 'Europe/Berlin', dayEndHour: 0 };
/** Saturday 2026-11-28, 20:00 in Berlin. */
const saturday = Date.parse('2026-11-28T19:00:00Z');
/** Sunday 2026-11-29, 10:00 in Berlin. */
const sunday = Date.parse('2026-11-29T09:00:00Z');

const stats = (totalDone: number, totalPossible: number): WeeklyStats => ({
  totalDone,
  totalPossible,
  headline:
    totalDone === 0
      ? "It's been a quiet week, and that's okay. 💙"
      : 'You nailed every single check-in this week 🔥',
  footer:
    totalDone === 0
      ? 'No pressure. Progress happens at its own pace.'
      : "You're on fire. Keep going.",
  habits: [],
});

function cheerWith(week: (date: string) => { weekly: WeeklyStats; show: boolean }, now: number) {
  const setWeeklyCheer = vi.fn(async () => undefined);
  const widget = { setWeeklyCheer } as unknown as EmberWidgetPlugin;
  const cheer = new WeeklyCheer(
    async (date) => week(date),
    async () => ({ EmberWidget: widget }),
    () => now,
  );
  return { cheer, setWeeklyCheer };
}

describe('WeeklyCheer', () => {
  afterEach(() => weeklyCheerOn.set(false));

  it('looks ahead to the coming Sunday, and on a Sunday also to that day', () => {
    expect(cheerSundays(saturday, berlin)).toEqual(['2026-11-29']);
    expect(cheerSundays(sunday, berlin)).toEqual(['2026-11-29', '2026-12-06']);
    expect(cheerSundays(Date.parse('2026-11-30T08:00:00Z'), berlin)).toEqual(['2026-12-06']);
  });

  it('still looks ahead to this Sunday while Saturday has not ended yet', () => {
    const nightOwl = { ...berlin, dayEndHour: 11 };

    expect(cheerSundays(sunday, nightOwl)).toEqual(['2026-11-29']);
    expect(cheerSundays(Date.parse('2026-11-30T09:59:00Z'), nightOwl)).toEqual(['2026-11-29', '2026-12-06']);
  });

  it('turns the phone cheer off while the setting is off or nobody is signed in', async () => {
    const { cheer, setWeeklyCheer } = cheerWith(
      () => ({ weekly: stats(0, 7), show: true }),
      saturday,
    );

    await cheer.push({ ...berlin, local: false });
    weeklyCheerOn.set(true);
    await cheer.push(null);

    expect(setWeeklyCheer.mock.calls).toEqual([[{ on: false }], [{ on: false }]]);
  });

  it('with an account leaves the week to the phone, which fetches it at send time', async () => {
    const week = vi.fn(() => ({ weekly: stats(0, 7), show: true }));
    const { cheer, setWeeklyCheer } = cheerWith(week, saturday);
    weeklyCheerOn.set(true);

    await cheer.push({ ...berlin, local: false });

    expect(setWeeklyCheer).toHaveBeenCalledWith({
      on: true,
      ...berlin,
      account: true,
      texts: [],
    });
    expect(week).not.toHaveBeenCalled();
  });

  it('without an account hands over the card text for each coming Sunday Today would show it on', async () => {
    const week = (date: string) =>
      date === '2026-11-29'
        ? { weekly: stats(3, 7), show: true }
        : { weekly: stats(0, 0), show: false };
    const { cheer, setWeeklyCheer } = cheerWith(week, sunday);
    weeklyCheerOn.set(true);

    await cheer.push({ ...berlin, local: true });

    expect(setWeeklyCheer).toHaveBeenCalledWith({
      on: true,
      ...berlin,
      account: false,
      texts: [
        {
          date: '2026-11-29',
          title: 'Last 7 days',
          body: '3 check-ins in the last 7 days. Every one of those counts.',
        },
      ],
    });
  });

  it('gives a quiet week the gentle headline and footer', async () => {
    const { cheer, setWeeklyCheer } = cheerWith(
      () => ({ weekly: stats(0, 7), show: true }),
      saturday,
    );
    weeklyCheerOn.set(true);

    await cheer.push({ ...berlin, local: true });

    expect(setWeeklyCheer).toHaveBeenCalledWith(
      expect.objectContaining({
        texts: [
          {
            date: '2026-11-29',
            title: 'Last 7 days',
            body: "It's been a quiet week, and that's okay. 💙\nNo pressure. Progress happens at its own pace.",
          },
        ],
      }),
    );
  });
});
