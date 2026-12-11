import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DayEntry } from '@/lib/models';
import { type FetchMock, mockFetch, uid } from '@/test/test-support';
import { MonthPicker, type MonthPickerProps } from './month-picker';

const habit = { id: uid(1), startDate: '2025-11-20' };

const done = (date: string): DayEntry => ({
  date,
  state: 'done',
  completed: true,
  count: 1,
  skipped: false,
});

function renderPicker(props: Partial<MonthPickerProps> = {}) {
  const onPick = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MonthPicker
        title="March 2026"
        month="2026-03-01"
        habit={habit}
        today="2026-11-04"
        onPick={onPick}
        {...props}
      />
    </QueryClientProvider>,
  );
  return onPick;
}

async function answerYear(f: FetchMock, from: string, to: string, days: DayEntry[] = []) {
  (await f.next('GET', `/api/habits/${uid(1)}/days?from=${from}&to=${to}`)).respond(200, days);
  (await f.next('GET', `/api/low-days?from=${from}&to=${to}`)).respond(200, []);
}

describe('MonthPicker', () => {
  let f: FetchMock;

  beforeEach(() => {
    f = mockFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is a button named with the shown month that opens the year with focus on that month', async () => {
    renderPicker();
    await userEvent.click(screen.getByRole('button', { name: 'March 2026, pick a month' }));
    await answerYear(f, '2026-01-01', '2026-11-04', [
      done('2026-03-02'),
      done('2026-03-03'),
      done('2026-05-01'),
    ]);

    const dialog = await screen.findByRole('dialog', { name: 'Pick a month' });
    expect(within(dialog).getByText('2026')).toBeInTheDocument();
    expect(await within(dialog).findByText('You showed up on 3 days')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: /^\w+ 2026/ })).toHaveLength(12);
    expect(
      within(dialog).getByRole('button', { name: 'March 2026, showed up on 2 days' }),
    ).toHaveFocus();
  });

  it('names each card with its words and dims months outside the habit', async () => {
    renderPicker({ habit: { id: uid(1), startDate: '2026-03-14' } });
    await userEvent.click(screen.getByRole('button', { name: 'March 2026, pick a month' }));
    await answerYear(f, '2026-03-14', '2026-11-04', [done('2026-03-20')]);

    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByRole('button', { name: 'April 2026, nothing recorded' }),
    ).not.toHaveAttribute('aria-disabled');
    expect(
      within(dialog).getByRole('button', { name: 'January 2026, before this habit started' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).getByRole('button', { name: 'December 2026, not yet' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(
      within(dialog).getByRole('button', { name: 'March 2026, showed up on 1 day' }),
    ).toHaveAttribute('aria-current', 'true');
  });

  it('opens the picked month and closes, but a dimmed month does nothing', async () => {
    const onPick = renderPicker();
    await userEvent.click(screen.getByRole('button', { name: 'March 2026, pick a month' }));
    await answerYear(f, '2026-01-01', '2026-11-04');
    const dialog = await screen.findByRole('dialog');

    await userEvent.click(
      await within(dialog).findByRole('button', { name: 'December 2026, not yet' }),
    );
    expect(onPick).not.toHaveBeenCalled();

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'June 2026, nothing recorded' }),
    );
    expect(onPick).toHaveBeenCalledWith('2026-06-01');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'March 2026, pick a month' })).toHaveFocus();
  });

  it('moves between cards with the arrow, Home and End keys and between years with Page Up and Page Down', async () => {
    renderPicker({ month: '2026-03-01' });
    await userEvent.click(screen.getByRole('button', { name: 'March 2026, pick a month' }));
    await answerYear(f, '2026-01-01', '2026-11-04');
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('button', { name: 'March 2026, nothing recorded' });

    await userEvent.keyboard('{ArrowRight}');
    expect(
      within(dialog).getByRole('button', { name: 'April 2026, nothing recorded' }),
    ).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(within(dialog).getByRole('button', { name: 'December 2026, not yet' })).toHaveFocus();
    await userEvent.keyboard('{Home}{ArrowLeft}');
    expect(
      within(dialog).getByRole('button', { name: 'January 2026, nothing recorded' }),
    ).toHaveFocus();

    await userEvent.keyboard('{PageUp}');
    await answerYear(f, '2025-11-20', '2025-12-31');
    expect(await within(dialog).findByText('2025')).toBeInTheDocument();
    expect(
      await within(dialog).findByRole('button', {
        name: 'January 2025, before this habit started',
      }),
    ).toHaveFocus();
    expect(
      within(dialog).getByRole('button', { name: 'December 2025, nothing recorded' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Previous year' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );

    await userEvent.keyboard('{PageDown}');
    expect(await within(dialog).findByText('2026')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next year' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('says nothing about the days while the year loads or when it fails, and retries', async () => {
    renderPicker();
    await userEvent.click(screen.getByRole('button', { name: 'March 2026, pick a month' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Loading the year…')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'April 2026' })).toBeInTheDocument();

    (await f.next('GET', `/api/habits/${uid(1)}/days?from=2026-01-01&to=2026-11-04`)).respond(
      500,
      {},
    );
    (await f.next('GET', '/api/low-days?from=2026-01-01&to=2026-11-04')).respond(200, []);
    expect(await within(dialog).findByText("This year didn't load")).toBeInTheDocument();
    expect(within(dialog).queryByText('Nothing recorded this year.')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'April 2026' })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    await answerYear(f, '2026-01-01', '2026-11-04', [done('2026-04-02')]);
    expect(
      await within(dialog).findByRole('button', { name: 'April 2026, showed up on 1 day' }),
    ).toBeInTheDocument();
  });

  it('shows day numbers only for a let-go habit and asks for no days', async () => {
    renderPicker({ numbersOnly: true });
    await userEvent.click(screen.getByRole('button', { name: 'March 2026, pick a month' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'March 2026' })).toHaveFocus();
    expect(
      within(dialog).getByRole('button', { name: 'December 2026, not yet' }),
    ).toBeInTheDocument();
    expect(f.all).toEqual([]);
  });
});
