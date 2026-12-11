import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { t } from '@/lib/i18n';
import { formatDate } from '@/lib/local-date';
import type { HabitNote } from '@/lib/models';
import type {
  DailyReport,
  DayRow,
  HabitReport,
  LetGoReport,
  PeriodReport,
  WeeklyReport,
} from '@/lib/pdf-export/build';
import type { ExportDetail } from './form';

const rowDate: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};
const longDate: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };
const cell = 'border-b px-2 py-1 text-left align-top';

function Summary({ items }: { items: (string | false)[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 break-inside-avoid">
      {items.filter(Boolean).map((item) => (
        <li key={item as string}>{item}</li>
      ))}
    </ul>
  );
}

function Table({
  caption,
  head,
  children,
}: {
  caption: string;
  head: [string, string];
  children: ReactNode;
}) {
  return (
    <table className="w-full border-collapse text-[0.9375rem]">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className={`${cell} border-paper-muted font-semibold`}>
            {head[0]}
          </th>
          <th scope="col" className={`${cell} border-paper-muted font-semibold`}>
            {head[1]}
          </th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const dayKinds = {
  low: 'pdfExport.cell.day.low',
  paused: 'pdfExport.cell.day.paused',
  rest: 'pdfExport.cell.day.rest',
} as const;

/** One table cell: what the day was, and on a low, paused or rest day that the check-in came on it. */
function dayWords(row: DayRow, timesPerDay: number): string {
  const words =
    row.outcome === 'partial'
      ? t('calendar.partialCount', { count: row.count, total: timesPerDay })
      : t(`pdfExport.cell.${row.outcome}`);
  const taken = row.outcome === 'done' || row.outcome === 'partial';
  return taken && row.kind !== 'planned'
    ? t('pdfExport.cell.withDay', { words, day: t(dayKinds[row.kind]) })
    : words;
}

function Daily({ report, detail }: { report: DailyReport; detail: ExportDetail }) {
  const { t } = useTranslation();
  const { counts } = report;
  return (
    <>
      <Summary
        items={[
          counts.planned > 0
            ? t('pdfExport.daily.done', { done: counts.done, planned: counts.planned })
            : t('pdfExport.daily.noPlanned'),
          counts.partial > 0 && t('pdfExport.daily.partial', { count: counts.partial }),
          counts.skipped > 0 && t('pdfExport.daily.skipped', { count: counts.skipped }),
          counts.notLogged > 0 && t('pdfExport.daily.notLogged', { count: counts.notLogged }),
          counts.lowDays > 0 && t('pdfExport.daily.low', { count: counts.lowDays }),
          counts.paused > 0 && t('pdfExport.daily.paused', { count: counts.paused }),
          counts.rest > 0 && t('pdfExport.daily.rest', { count: counts.rest }),
          counts.checkedInElsewhere > 0 &&
            t('pdfExport.daily.elsewhere', { count: counts.checkedInElsewhere }),
        ]}
      />
      {detail === 'table' && report.rows.length > 0 && (
        <Table
          caption={t('pdfExport.table.caption', { name: report.name })}
          head={[t('pdfExport.table.date'), t('pdfExport.table.status')]}
        >
          {report.rows.map((row) => (
            <tr key={row.date} className="break-inside-avoid">
              <td className={`${cell} border-paper-line`}>{formatDate(row.date, rowDate)}</td>
              <td className={`${cell} border-paper-line`}>{dayWords(row, report.timesPerDay)}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Weekly({ report, detail }: { report: WeeklyReport; detail: ExportDetail }) {
  const { t } = useTranslation();
  const cutOff = report.weeks.some((week) => week.status === 'part' || week.status === 'paused');
  return (
    <>
      <Summary
        items={[
          report.weeksCounted > 0
            ? t('pdfExport.weekly.met', {
                target: report.target,
                met: report.weeksMet,
                counted: report.weeksCounted,
              })
            : t('pdfExport.weekly.noWeeks'),
          t('pdfExport.weekly.checkIns', { count: report.checkIns }),
          cutOff && t('pdfExport.weekly.part'),
        ]}
      />
      {detail === 'table' && report.weeks.length > 0 && (
        <Table
          caption={t('pdfExport.table.caption', { name: report.name })}
          head={[t('pdfExport.table.date'), t('pdfExport.table.status')]}
        >
          {report.weeks.map((week) => (
            <tr key={week.from} className="break-inside-avoid">
              <td className={`${cell} border-paper-line`}>
                {t('pdfExport.weekly.week', { date: formatDate(week.from, rowDate) })}
              </td>
              <td className={`${cell} border-paper-line`}>
                {t('pdfExport.weekly.row', { count: week.checkIns, target: report.target })},{' '}
                {t(`pdfExport.weekly.status.${week.status}`)}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function Period({ report, detail }: { report: PeriodReport; detail: ExportDetail }) {
  const { t } = useTranslation();
  const weeks = report.periodWeeks;
  const cutOff = report.periods.some((row) => row.status === 'part' || row.status === 'paused');
  return (
    <>
      <Summary
        items={[
          report.periodsCounted > 0
            ? weeks
              ? t('pdfExport.period.metWeeks', {
                  met: report.periodsMet,
                  counted: report.periodsCounted,
                  weeks,
                })
              : t('pdfExport.period.metMonths', {
                  met: report.periodsMet,
                  counted: report.periodsCounted,
                })
            : weeks
              ? t('pdfExport.period.noWeeks', { weeks })
              : t('pdfExport.period.noMonths'),
          t('pdfExport.weekly.checkIns', { count: report.checkIns }),
          cutOff && t('pdfExport.period.part'),
        ]}
      />
      {detail === 'table' && report.periods.length > 0 && (
        <Table
          caption={t('pdfExport.table.caption', { name: report.name })}
          head={[t('pdfExport.table.date'), t('pdfExport.table.status')]}
        >
          {report.periods.map((row) => (
            <tr key={row.from} className="break-inside-avoid">
              <td className={`${cell} border-paper-line`}>
                {weeks
                  ? t('pdfExport.period.range', {
                      from: formatDate(row.from, rowDate),
                      to: formatDate(row.to, rowDate),
                    })
                  : formatDate(row.from, { month: 'long', year: 'numeric' })}
              </td>
              <td className={`${cell} border-paper-line`}>
                {t('pdfExport.period.row', { count: row.checkIns })},{' '}
                {t(`pdfExport.period.status.${row.status}`)}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

function LetGo({ report, detail }: { report: LetGoReport; detail: ExportDetail }) {
  const { t } = useTranslation();
  return (
    <>
      <Summary
        items={[
          t('pdfExport.letGo.free', { free: report.free, total: report.free + report.slipDays }),
          report.slipDays > 0 && t('pdfExport.letGo.slipDays', { count: report.slipDays }),
          report.paused > 0 && t('pdfExport.letGo.paused', { count: report.paused }),
        ]}
      />
      {detail === 'table' && report.slipDates.length > 0 && (
        <p className="break-inside-avoid">
          {t('pdfExport.letGo.slipDates')}:{' '}
          {report.slipDates.map((date) => formatDate(date, rowDate)).join('; ')}
        </p>
      )}
    </>
  );
}

function HabitSection({
  report,
  notes,
  detail,
}: {
  report: HabitReport;
  notes: readonly HabitNote[];
  detail: ExportDetail;
}) {
  const { t } = useTranslation();
  const heading = `pdf-habit-${report.habitId}`;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h3 id={heading} className="text-[1.25rem] break-after-avoid [overflow-wrap:anywhere]">
        <bdi>{report.name}</bdi>
      </h3>
      {!report.span && <p>{t('pdfExport.report.noDays')}</p>}
      {report.span && report.kind === 'daily' && <Daily report={report} detail={detail} />}
      {report.span && report.kind === 'weekly' && <Weekly report={report} detail={detail} />}
      {report.span && report.kind === 'period' && <Period report={report} detail={detail} />}
      {report.span && report.kind === 'letGo' && <LetGo report={report} detail={detail} />}
      {notes.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 className="font-semibold break-after-avoid">{t('pdfExport.report.notes')}</h4>
          <ul className="flex flex-col gap-1">
            {notes.map((note) => (
              <li key={note.date} className="break-inside-avoid">
                <span className="font-medium">{formatDate(note.date, rowDate)}:</span>{' '}
                <span dir="auto" className="whitespace-pre-line [overflow-wrap:anywhere]">
                  {note.text}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * The summary as a white sheet in every theme, which is also what prints: a heading (the title line when given), the
 * period and the day it was made, each habit's counts and, by choice, a day-by-day table and its notes, then how the
 * counts are read and the disclaimer. Habit names and notes are the only personal words in it.
 */
export function Report({
  reports,
  notes,
  detail,
  line,
  from,
  to,
  madeOn,
}: {
  reports: readonly HabitReport[];
  notes: ReadonlyMap<string, readonly HabitNote[]>;
  detail: ExportDetail;
  line: string;
  from: string;
  to: string;
  madeOn: string;
}) {
  const { t } = useTranslation();
  return (
    <article
      id="pdf-report"
      aria-labelledby="pdf-report-heading"
      className="flex flex-col gap-6 rounded-xl border border-paper-line bg-paper p-5 text-paper-foreground shadow-card print:rounded-none print:border-0 print:p-0 print:text-[11pt] print:shadow-none md:p-8"
    >
      <header className="flex flex-col gap-1">
        <h2 id="pdf-report-heading" className="text-[1.5rem] [overflow-wrap:anywhere]">
          {line.trim() || t('pdfExport.report.heading')}
        </h2>
        <p>
          {t('pdfExport.report.period', {
            from: formatDate(from, longDate),
            to: formatDate(to, longDate),
          })}
        </p>
        <p className="text-paper-muted">
          {t('pdfExport.report.created', { date: formatDate(madeOn, longDate) })}
        </p>
      </header>
      {reports.map((report) => (
        <HabitSection
          key={report.habitId}
          report={report}
          notes={notes.get(report.habitId) ?? []}
          detail={detail}
        />
      ))}
      <p className="text-[0.875rem] text-paper-muted break-inside-avoid">
        {t('pdfExport.report.reading')}
      </p>
      <footer className="border-t border-paper-line pt-3 text-[0.875rem] text-paper-muted">
        {t('pdfExport.report.footer')}
      </footer>
    </article>
  );
}
