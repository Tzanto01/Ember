import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import { addDays } from '@/lib/local-date';
import type { AnyHabit, DayStat } from '@/lib/models';
import { auth } from '@/lib/services';
import { type FetchMock, habit, letGoHabit, me, mockFetch, uid } from '@/test/test-support';
import YearPage from './year';

const localToday = '2026-11-04';
const yearFrom = '2025-11-10';

function stat(date: string, showedUp: boolean, done = showedUp ? 1 : 0, scheduled = 1): DayStat {
  return { date, scheduled, done, partial: 0, showedUp };
}

async function answerStats(f: FetchMock, stats: DayStat[], habits: AnyHabit[] = [habit], today = localToday, from = yearFrom) {
  (await f.next('GET', '/api/me')).respond(200, { ...me, localToday: today });
  (await f.next('GET', '/api/habits')).respond(200, habits);
  (await f.next('GET', `/api/stats/days?from=${from}&to=${today}`)).respond(200, stats);
}

const nov3 = (words: string) => new RegExp(`(November 3,|3 November) 2026: ${words}$`);
const dayButton = (words: string) =>
  waitFor(() => {
    const button = document.querySelector<HTMLElement>('button[data-date="2026-11-03"]');
    expect(button).toHaveAccessibleName(nov3(words));
    return button!;
  });

