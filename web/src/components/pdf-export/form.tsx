import { type ReactNode, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { BusyButton } from '@/components/auth/busy-button';
import { FormField } from '@/components/form-field';
import { cardVariants } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { type AnyHabit, isLetGo, type LocalDateString } from '@/lib/models';
import type { RangeChoice, RangeProblem } from '@/lib/pdf-export/build';

export type ExportDetail = 'summary' | 'table';

/** What the user picked for one export. Nothing of it is kept beyond the page. */
export interface ExportForm {
  habitIds: readonly string[];
  range: RangeChoice;
  detail: ExportDetail;
  notes: boolean;
  /** An optional title line for the top of the summary, at most {@link maxTitleLine} characters. */
  line: string;
}

export const maxTitleLine = 80;

/** Every build habit picked, the last 30 days, the summary only, no notes. */
export function defaultForm(habits: readonly AnyHabit[]): ExportForm {
  return {
    habitIds: habits.filter((habit) => !isLetGo(habit)).map((habit) => habit.id),
    range: { preset: 'last30' },
    detail: 'summary',
    notes: false,
    line: '',
  };
}

const presets = ['last30', 'last90', 'custom'] as const;
const optionClass = 'flex min-h-[44px] items-center gap-3 font-normal';

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className={cardVariants()}>
      <legend className="mb-2 font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

/** The choices of one export: habits, days, detail, notes and a title line, then "Show preview". */
export function ExportFormFields({
  habits,
  form,
  today,
  problem,
  notesChoice,
  busy,
  onChange,
  onSubmit,
}: {
  habits: readonly AnyHabit[];
  form: ExportForm;
  today: LocalDateString;
  /** What is wrong with the custom range, when it is time to say so. */
  problem: RangeProblem | null;
  /** `locked` shows the notes switch off and disabled with a hint, `hidden` leaves it out. */
  notesChoice: 'shown' | 'locked' | 'hidden';
  busy: boolean;
  onChange: (form: ExportForm) => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const picked = new Set(form.habitIds);
  const custom = form.range.preset === 'custom' ? form.range : null;

  function toggle(habitId: string, on: boolean) {
    const next = new Set(picked);
    if (on) next.add(habitId);
    else next.delete(habitId);
    onChange({
      ...form,
      habitIds: habits.filter((habit) => next.has(habit.id)).map((habit) => habit.id),
    });
  }

  function setCustom(patch: Partial<{ from: string; to: string }>) {
    if (custom) onChange({ ...form, range: { ...custom, ...patch } });
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-6 print:hidden"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Group legend={t('pdfExport.habits.legend')}>
        <div className="flex flex-col">
          {habits.map((habit) => (
            <div key={habit.id} className={optionClass}>
              <Checkbox
                id={`${id}-habit-${habit.id}`}
                checked={picked.has(habit.id)}
                onCheckedChange={(value) => toggle(habit.id, value === true)}
              />
              <Label
                htmlFor={`${id}-habit-${habit.id}`}
                className="font-normal [overflow-wrap:anywhere]"
              >
                <bdi>{habit.name}</bdi>
              </Label>
            </div>
          ))}
        </div>
        {habits.some(isLetGo) && (
          <p className="text-[0.875rem] text-muted-foreground">{t('pdfExport.habits.letGo')}</p>
        )}
        {form.habitIds.length === 0 && (
          <p role="alert" className="text-[0.875rem] text-destructive">
            {t('pdfExport.habits.none')}
          </p>
        )}
      </Group>

      <Group legend={t('pdfExport.range.legend')}>
        <RadioGroup
          aria-label={t('pdfExport.range.legend')}
          value={form.range.preset}
          onValueChange={(preset) =>
            onChange({
              ...form,
              range:
                preset === 'custom'
                  ? { preset, from: '', to: today }
                  : { preset: preset as 'last30' | 'last90' },
            })
          }
        >
          {presets.map((preset) => (
            <Label key={preset} htmlFor={`${id}-range-${preset}`} className={optionClass}>
              <RadioGroupItem id={`${id}-range-${preset}`} value={preset} />
              {t(`pdfExport.range.${preset}`)}
            </Label>
          ))}
        </RadioGroup>
        {custom && (
          <div className="flex flex-col gap-3 sm:flex-row">
            <FormField
              label={t('pdfExport.range.from')}
              error={problem === 'missing' && !custom.from ? t('pdfExport.range.missing') : null}
            >
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  max={today}
                  value={custom.from}
                  onChange={(event) => setCustom({ from: event.target.value })}
                />
              )}
            </FormField>
            <FormField
              label={t('pdfExport.range.to')}
              error={
                problem && !(problem === 'missing' && !custom.from)
                  ? t(`pdfExport.range.${problem}`)
                  : null
              }
            >
              {(field) => (
                <Input
                  {...field}
                  type="date"
                  max={today}
                  value={custom.to}
                  onChange={(event) => setCustom({ to: event.target.value })}
                />
              )}
            </FormField>
          </div>
        )}
      </Group>

      <Group legend={t('pdfExport.detail.legend')}>
        <RadioGroup
          aria-label={t('pdfExport.detail.legend')}
          value={form.detail}
          onValueChange={(detail) => onChange({ ...form, detail: detail as ExportDetail })}
        >
          {(['summary', 'table'] as const).map((detail) => (
            <Label key={detail} htmlFor={`${id}-detail-${detail}`} className={optionClass}>
              <RadioGroupItem id={`${id}-detail-${detail}`} value={detail} />
              {t(`pdfExport.detail.${detail}`)}
            </Label>
          ))}
        </RadioGroup>
      </Group>

      <div className={cardVariants()}>
        {notesChoice !== 'hidden' && (
          <div className="flex items-start gap-3">
            <div className="flex min-h-[44px] items-center">
              <Switch
                id={`${id}-notes`}
                checked={form.notes && notesChoice === 'shown'}
                disabled={notesChoice === 'locked'}
                aria-describedby={`${id}-notes-hint`}
                onCheckedChange={(notes) => onChange({ ...form, notes })}
              />
            </div>
            <div className="flex flex-col pt-[10px]">
              <Label htmlFor={`${id}-notes`} className="font-normal">
                {t('pdfExport.notes.label')}
              </Label>
              <p id={`${id}-notes-hint`} className="text-[0.875rem] text-muted-foreground">
                {notesChoice === 'locked' ? t('pdfExport.notes.locked') : t('pdfExport.notes.hint')}
              </p>
            </div>
          </div>
        )}
        <FormField label={t('pdfExport.line.label')} hint={t('pdfExport.line.hint')} optional>
          {(field) => (
            <Input
              {...field}
              maxLength={maxTitleLine}
              value={form.line}
              onChange={(event) => onChange({ ...form, line: event.target.value })}
            />
          )}
        </FormField>
      </div>

      <BusyButton
        type="submit"
        busy={busy}
        busyLabel={t('pdfExport.building')}
        className="self-start"
        aria-disabled={form.habitIds.length === 0 || undefined}
      >
        {t('pdfExport.preview')}
      </BusyButton>
    </form>
  );
}
