import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsRow } from '@/components/settings/settings-row';
import { useSettingsStatus } from '@/components/settings/settings-status';
import { Notice } from '@/components/ui/notice';
import { Switch } from '@/components/ui/switch';
import { weeklyCheerOn } from '@/lib/native/weekly-cheer';
import { useStore } from '@/lib/store';

/** Asks for the notification permission when Android has not been asked yet; true when notifications may show. */
async function notificationsAllowed(): Promise<boolean> {
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  const { display } = await LocalNotifications.checkPermissions();
  if (display === 'prompt' || display === 'prompt-with-rationale')
    return (await LocalNotifications.requestPermissions()).display === 'granted';
  return display === 'granted';
}

/**
 * The phone's weekly cheer (Android app only, this device): turning it on asks for the notification permission and
 * stays off, with a notice, when notifications are off.
 */
export function WeeklyCheerRow() {
  const { t } = useTranslation();
  const { markSaved, savedStatus } = useSettingsStatus();
  const on = useStore(weeklyCheerOn);
  const [notificationsOff, setNotificationsOff] = useState(false);

  const change = async (value: boolean) => {
    if (value && !(await notificationsAllowed().catch(() => false))) {
      setNotificationsOff(true);
      return;
    }
    setNotificationsOff(false);
    weeklyCheerOn.set(value);
    markSaved('weeklyCheer');
  };

  return (
    <SettingsRow
      id="weekly-cheer"
      controlId="weekly-cheer-on"
      label={t('settings.weeklyCheer.label')}
      hint={t('settings.weeklyCheer.hint')}
      device
      control={(field) => (
        <Switch {...field} checked={on} onCheckedChange={(value) => void change(value)} />
      )}
    >
      {savedStatus('weeklyCheer')}
      {notificationsOff && (
        <Notice tone="info">
          <p>{t('settings.phone.notificationsOff')}</p>
        </Notice>
      )}
    </SettingsRow>
  );
}