describe('YearPage', { timeout: 15_000 }, () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe({ ...me, localToday });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
  });

  it('counts the days you showed up in the last 30 days', async () => {
    renderWithJournal(<YearPage />, fakeJournal());
    const recent = Array.from({ length: 30 }, (_, i) => stat(addDays(localToday, -i), i % 5 < 3));
    const older = Array.from({ length: 10 }, (_, i) => stat(addDays(localToday, -40 - i), true));
    await answerStats(f, [...older.reverse(), ...recent.reverse()]);

    expect(await screen.findByText('You showed up 18 of the last 30 days.')).toBeInTheDocument();
  });

  it('words a day without check-ins gently, never as missed', async () => {
    const user = userEvent.setup();
    renderWithJournal(<YearPage />, fakeJournal());
    await answerStats(f, [stat('2026-11-03', false, 0, 2)]);

    await user.click(await dayButton('no check-ins'));

    expect(screen.getByText('No check-ins.')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/missed/i);
  });

  it('lists each habit started by the open day with its own state, across all habits', async () => {
    const user = userEvent.setup();
    renderWithJournal(<YearPage />, fakeJournal());
    const read = { ...habit, id: uid(2), name: 'Read' };
    const later = { ...habit, id: uid(3), name: 'Stretch', startDate: '2026-11-04' };
    await answerStats(f, [stat('2026-11-03', true, 1, 2)], [habit, read, later]);

    await user.click(await dayButton('you showed up, 1 of 2 done'));
    (await f.next('GET', `/api/habits/${uid(1)}/days?from=2026-11-03&to=2026-11-03`)).respond(200, [
      { date: '2026-11-03', state: 'done', completed: true, count: 1, skipped: false },
    ]);
    (await f.next('GET', `/api/habits/${uid(2)}/days?from=2026-11-03&to=2026-11-03`)).respond(200, [
      { date: '2026-11-03', state: 'notdone', completed: null, count: 0, skipped: false },
    ]);

    const list = await screen.findByRole('list', { name: 'Your habits that day' });
    const items = within(list).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatch(/^Walk: done/);
    expect(items[1]).toMatch(/^Read: /);
    expect(f.all.some((c) => c.url.startsWith(`/api/habits/${uid(3)}/days`))).toBe(false);
  });

  it("shows the day's mood while the journal is readable", async () => {
    const user = userEvent.setup();
    renderWithJournal(
      <YearPage />,
      fakeJournal({ notes: [{ date: '2026-11-03', text: 'Quiet walk.', mood: 'great' }] }),
    );
    await answerStats(f, [stat('2026-11-03', true)]);

    await user.click(await dayButton('you showed up, 1 of 1 done, mood Great'));
    expect(screen.getByText('Mood:').parentElement).toHaveTextContent('Great');
  });

  it('shows no moods and a quiet hint while the private journal is locked', async () => {
    const journal = fakeJournal({ state: 'locked', notes: [{ date: '2026-11-03', text: null, mood: 'great' }] });
    renderWithJournal(<YearPage />, journal);
    await answerStats(f, [stat('2026-11-03', true)]);

    expect(await dayButton('you showed up, 1 of 1 done')).toBeInTheDocument();
    expect(screen.getByText(/Moods stay hidden while your private journal is locked/)).toBeInTheDocument();
    expect([...document.querySelectorAll('button[data-date]')].some((b) => /mood/.test(b.getAttribute('aria-label')!))).toBe(false);
    expect(journal.notes).not.toHaveBeenCalled();
  });

  it("switches to one habit's days with the habit picker", async () => {
    const user = userEvent.setup();
    renderWithJournal(<YearPage />, fakeJournal());
    const read = { ...habit, id: uid(2), name: 'Read', startDate: '2026-10-01' };
    await answerStats(f, [stat('2026-11-03', false)], [habit, read]);
    await dayButton('no check-ins');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Show' }), 'Read');
    (await f.next('GET', `/api/habits/${uid(2)}/days?from=2026-10-01&to=${localToday}`)).respond(200, [
      { date: '2026-11-03', state: 'done', completed: true, count: 1 },
      { date: '2026-11-04', state: 'pending', completed: null, count: 0 },
    ]);

    await user.click(await dayButton('done'));
    expect(screen.getByRole('region', { name: /^Read, / })).toBeInTheDocument();
    expect(f.all.some((c) => c.url.includes('from=2026-11-03&to=2026-11-03'))).toBe(false);
    await waitFor(() => expect(screen.getByText('You showed up 1 of the last 30 days.')).toBeInTheDocument());
    expect(document.querySelector('button[data-date="2026-09-30"]')).toBeNull();
    expect(document.querySelector('button[data-date="2026-10-01"]')).not.toBeNull();
  });

  it('leaves let-go habits out of the habit picker', async () => {
    renderWithJournal(<YearPage />, fakeJournal());
    const read = { ...habit, id: uid(2), name: 'Read' };
    await answerStats(f, [stat('2026-11-03', false)], [habit, letGoHabit, read]);
    await dayButton('no check-ins');

    const options = within(screen.getByRole('combobox', { name: 'Show' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(expect.arrayContaining(['Walk', 'Read']));
    expect(options.map((o) => o.textContent)).not.toContain('Coffee');
  });

  it('closes the open day with Escape and returns focus to its cell', async () => {
    const user = userEvent.setup();
    renderWithJournal(<YearPage />, fakeJournal());
    await answerStats(f, [stat('2026-11-03', true)]);

    const cell = await dayButton('you showed up, 1 of 1 done');
    await user.click(cell);
    const detail = screen.getByRole('region', { name: /3/ });
    await user.click(screen.getByRole('button', { name: 'Close this day' }));
    expect(detail).not.toBeInTheDocument();
    expect(cell).toHaveFocus();

    await user.click(cell);
    screen.getByRole('link', { name: 'Open in History' }).focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('link', { name: 'Open in History' })).toBeNull();
    expect(cell).toHaveFocus();
  });

  it.each([
    ['2026-12-04', 'labels the newest week with the month whose 1st it holds', 'Dec'],
    ['2026-11-30', 'does not label the newest week with a month whose 1st is still to come', 'Nov'],
  ])('on %s it %s', async (today, _behaviour, expected) => {
    auth.setMe({ ...me, localToday: today });
    renderWithJournal(<YearPage />, fakeJournal());
    await answerStats(f, [], [habit], today, '2025-12-08');

    await screen.findByRole('table', { name: 'Your last 12 months, one column per week' });
    const headers = screen.getAllByRole('columnheader');
    expect(headers[headers.length - 1]).toHaveTextContent(new RegExp(`^${expected}$`));
  });
});
