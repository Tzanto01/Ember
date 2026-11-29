import { useTranslation } from 'react-i18next';
import { SettingsRow } from '@/components/settings/settings-row';
import { useSettingsStatus } from '@/components/settings/settings-status';
import { Switch } from '@/components/ui/switch';

/** Whether the linked Discord account gets the Sunday weekly summary DM. */
export function WeeklySummaryRow({
  checked,
  onCheckedChange,
}: {
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const { outcome, savedStatus } = useSettingsStatus();

  return (
    <SettingsRow
      id="weekly-summary"
      controlId="discord-weekly-summary"
      label={t('settings.weeklySummary.label')}
      hint={t('settings.weeklySummary.hint')}
      control={(field) => <Switch {...field} checked={checked} onCheckedChange={onCheckedChange} />}
    >
      {savedStatus('weeklySummary')}
      {outcome('weeklySummary')}
    </SettingsRow>
  );
}
