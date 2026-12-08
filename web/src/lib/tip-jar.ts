import { matchPath } from 'react-router';
import { env } from './env';

/** Nico's tip page. */
export const tipJarUrl = 'https://ko-fi.com/nicowoellnitz';

/**
 * Whether this build may link {@link tipJarUrl}: the web only. Neither Android build links it: the app stays free of the
 * tip, and Google Play forbids leading users to a payment outside Play billing.
 */
export const tipJarAllowed = (): boolean => !env.native;

const quietPaths = [
  '/help',
  '/settings/help',
  '/moment',
  '/moments',
  '/delete-account',
  '/consent',
];

/** Whether `pathname` never shows the tip link: crisis lines, the moment flow, the consent question and account deletion. */
export const isTipFree = (pathname: string): boolean =>
  quietPaths.some((path) => matchPath(path, pathname) !== null);
