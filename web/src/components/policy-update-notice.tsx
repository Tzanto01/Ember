import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import legalStamps from '@/lib/legal-stamps.json';
import { dismissedNotices, dismissNotice } from '@/lib/notices';
import { auth, localMode } from '@/lib/services';
import { useStore } from '@/lib/store';

/** The dismissed-notice id of the privacy policy with this `**Stand:**` date, so every new Stand shows the notice once. */
export function policyNoticeId(stand: string): string {
  return `privacy-policy:${stand}`;
}

/** {@link policyNoticeId} of the policy this build serves. */
export const currentPolicyNoticeId = policyNoticeId(legalStamps['datenschutzerklaerung.md'].stand);

/**
 * "We updated the privacy policy" for a signed-in account (never in no-account mode) whose consent is current, until "Okay" hides it on this
 * device for the policy's current Stand. Agreeing on the consent page marks it seen, so a fresh consent skips it.
 * Asks for nothing: the consent step stays tied to the server's consent policy version.
 */
export function PolicyUpdateNotice() {
  const { t } = useTranslation();
  const account = useStore(localMode.mode) === 'account';
  const consent = useStore(auth.me)?.consent;
  const seen = useStore(dismissedNotices).includes(currentPolicyNoticeId);
  if (!account || seen || !consent?.given || consent.policyVersion !== consent.currentPolicyVersion)
    return null;

  function okay(): void {
    flushSync(() => dismissNotice(currentPolicyNoticeId));
    document.querySelector<HTMLElement>('#main h1')?.focus();
  }

  return (
    <Notice tone="info">
      <p>{t('policyUpdate.text')}</p>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="secondary">
          <Link to="/legal/privacy">{t('policyUpdate.read')}</Link>
        </Button>
        <Button type="button" variant="ghost" onClick={okay}>
          {t('shell.okay')}
        </Button>
      </div>
    </Notice>
  );
}
