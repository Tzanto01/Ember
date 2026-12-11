import { useQuery } from '@tanstack/react-query';
import { FileDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BackLink } from '@/components/back-link';
import { EmptyState } from '@/components/empty-state';
import { habitsKey, loadHabits } from '@/components/history/habits-query';
import { NotebookIllustration } from '@/components/history/illustrations';
import { useJournal } from '@/components/journal/journal-context';
import { PageHeader } from '@/components/page-header';
import { defaultForm, type ExportForm, ExportFormFields } from '@/components/pdf-export/form';
import { Report } from '@/components/pdf-export/report';
import { loadFreshMe } from '@/components/today/fresh-me';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { type AnyHabit, type HabitNote, type LocalDateString } from '@/lib/models';
import { printPage } from '@/lib/native/print-page';
import {
  buildExport,
  type ExportRange,
  type HabitReport,
  resolveRange,
} from '@/lib/pdf-export/build';
import { loadExport } from '@/lib/pdf-export/load';
import { asApiError, problemToMessage } from '@/lib/problem';
import { auth } from '@/lib/services';
import { useStore } from '@/lib/store';

/** The summary built from one form: what it was built from, so a changed form hides it. */
interface Built {
  form: ExportForm;
  range: ExportRange;
  madeOn: LocalDateString;
  reports: HabitReport[];
  notes: ReadonlyMap<string, readonly HabitNote[]>;
  /** Whether notes were asked for and read; the summary hides again when that no longer matches the form and the journal. */
  withNotes: boolean;
  failed: AnyHabit[];
}

/**
 * `/history/export`: pick habits, days, detail and notes, build the summary on this device and save it as a PDF through
 * the system print dialog. Nothing is stored or sent; the summary lives in this page's state only.
 */
export default function PdfExportPage() {
  const { t } = useTranslation();
  const journal = useJournal();
  const journalState = useStore(journal.state);
  const me = useStore(auth.me);
  const habitsQuery = useQuery({ queryKey: habitsKey, queryFn: loadHabits });
  const habits = habitsQuery.data;
  const defaults = useMemo(() => (habits ? defaultForm(habits) : null), [habits]);
  const [edited, setEdited] = useState<ExportForm | null>(null);
  const form = edited ?? defaults;
  const [attempted, setAttempted] = useState(false);
  const [building, setBuilding] = useState(false);
  const [built, setBuilt] = useState<Built | null>(null);
  const [printFailed, setPrintFailed] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);

  const notesLocked = journalState === 'locked';
  if (built && notesLocked && built.withNotes)
    setBuilt({ ...built, notes: new Map(), withNotes: false });

  const current =
    built && built.form === form && built.withNotes === (form.notes && !notesLocked) ? built : null;
  const shown = current && current.failed.length === 0 ? current : null;
  const failed = current?.failed ?? [];
  const today = me?.localToday ?? null;
  const resolved = form && today ? resolveRange(form.range, today) : null;
  const problem = typeof resolved === 'string' ? resolved : null;
  const shownProblem = problem && (problem !== 'missing' || attempted) ? problem : null;
  const shownRange = shown?.range;

  useEffect(() => {
    if (shownRange) saveButton.current?.focus();
  }, [shownRange]);

  async function showPreview() {
    setAttempted(true);
    if (!habits || !form || busy.current) return;
    busy.current = true;
    setBuilding(true);
    try {
      const chosen = habits.filter((habit) => form.habitIds.includes(habit.id));
      const day = (await loadFreshMe().catch(() => null))?.localToday ?? today;
      const range = day ? resolveRange(form.range, day) : null;
      if (!day || !range || typeof range === 'string' || chosen.length === 0) return;
      setPrintFailed(false);
      const withNotes = form.notes && !notesLocked;
      const loaded = await loadExport(chosen, range, day, withNotes ? journal : null);
      setBuilt({
        form,
        range,
        madeOn: day,
        reports: buildExport(loaded.entries, range, day),
        notes: loaded.notes,
        withNotes,
        failed: loaded.failed,
      });
    } finally {
      busy.current = false;
      setBuilding(false);
    }
  }

  async function save() {
    if (!shown) return;
    setPrintFailed(false);
    try {
      await printPage(t('pdfExport.docTitle', { from: shown.range.from, to: shown.range.to }));
    } catch {
      setPrintFailed(true);
    }
  }

  let content;
  if (!habits || !form || !today) {
    const error =
      habitsQuery.isError && !habitsQuery.isFetching ? asApiError(habitsQuery.error) : null;
    content = error ? (
      !error.handled && (
        <Notice tone="notice" heading={t('history.habitsError')}>
          <p>{problemToMessage(error).message}</p>
          <Button variant="secondary" onClick={() => void habitsQuery.refetch()}>
            {t('history.tryAgain')}
          </Button>
        </Notice>
      )
    ) : (
      <div aria-busy="true" className="flex flex-col gap-6">
        <span role="status" className="sr-only">
          {t('history.loading')}
        </span>
        <Skeleton className="h-[16rem] rounded-xl" />
      </div>
    );
  } else if (habits.length === 0) {
    content = (
      <Card className="items-center">
        <EmptyState
          illustration={<NotebookIllustration />}
          title={t('history.empty.title')}
          action={
            <Button asChild>
              <Link to="/habits/new">{t('history.empty.create')}</Link>
            </Button>
          }
        >
          <p>{t('history.empty.body')}</p>
        </EmptyState>
      </Card>
    );
  } else {
    content = (
      <>
        <ExportFormFields
          habits={habits}
          form={form}
          today={today}
          problem={shownProblem}
          notesLocked={notesLocked}
          busy={building}
          onChange={(next) => setEdited(next)}
          onSubmit={() => {
            if (form.habitIds.length > 0) void showPreview();
            else setAttempted(true);
          }}
        />
        {failed.length > 0 && (
          <Notice tone="notice" heading={t('pdfExport.failed.heading')} className="print:hidden">
            <p>{t('pdfExport.failed.body')}</p>
            <ul className="list-disc pl-5">
              {failed.map((habit) => (
                <li key={habit.id}>
                  <bdi>{habit.name}</bdi>
                </li>
              ))}
            </ul>
            <Button variant="secondary" onClick={() => void showPreview()}>
              {t('history.tryAgain')}
            </Button>
          </Notice>
        )}
        {shown && (
          <>
            <div className="flex flex-col items-start gap-2 print:hidden">
              <Button ref={saveButton} aria-describedby="pdf-save-hint" onClick={() => void save()}>
                <FileDown aria-hidden />
                {t('pdfExport.save')}
              </Button>
              <p id="pdf-save-hint" className="text-[0.875rem] text-muted-foreground">
                {t('pdfExport.saveHint')}
              </p>
              {printFailed && (
                <Notice tone="notice">
                  <p>{t('pdfExport.printFailed')}</p>
                </Notice>
              )}
            </div>
            <Report
              reports={shown.reports}
              notes={shown.notes}
              detail={shown.form.detail}
              line={shown.form.line}
              from={shown.range.from}
              to={shown.range.to}
              madeOn={shown.madeOn}
            />
          </>
        )}
      </>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[48rem] flex-col gap-6 print:max-w-none">
      <div className="print:hidden">
        <BackLink to="/history" label={t('title.history')} name={t('pdfExport.back')} />
      </div>
      <PageHeader
        title={t('pdfExport.title')}
        lede={t('pdfExport.lede')}
        className="print:hidden"
      />
      {content}
    </div>
  );
}
