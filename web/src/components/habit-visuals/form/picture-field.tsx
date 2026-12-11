import {
  CircleAlert,
  Flame,
  Footprints,
  GlassWater,
  LibraryBig,
  type LucideIcon,
  Pill,
} from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormField } from '@/components/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { matchPicture } from '@/lib/habit-visuals/keywords';
import { portionRanges } from '@/lib/local/picture-rules';
import type { HabitPicture, PortionUnit, UnitSystem } from '@/lib/models';
import { isPeriodic } from '@/lib/periods';
import { cn } from '@/lib/utils';
import { PillSlotsField } from './pill-slots-field';
import {
  choosePicture,
  chooseUnit,
  goalSummary,
  goalSymbol,
  habitGoalError,
  habitPictureError,
  type PictureFieldState,
  pillSlotRows,
  type TypedUnit,
  typedUnit,
  typeGoal,
  typePortion,
  unitSymbol,
} from './picture-form';

const icons: Record<HabitPicture, LucideIcon> = {
  bottle: GlassWater,
  pills: Pill,
  kindling: Flame,
  shelf: LibraryBig,
  trail: Footprints,
};

const unitNames = {
  ml: 'habitVisuals.form.unitName.ml',
  'fl oz': 'habitVisuals.form.unitName.flOz',
  m: 'habitVisuals.form.unitName.m',
  km: 'habitVisuals.form.unitName.km',
  mi: 'habitVisuals.form.unitName.mi',
  min: 'habitVisuals.form.unitName.min',
  pages: 'habitVisuals.form.unitName.pages',
} as const satisfies Record<TypedUnit, string>;

export interface PictureFieldProps<T extends PictureFieldState> {
  /** The habit form; read for the name, the picture fields, frequency and times per day. */
  value: T & { kind: string; name: string };
  /** Called with the whole form; a bottle goal or portion change also sets `timesPerDay`. */
  onChange: (value: T & { kind: string; name: string }) => void;
  units: UnitSystem;
  /** Show the client messages (after a submit). */
  touched: boolean;
  /** Server field messages; a client message wins. */
  errors?: Record<string, string>;
  /** New habit: choosing the bottle at once a day starts from a 2 L goal (see `choosePicture`). */
  startGoal?: boolean;
  /** False hides the pill box slot times, where reminders can't go out. */
  showTimes?: boolean;
}

/**
 * The picture on Today for a build habit, as one switch row: the habit's picture if it has one, else the picture its
 * name matches (see `matchPicture`), else nothing at all. Off is plain (the default). While off the row follows the
 * name, except that a picture just switched off stays until the name changes. When on, what one tap counts as
 * (bottle, shelf and trail) in the display unit follows, and for a daily or weekday bottle the daily goal that sets
 * times per day, with the taps and the real total under it. The pill box gets its slots with their times, names and
 * notes. The switch carries `data-picture-switch="<picture>"`. Its caption says what a tap on Today does: one check-in,
 * or for a pill box with several check-ins a day, the next slot.
 */
