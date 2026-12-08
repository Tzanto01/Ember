/**
 * Where to get Ember: the Android beta APK and the Discord bot invite. The APK's version, size and SHA-256 come from
 * the published `latest.json` next to it, so a new build needs no change here.
 */
export const downloads = {
  android: {
    apkUrl: '/download/ember-beta.apk',
    manifestUrl: '/download/latest.json',
  },
  discordInvite:
    'https://discord.com/oauth2/authorize?client_id=1498475905331232798&scope=bot+applications.commands&permissions=0',
};

/**
 * The published APK as the download page shows it: its version name, its size in MB (10⁶ bytes) and its SHA-256 in
 * lower-case hex.
 */
export interface PublishedApk {
  version: string;
  sizeMb: number | null;
  sha256: string | null;
}

/**
 * The version, size and SHA-256 a `latest.json` body names; null when it names no version. A missing or invalid size
 * or hash (not 64 hex digits) is null.
 */
export function parsePublishedApk(body: unknown): PublishedApk | null {
  if (!body || typeof body !== 'object') return null;
  const { versionName, size, sha256 } = body as Record<string, unknown>;
  if (typeof versionName !== 'string' || !versionName.trim()) return null;
  const bytes = Number.isSafeInteger(size) && (size as number) > 0 ? (size as number) : null;
  return {
    version: versionName.trim(),
    sizeMb: bytes === null ? null : Math.round(bytes / 100_000) / 10,
    sha256: typeof sha256 === 'string' && /^[0-9a-f]{64}$/i.test(sha256) ? sha256.toLowerCase() : null,
  };
}

/** Reads the published APK's `latest.json`; throws when it can't be read or names no version. */
export async function loadPublishedApk(): Promise<PublishedApk> {
  const response = await fetch(downloads.android.manifestUrl, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`latest.json: HTTP ${response.status}`);
  const apk = parsePublishedApk(await response.json());
  if (!apk) throw new Error('latest.json names no version');
  return apk;
}
