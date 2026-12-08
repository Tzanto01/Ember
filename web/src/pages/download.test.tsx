import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/lib/env';
import { renderPage } from '@/test/test-utils';
import DownloadPage from './download';

vi.mock('@/lib/env', async (original) => ({ env: { ...(await original<typeof import('@/lib/env')>()).env } }));

const androidPhone = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';
const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';

function visit(userAgent: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  renderPage('/download', DownloadPage, '/download');
}

const sections = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

describe('DownloadPage', () => {
  afterEach(() => {
    env.native = false;
    vi.restoreAllMocks();
  });

  it('offers the APK as a direct download and the Discord invite in a new tab', () => {
    visit(desktop);

    const apk = screen.getByRole('link', { name: 'Download for Android' });
    expect(apk).toHaveAttribute('href', '/download/ember-beta.apk');
    expect(apk).toHaveAttribute('download');
    const discord = screen.getByRole('link', { name: 'Add Ember to Discord (opens in a new tab)' });
    expect(discord).toHaveAttribute('target', '_blank');
    expect(discord.getAttribute('rel')).toContain('noopener');
  });

  it('puts the browser route first on a desktop', () => {
    visit(desktop);
    expect(sections()).toEqual(['iPhone and any other device', 'Android', 'If you use Discord']);
  });

  it('puts the APK first in an Android browser', () => {
    visit(androidPhone);
    expect(sections()).toEqual(['Android', 'iPhone and any other device', 'If you use Discord']);
  });

  it('shows the version, size and SHA-256 of the published APK from latest.json', async () => {
    const hash = 'AB'.repeat(32);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ versionCode: 99, versionName: '9.9.9-beta.1', size: 4_900_876, sha256: hash }), {
        status: 200,
      }),
    );
    visit(desktop);

    expect(await screen.findByText('Version 9.9.9-beta.1, about 4.9 MB, for Android 7 or newer.')).toBeInTheDocument();
    const code = screen.getByRole('code');
    expect(code).toHaveTextContent(new RegExp(`^${'ab'.repeat(32)}$`));
    expect(code.parentElement).toHaveTextContent(`SHA-256 of this APK: ${'ab'.repeat(32)}`);
    expect(fetchMock).toHaveBeenCalledWith('/download/latest.json', expect.anything());
  });

  it('shows the version and size but no hash when latest.json names a malformed SHA-256', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ versionName: '9.9.9-beta.1', size: 4_900_876, sha256: 'a'.repeat(63) }), { status: 200 }),
    );
    visit(desktop);

    expect(await screen.findByText('Version 9.9.9-beta.1, about 4.9 MB, for Android 7 or newer.')).toBeInTheDocument();
    expect(screen.queryByText(/SHA-256/)).toBeNull();
  });

  it("falls back to this build's version without a size or hash when latest.json can't be read", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    visit(desktop);

    expect(await screen.findByText(`Version ${__EMBER_VERSION__}, for Android 7 or newer.`)).toBeInTheDocument();
    expect(screen.queryByText(/MB/)).toBeNull();
    expect(screen.queryByText(/SHA-256/)).toBeNull();
  });

  it('hides the APK inside the Android app and keeps the rest', () => {
    env.native = true;
    visit(androidPhone);

    expect(screen.queryByRole('link', { name: 'Download for Android' })).toBeNull();
    expect(sections()).toEqual(['iPhone and any other device', 'If you use Discord']);
  });
});
