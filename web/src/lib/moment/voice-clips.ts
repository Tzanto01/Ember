import de from '@/content/voice/de.json';
import en from '@/content/voice/en.json';
import type { Language } from '@/lib/i18n';

/**
 * Pre-rendered guide clips (`public/voice/<lang>/`, rendered by `tools/voice/render.py`): one Opus clip per fixed
 * guide line, found by the line's exact text in the language's manifest (`content/voice/<lang>.json`, bundled with the
 * app). The clips are not precached; the service worker caches each one the first time it is fetched, and
 * {@link prefetchClips} fetches them all when voice is on.
 */
const manifests: Record<Language, { clips: Record<string, { file: string }> }> = { en, de };

const clipCache = 'ember-voice';
/** How long a clip waits for a locked audio output to unlock before the device voice takes over. */
const resumeWait = 300;
const prefetched = new Set<Language>();
/** Decoded clips of the lines passed to {@link warmClips}, kept so a breathing cue starts at once. */
const warm = new Map<string, AudioBuffer>();
const warming = new Map<string, Promise<void>>();

let context: AudioContext | undefined;
let playing: AudioBufferSourceNode | undefined;

const folder = (language: Language) => `${import.meta.env.BASE_URL}voice/${language}`;
const key = (text: string, language: Language) => `${language}:${text}`;

function clipUrl(text: string, language: Language): string | undefined {
  const file = manifests[language].clips[text]?.file;
  return file ? `${folder(language)}/${file}` : undefined;
}

/** True when this browser can play WebM Opus through Web Audio and the language has clips. */
export function clipsAvailable(language: Language): boolean {
  return (
    typeof AudioContext !== 'undefined' &&
    document.createElement('audio').canPlayType('audio/webm; codecs="opus"') !== '' &&
    Object.keys(manifests[language].clips).length > 0
  );
}

/** True when {@link playClip} will try a clip for `text`. */
export function hasClip(text: string, language: Language): boolean {
  return clipsAvailable(language) && clipUrl(text, language) !== undefined;
}

function audioContext(): AudioContext | undefined {
  if (typeof AudioContext === 'undefined') return undefined;
  context ??= new AudioContext();
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  return context;
}

/** Unlocks audio output; call it in the tap that turns voice on. Never throws. */
export function unlockAudio(): void {
  try {
    audioContext();
  } catch {
    return;
  }
}

/** Unlocks audio output in the next tap or key press, for voice that was already on when the page loaded. */
export function unlockAudioOnNextInput(): void {
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, unlockAudio, { once: true, capture: true });
  }
}

async function decode(text: string, language: Language): Promise<AudioBuffer | undefined> {
  const url = clipUrl(text, language);
  const audio = audioContext();
  if (!url || !audio) return undefined;
  const response = await fetch(url);
  if (!response.ok) return undefined;
  return audio.decodeAudioData(await response.arrayBuffer());
}

/** Loads and decodes the clips of `texts` and keeps them in memory. Never throws. */
export async function warmClips(texts: readonly string[], language: Language): Promise<void> {
  await Promise.all(
    texts.map((text) => {
      const id = key(text, language);
      if (warm.has(id)) return Promise.resolve();
      let request = warming.get(id);
      if (!request) {
        request = decode(text, language)
          .then((buffer) => {
            if (buffer) warm.set(id, buffer);
          })
          .catch(() => undefined)
          .finally(() => warming.delete(id));
        warming.set(id, request);
      }
      return request;
    }),
  );
}

/** Stops the clip that is playing, if any. Never throws. */
export function stopClip(): void {
  const source = playing;
  playing = undefined;
  try {
    source?.stop();
  } catch {
    return;
  }
}

/**
 * Plays the clip for `text`, cutting off the one that is playing. Resolves true once playback has started, false when
 * there is no clip, it can't be loaded or played, the audio output stays locked, or `current()` turned false while
 * loading (then nothing plays). Never throws.
 */
export async function playClip(
  text: string,
  language: Language,
  current: () => boolean,
): Promise<boolean> {
  try {
    const buffer = warm.get(key(text, language)) ?? (await decode(text, language));
    const audio = audioContext();
    if (!buffer || !audio || !current()) return false;
    if (audio.state !== 'running') {
      await Promise.race([
        audio.resume(),
        new Promise((resolve) => setTimeout(resolve, resumeWait)),
      ]);
    }
    if (audio.state !== 'running' || !current()) return false;
    stopClip();
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.onended = () => {
      if (playing === source) playing = undefined;
    };
    playing = source;
    source.start();
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetches every clip of `language` once per page load, so the service worker has them for offline use, and drops cached
 * clips that the manifest no longer lists. Never throws.
 */
export async function prefetchClips(language: Language): Promise<void> {
  if (prefetched.has(language)) return;
  prefetched.add(language);
  const urls = Object.keys(manifests[language].clips).map((text) => clipUrl(text, language)!);
  const fetched = await Promise.allSettled(urls.map((url) => fetch(url)));
  if (fetched.some((result) => result.status === 'rejected')) prefetched.delete(language);
  try {
    const cache = await globalThis.caches?.open(clipCache);
    for (const request of (await cache?.keys()) ?? []) {
      const path = new URL(request.url).pathname;
      if (path.startsWith(`${folder(language)}/`) && !urls.includes(path))
        await cache?.delete(request);
    }
  } catch {
    return;
  }
}
