import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnyHabit, DayEntry, HabitNote } from '@/lib/models';
import { auth } from '@/lib/services';
import { fakeJournal, renderWithJournal } from '@/test/fake-journal';
import { type FetchMock, habit, letGoHabit, me, mockFetch, uid } from '@/test/test-support';
import { inGerman } from '@/test/test-utils';
import PdfExportPage from './pdf-export';

const fresh = vi.hoisted(() => vi.fn());
vi.mock('@/components/today/fresh-me', () => ({ loadFreshMe: fresh }));

const today = '2026-11-04';
const last30 = { from: '2026-10-06', to: today };
const medication = { ...habit, name: 'Medication', timesPerDay: 2 };
const walk = { ...habit, id: uid(2), name: 'Walk' };

const entry = (date: string, over: Partial<DayEntry> = {}): DayEntry => ({
  date,
  state: 'done',
  completed: true,
  count: 2,
  skipped: false,
  ...over,
});

const daysUrl = (id: string, range = last30) =>
  `/api/habits/${id}/days?from=${range.from}&to=${range.to}`;
const slipsUrl = (id: string, range = last30) =>
  `/api/habits/${id}/slips?from=${range.from}&to=${range.to}`;

describe('PdfExportPage', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
    auth.setMe({ ...me, localToday: today, offerHabitNote: true });
    fresh.mockImplementation(async () => auth.me.get());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    auth.clearSession();
    fresh.mockReset();
  });

  async function open(habits: AnyHabit[], journal = fakeJournal()) {
    renderWithJournal(<PdfExportPage />, journal);
    (await f.next('GET', '/api/habits')).respond(200, habits);
    await screen.findByRole('button', { name: /Show preview|Vorschau zeigen/ });
    return journal;
  }

  const showPreview = () => userEvent.click(screen.getByRole('button', { name: /Show preview|Vorschau zeigen/ }));

  it('builds the summary of the build habits that are picked and offers Save as PDF', async () => {
    const journal = await open([medication, letGoHabit]);

    expect(screen.getByRole('checkbox', { name: 'Medication' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Coffee' })).not.toBeChecked();
    await showPreview();
    (await f.next('GET', daysUrl(medication.id))).respond(200, [
      entry('2026-11-01', { state: 'lowday' }),
      entry('2026-11-02'),
      entry('2026-11-03', { state: 'partial', completed: null, count: 1 }),
    ]);

    const report = await screen.findByRole('article');
    expect(within(report).getByText('Done on 2 of 29 planned days')).toBeVisible();
    expect(within(report).getByText('Partly done on 1 day')).toBeVisible();
    expect(within(report).getByText('1 low day')).toBeVisible();
    expect(within(report).getByText('Self-reported in Ember. Not a medical record.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save as PDF' })).toHaveFocus());
    expect(f.all.map((call) => call.url).filter((url) => url.includes('/slips'))).toEqual([]);
    expect(journal.habitNotes).not.toHaveBeenCalled();
  });

  it('reads a let-go habit from its slips and never asks for its days', async () => {
    await open([medication, letGoHabit]);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Medication' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Coffee' }));

    await showPreview();
    (await f.next('GET', slipsUrl(letGoHabit.id))).respond(200, [
      { date: '2026-11-02', count: 2, reasons: ['stressed'] },
    ]);

    const report = await screen.findByRole('article');
    expect(within(report).getByText('29 of 30 days without a slip')).toBeVisible();
    expect(within(report).queryByText(/stressed/i)).toBeNull();
    expect(f.all.some((call) => call.url.includes('/days'))).toBe(false);
  });

  it('names the habit that failed to load, shows no empty habit and no Save button, and recovers on retry', async () => {
    await open([medication, walk]);

    await showPreview();
    (await f.next('GET', daysUrl(medication.id))).respond(200, [entry('2026-11-02')]);
    (await f.next('GET', daysUrl(walk.id))).respond(500, { title: 'Server error', status: 500 });

    const notice = await screen.findByRole('alert');
    expect(within(notice).getByText('Walk')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save as PDF' })).toBeNull();
    expect(screen.queryByRole('article')).toBeNull();

    await userEvent.click(within(notice).getByRole('button', { name: 'Try again' }));
    (await f.next('GET', daysUrl(medication.id))).respond(200, [entry('2026-11-02')]);
    (await f.next('GET', daysUrl(walk.id))).respond(200, [entry('2026-11-02')]);

    expect(await screen.findByRole('button', { name: 'Save as PDF' })).toBeVisible();
  });

  describe('notes', () => {
    const note: HabitNote = {
      habitId: medication.id,
      date: '2026-11-02',
      text: 'Took it late, felt fine',
    };

    it('reads notes only after they are turned on, and shows them', async () => {
      const journal = await open([medication], fakeJournal({ habitNotes: [note] }));

      await userEvent.click(screen.getByRole('switch', { name: 'Include my habit notes' }));
      expect(journal.habitNotes).not.toHaveBeenCalled();
      await showPreview();
      (await f.next('GET', daysUrl(medication.id))).respond(200, []);

      expect(await screen.findByText('Took it late, felt fine')).toBeVisible();
      expect(journal.habitNotes).toHaveBeenCalledWith(last30.from, last30.to, medication.id);
    });

    it('keeps the switch off and disabled while the journal is locked, and reads no notes', async () => {
      const journal = await open(
        [medication],
        fakeJournal({ state: 'locked', habitNotes: [note] }),
      );

      const toggle = screen.getByRole('switch', { name: 'Include my habit notes' });
      expect(toggle).toBeDisabled();
      expect(toggle).not.toBeChecked();
      expect(screen.getByText('Unlock your journal to include notes.')).toBeVisible();
      await showPreview();
      (await f.next('GET', daysUrl(medication.id))).respond(200, []);
      await screen.findByRole('article');

      expect(journal.habitNotes).not.toHaveBeenCalled();
      expect(screen.queryByText('Took it late, felt fine')).toBeNull();
    });

    it('drops the notes from the page when the journal locks after the preview', async () => {
      const journal = await open([medication], fakeJournal({ habitNotes: [note] }));
      await userEvent.click(screen.getByRole('switch', { name: 'Include my habit notes' }));
      await showPreview();
      (await f.next('GET', daysUrl(medication.id))).respond(200, []);
      await screen.findByText('Took it late, felt fine');

      journal.state.set('locked');

      await waitFor(() => expect(screen.queryByText('Took it late, felt fine')).toBeNull());
      expect(screen.getByRole('article')).toBeVisible();

      journal.state.set('unlocked');

      await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
      expect(screen.queryByRole('button', { name: 'Save as PDF' })).toBeNull();
    });

    it('offers the notes switch whatever the offer-a-note setting says, since notes can exist without offers', async () => {
      auth.setMe({ ...me, localToday: today, offerHabitNote: false });
      await open([medication]);

      expect(screen.getByRole('switch', { name: 'Include my habit notes' })).toBeEnabled();
    });
  });

  it('rejects a range of more than 366 days before asking for anything', async () => {
    await open([medication]);
    await userEvent.click(screen.getByRole('radio', { name: 'Choose dates' }));

    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2025-01-01' } });
    await showPreview();

    expect(await screen.findByText('Pick at most 366 days.')).toBeVisible();
    expect(f.all.filter((call) => call.url.includes('/days'))).toEqual([]);
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('reads each habit once when Show preview is pressed twice', async () => {
    await open([medication]);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Show preview' }));
    (await f.next('GET', daysUrl(medication.id))).respond(200, []);
    await screen.findByRole('article');

    expect(f.all.filter((call) => call.url.includes('/days'))).toHaveLength(1);
  });

  it('hides the summary again once the form changes', async () => {
    await open([medication]);
    await showPreview();
    (await f.next('GET', daysUrl(medication.id))).respond(200, []);
    await screen.findByRole('article');

    await userEvent.click(screen.getByRole('radio', { name: 'Last 90 days' }));

    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save as PDF' })).toBeNull();
  });

  it('counts from the day the server says it is when the page was left open overnight', async () => {
    await open([medication]);
    fresh.mockImplementation(async () => ({ ...me, localToday: '2026-11-05' }));

    await showPreview();
    (await f.next('GET', daysUrl(medication.id, { from: '2026-10-07', to: '2026-11-05' }))).respond(
      200,
      [],
    );

    expect(await screen.findByRole('article')).toBeVisible();
  });

  it('says so for a habit that started after the days picked and asks for nothing', async () => {
    await open([{ ...medication, startDate: '2026-11-10' }]);

    await showPreview();

    expect(await screen.findByText("This habit hadn't started in these days.")).toBeVisible();
    expect(f.all.some((call) => call.url.includes('/days'))).toBe(false);
  });

  it('prints with the generic title, keeps the title line and habit names out of it, and restores the page title', async () => {
    document.title = 'Export as PDF · Ember';
    const printed: string[] = [];
    vi.stubGlobal('print', () => printed.push(document.title));
    await open([medication]);
    await userEvent.type(screen.getByLabelText(/Title line/), 'For my appointment');

    await showPreview();
    (await f.next('GET', daysUrl(medication.id))).respond(200, []);
    expect(await screen.findByRole('heading', { name: 'For my appointment' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Save as PDF' }));

    expect(printed).toEqual(['Ember export 2026-10-06 to 2026-11-04']);
    window.dispatchEvent(new Event('afterprint'));
    expect(document.title).toBe('Export as PDF · Ember');
  });

  it('sends only GET requests and puts nothing in the address or storage', async () => {
    const before = JSON.stringify({ ...localStorage });
    await open([medication, letGoHabit]);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Coffee' }));
    await showPreview();
    (await f.next('GET', daysUrl(medication.id))).respond(200, []);
    (await f.next('GET', slipsUrl(letGoHabit.id))).respond(200, []);
    await screen.findByRole('article');

    expect(f.all.map((call) => call.method)).toEqual(['GET', 'GET', 'GET']);
    expect(JSON.stringify({ ...localStorage })).toBe(before);
    expect(window.location.search).toBe('');
  });

  it('shows the page and the summary in German with right-to-left names isolated', async () => {
    await inGerman();
    await open([{ ...medication, name: 'دواء' }]);

    expect(screen.getByRole('heading', { name: 'Als PDF exportieren' })).toBeVisible();
    await showPreview();
    (await f.next('GET', daysUrl(medication.id))).respond(200, [entry('2026-11-02')]);

    const report = await screen.findByRole('article');
    expect(within(report).getByText('Erledigt an 1 von 29 geplanten Tagen')).toBeVisible();
    expect(within(report).getByText('Selbst erfasst in Ember. Keine Krankenakte.')).toBeVisible();
    expect(report.querySelector('bdi')?.textContent).toBe('دواء');
    expect(screen.getByRole('button', { name: 'Als PDF speichern' })).toBeVisible();
  });
});
