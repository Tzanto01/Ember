import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PeriodReport } from '@/lib/pdf-export/build';
import { Report } from './report';

const span = { from: '2026-08-15', to: '2026-11-30' };

function show(report: PeriodReport) {
  render(
    <Report
      reports={[report]}
      notes={new Map()}
      detail="table"
      line=""
      from={span.from}
      to={span.to}
      madeOn="2026-12-01"
    />,
  );
}

describe('Report of a period habit', () => {
  it('counts the full months met and lists each month with its check-ins', () => {
    show({
      kind: 'period',
      habitId: 'h1',
      name: 'Water plants',
      span,
      frequency: 'monthly',
      periodWeeks: null,
      periodsCounted: 3,
      periodsMet: 2,
      checkIns: 4,
      periods: [
        { from: '2026-08-01', to: '2026-08-31', checkIns: 1, status: 'part' },
        { from: '2026-09-01', to: '2026-09-30', checkIns: 2, status: 'met' },
        { from: '2026-10-01', to: '2026-10-31', checkIns: 0, status: 'notMet' },
        { from: '2026-11-01', to: '2026-11-30', checkIns: 1, status: 'met' },
      ],
    });

    expect(screen.getByText('Done in 2 of 3 full months')).toBeInTheDocument();
    expect(screen.getByText('4 check-ins in total')).toBeInTheDocument();
    expect(screen.getByText(/Periods cut off by the first or last day/)).toBeInTheDocument();
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      'August 20261 check-in, Part period',
      'September 20262 check-ins, Done',
      'October 20260 check-ins, Not done',
      'November 20261 check-in, Done',
    ]);
  });

  it('names the weeks of an every-few-weeks habit, also before a full period', () => {
    show({
      kind: 'period',
      habitId: 'h2',
      name: 'Clean the fridge',
      span: { from: '2026-11-20', to: '2026-11-30' },
      frequency: 'weekly',
      periodWeeks: 3,
      periodsCounted: 0,
      periodsMet: 0,
      checkIns: 0,
      periods: [{ from: '2026-11-16', to: '2026-12-06', checkIns: 0, status: 'part' }],
    });

    expect(screen.getByText('No full period of 3 weeks in these days yet')).toBeInTheDocument();
    expect(
      within(screen.getByRole('table')).getByText(
        /Mon, Nov 16, 2026 to Sun, Dec 6, 2026|Mon, 16 Nov 2026 to Sun, 6 Dec 2026/,
      ),
    ).toBeInTheDocument();
  });
});
