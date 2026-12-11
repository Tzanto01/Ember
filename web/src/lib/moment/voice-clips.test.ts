import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import de from '@/content/practices.de.json';
import en from '@/content/practices.en.json';
import germanManifest from '@/content/voice/de.json';
import englishManifest from '@/content/voice/en.json';
import { repoRoot } from '@/lib/guide/fingerprint';
import { de as germanText, en as englishText } from '@/lib/i18n';
import { fakeSpeech } from '@/test/test-utils';

const voiceKeys = [
  'moment.breath.in',
  'moment.breath.hold',
  'moment.breath.out',
  'moment.breath.done',
  'moment.timer.done',
];
const publicVoice = join(repoRoot, 'web/public/voice');

/** Every line the guide speaks in `language`: the text of each practice step plus the five breathing and timer strings. */
function spokenLines(language: 'en' | 'de'): string[] {
  const practices = (language === 'en' ? en : de) as { steps: { text?: string }[] }[];
  const strings = (language === 'en' ? englishText : germanText) as Record<string, string>;
  const lines = [
    ...practices.flatMap((practice) =>
      practice.steps.flatMap((step) => (step.text ? [step.text] : [])),
    ),
    ...voiceKeys.map((key) => strings[key]!),
  ];
  return [...new Set(lines)];
}

const clipName = (text: string, settingsKey: string) =>
  `${createHash('sha256').update(text).digest('hex').slice(0, 16)}-${settingsKey}.webm`;

describe.each(['en', 'de'] as const)('the pre-rendered guide clips (%s)', (language) => {
  const folder = join(publicVoice, language);
  const manifest = (language === 'en' ? englishManifest : germanManifest) as {
    settingsKey: string;
    clips: Record<string, { file: string; bytes: number }>;
  };

  it('has a clip for every line the guide speaks, rendered from that exact text', () => {
    const lines = spokenLines(language);
    const problems = lines.flatMap((line) => {
      const clip = manifest.clips[line];
      if (!clip) return [`no clip, run tools/voice/render.py: ${line}`];
      if (clip.file !== clipName(line, manifest.settingsKey)) {
        return [`clip does not match its text: ${line}`];
      }
      if (
        !existsSync(join(folder, clip.file)) ||
        statSync(join(folder, clip.file)).size !== clip.bytes
      ) {
        return [`clip file missing or changed: ${line}`];
      }
      return [];
    });
    expect(problems).toEqual([]);
  });

  it('keeps no clip for a line the guide no longer speaks', () => {
    const lines = new Set(spokenLines(language));
    const unused = Object.keys(manifest.clips).filter((text) => !lines.has(text));
    const listed = new Set(Object.values(manifest.clips).map((clip) => clip.file));
    const orphans = readdirSync(folder).filter(
      (name) => name.endsWith('.webm') && !listed.has(name),
    );
    expect({ unused, orphans }).toEqual({ unused: [], orphans: [] });
  });
});

describe('speaking a guide line', () => {
  const started = vi.fn();
  const decode = vi.fn();
  let audioState = 'running';

  beforeEach(() => {
    vi.resetModules();
    started.mockClear();
    decode.mockReset().mockResolvedValue({});
    audioState = 'running';
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
    vi.stubGlobal(
      'AudioContext',
      class {
        state = audioState;
        destination = {};
        resume = () =>
          audioState === 'running' ? Promise.resolve() : new Promise(() => undefined);
        decodeAudioData = decode;
        createBufferSource = () => ({
          connect: () => undefined,
          start: started,
          stop: () => undefined,
        });
      },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  async function ready() {
    const voice = await import('./voice');
    const device = fakeSpeech('en-US');
    voice.checkVoice('en');
    await vi.waitFor(() => expect(voice.voiceAvailable.get().en).toBe(true));
    return { ...voice, device };
  }

  it('plays the clip of a listed line and leaves the device voice quiet', async () => {
    const { speak, device } = await ready();
    speak('Breathe in', 'en');
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(device.spoken).toEqual([]);
  });

  it('uses the device voice for a line without a clip', async () => {
    const { speak, device } = await ready();
    speak('A line nobody rendered', 'en');
    expect(device.spoken.map((s) => s.text)).toEqual(['A line nobody rendered']);
    expect(started).not.toHaveBeenCalled();
  });

  it('falls back to the device voice when the clip cannot be played', async () => {
    decode.mockRejectedValue(new Error('unsupported'));
    const { speak, device } = await ready();
    speak('Breathe in', 'en');
    await vi.waitFor(() => expect(device.spoken.map((s) => s.text)).toEqual(['Breathe in']));
    expect(started).not.toHaveBeenCalled();
  });

  it('plays nothing when the line was stopped before its clip finished loading', async () => {
    const { speak, stopVoice, device } = await ready();
    speak('Breathe in', 'en');
    stopVoice();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(started).not.toHaveBeenCalled();
    expect(device.spoken).toEqual([]);
  });

  it('offers voice when only the clips can play, with no device voice at all', async () => {
    const voice = await import('./voice');
    fakeSpeech();
    voice.checkVoice('en');
    await vi.waitFor(() => expect(voice.voiceAvailable.get().en).toBe(true));
  });

  it('offers no voice when the browser cannot play Opus and the device has no voice', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('');
    const voice = await import('./voice');
    fakeSpeech();
    voice.checkVoice('en');
    await vi.waitFor(() => expect(voice.voiceAvailable.get().en).toBe(false));
  });

  it('fetches no clip just to find out whether voice is available', async () => {
    await ready();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('lets the device voice take over when the audio output stays locked', async () => {
    audioState = 'suspended';
    const { speak, device } = await ready();
    speak('Breathe in', 'en');
    await vi.waitFor(() => expect(device.spoken.map((s) => s.text)).toEqual(['Breathe in']));
    expect(started).not.toHaveBeenCalled();
  });

  it('fetches every clip of a language once and drops cached clips the manifest no longer lists', async () => {
    const stale = { url: 'http://localhost/voice/en/0000000000000000-old.webm' };
    const kept = { url: `http://localhost/voice/en/${englishManifest.clips['Breathe in']!.file}` };
    const remove = vi.fn();
    vi.stubGlobal('caches', {
      open: () => Promise.resolve({ keys: () => Promise.resolve([stale, kept]), delete: remove }),
    });
    const { prefetchClips } = await import('./voice-clips');
    await prefetchClips('en');
    await prefetchClips('en');
    expect(fetch).toHaveBeenCalledTimes(40);
    expect(remove).toHaveBeenCalledExactlyOnceWith(stale);
  });
});