export function PictureField<T extends PictureFieldState>({
  value,
  onChange,
  units,
  touched,
  errors = {},
  startGoal = false,
  showTimes = true,
}: PictureFieldProps<T>) {
  const { t } = useTranslation();
  const id = useId();
  const [portionLeft, setPortionLeft] = useState(false);
  const [goalLeft, setGoalLeft] = useState(false);
  const [switchedOff, setSwitchedOff] = useState<{ picture: HabitPicture; name: string } | null>(
    null,
  );
  const switchId = `${id}-switch`;
  const hintId = `${id}-hint`;
  const pictureError = errors['picture'] ?? null;
  const portionError =
    (touched || portionLeft ? habitPictureError(value, units) : null) ??
    errors['portionAmount'] ??
    errors['portionUnit'] ??
    null;
  const goalError = touched || goalLeft ? habitGoalError(value, units) : null;
  const summary = goalSummary(value, units);
  const unitChoices = value.picture ? portionRanges[value.picture].map((range) => range.unit) : [];
  const portionUnit = value.picture ? value.portionUnit : null;
  const shownUnit = portionUnit ? typedUnit(portionUnit, units) : null;
  const decimal = shownUnit === 'fl oz' || shownUnit === 'km' || shownUnit === 'mi';
  const picture =
    value.picture ??
    (switchedOff?.name === value.name ? switchedOff.picture : matchPicture(value.name));
  if (!picture) return null;
  const Icon = icons[picture];
  const slots = picture === 'pills' ? pillSlotRows(value).length : 1;
  const hint =
    slots === 1
      ? t('habitVisuals.form.hint')
      : value.picture
        ? t('habitVisuals.form.hintPillsOn')
        : t('habitVisuals.form.hintPills', { slots });

  const toggle = (on: boolean): void => {
    setSwitchedOff(on ? null : { picture, name: value.name });
    onChange(choosePicture(value, on ? picture : null, units, startGoal));
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div className="flex min-h-[44px] items-center gap-3">
          <Icon aria-hidden className="size-[1.25rem] shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Label htmlFor={switchId}>{t(`habitVisuals.form.show.${picture}`)}</Label>
            <p id={hintId} className="text-[0.875rem] text-muted-foreground">
              {hint}
            </p>
          </div>
          <Switch
            id={switchId}
            data-picture-switch={picture}
            aria-describedby={cn(hintId, pictureError && `${id}-error`)}
            checked={value.picture !== null}
            onCheckedChange={toggle}
          />
        </div>
        {pictureError && (
          <p
            id={`${id}-error`}
            role="alert"
            className="flex items-start gap-2 text-[0.875rem] text-destructive"
          >
            <CircleAlert aria-hidden className="mt-[0.125rem] size-[1.125rem] shrink-0" />
            <span>{pictureError}</span>
          </p>
        )}
      </div>

      {value.picture === 'pills' && (
        <PillSlotsField
          value={value}
          onChange={onChange}
          showTimes={showTimes}
          error={errors['pillSlots'] ?? errors['reminderTimes'] ?? errors['reminderTime']}
        />
      )}

      {value.picture === 'bottle' && !isPeriodic(value.frequency) && (
        <FormField label={t('habitVisuals.form.goal')} error={goalError}>
          {(field) => (
            <>
              <div className="flex items-center gap-3">
                <Input
                  {...field}
                  aria-describedby={
                    cn(
                      field['aria-describedby'],
                      `${field.id}-unit`,
                      summary && `${field.id}-taps`,
                    ) || undefined
                  }
                  inputMode="decimal"
                  autoComplete="off"
                  maxLength={6}
                  className="max-w-[8rem]"
                  value={value.goal}
                  onChange={(event) => onChange(typeGoal(value, event.target.value, units))}
                  onBlur={() => setGoalLeft(true)}
                />
                <span id={`${field.id}-unit`}>{goalSymbol(units)}</span>
              </div>
              {summary && (
                <p
                  id={`${field.id}-taps`}
                  aria-live="polite"
                  className="text-[0.875rem] text-muted-foreground"
                >
                  {summary.text}
                </p>
              )}
            </>
          )}
        </FormField>
      )}

      {portionUnit && shownUnit && (
        <FormField label={t('habitVisuals.form.portion')} error={portionError}>
          {(field) => (
            <div className="flex flex-wrap items-center gap-3">
              <Input
                {...field}
                aria-describedby={
                  cn(field['aria-describedby'], unitChoices.length === 1 && `${field.id}-unit`) ||
                  undefined
                }
                inputMode={decimal ? 'decimal' : 'numeric'}
                autoComplete="off"
                maxLength={6}
                className="max-w-[8rem]"
                value={value.portion}
                onChange={(event) => onChange(typePortion(value, event.target.value, units))}
                onBlur={() => setPortionLeft(true)}
              />
              {unitChoices.length > 1 ? (
                <NativeSelect
                  aria-label={t('habitVisuals.form.unitLabel')}
                  className="max-w-[12rem]"
                  value={portionUnit}
                  onChange={(event) =>
                    onChange(chooseUnit(value, event.target.value as PortionUnit, units))
                  }
                >
                  {unitChoices.map((unit) => (
                    <option key={unit} value={unit}>
                      {t(unitNames[typedUnit(unit, units)])}
                    </option>
                  ))}
                </NativeSelect>
              ) : (
                <span id={`${field.id}-unit`}>{unitSymbol(shownUnit)}</span>
              )}
            </div>
          )}
        </FormField>
      )}
    </div>
  );
}
