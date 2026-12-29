import { useTranslation } from 'react-i18next';
import { SettingsRow } from '@/components/settings/settings-row';
import { useSettingsStatus } from '@/components/settings/settings-status';
import { NativeSelect } from '@/components/ui/select';
import { formatTime } from '@/lib/local-date';
import { maxDayEndHour } from '@/lib/models';

const hours = Array.from({ length: maxDayEndHour + 1 }, (_, hour) => hour);

/** The hour after midnight until which everything still counts for the day before; midnight unless chosen. */
export function DayEndRow({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const { t } = useTranslation();
  const { outcome, savedStatus } = useSettingsStatus();

  return (
    <SettingsRow
      id="day-end"
      controlId="day-end-hour"
      label={t('settings.card.dayEnd')}
      hint={t('settings.dayEnd.hint')}
      wide
      control={(field) => (
        <NativeSelect {...field} value={String(value)} onChange={(event) => onChange(Number(event.target.value))}>
          {hours.map((hour) => (
            <option key={hour} value={hour}>
              {hour === 0 ? t('settings.dayEnd.midnight') : formatTime(`${hour}:00`)}
            </option>
          ))}
        </NativeSelect>
      )}
    >
      {savedStatus('dayEnd')}
      {outcome('dayEnd')}
    </SettingsRow>
  );
}
