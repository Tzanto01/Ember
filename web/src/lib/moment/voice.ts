import { env } from '@/lib/env';
import type { Language } from '@/lib/i18n';
import { Store } from '@/lib/store';
import { clipsAvailable, hasClip, playClip, stopClip, unlockAudio } from './voice-clips';

const key = 'ember.momentVoice';
const textToSpeech = () => import('@capacitor-community/text-to-speech');
const haptics = () => import('@capacitor/haptics');

function stored(): boolean {
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}

/** "Guide me by voice" on this device (`ember.momentVoice`); off unless the user turned it on. */
export const voiceOn = new Store(stored());

let spoken = 0;
let deviceSpoke = false;
const nativeVoices = new Map<Language, { lang: string; index: number }>();
/** Per app language, whether this device has an offline voice for it (unknown until {@link checkVoice} ran). */
export const voiceAvailable = new Store<Partial<Record<Language, boolean>>>({});

/** Turns voice guidance on or off and remembers it on this device; turning it off stops speaking at once. */
export function setVoiceOn(on: boolean): void {
  voiceOn.set(on);
  try {
    if (on) localStorage.setItem(key, 'on');
    else localStorage.removeItem(key);
  } catch {}
  if (on) unlockAudio();
  else stopVoice();
}

const betterVoice = /\b(natural|premium|enhanced|neural|wavenet|studio)\b/i;
const poorVoice = /\b(espeak|compact|low[- ]quality)\b/i;

/**
 * The index of the best of the device's own voices for `language`, or -1 without one. Only voices that run on the
 * device count. A voice for the region the browser or phone is set to ranks first (`en-GB` for a British phone), then
 * natural, enhanced or premium voices, then the device's default voice, and robotic ones last; ties keep the list's order.
 */
export function offlineVoice(
  voices: readonly { name: string; lang: string; localService: boolean; default?: boolean }[],
  language: Language,
  regions: readonly string[] = deviceLanguages(),
): number {
  const pattern = new RegExp(`^${language}(?:[-_]|$)`, 'i');
  const wanted = regions
    .map((tag) => tag.toLowerCase().replace('_', '-'))
    .find((tag) => tag.startsWith(`${language}-`));
  let best = -1;
  let bestScore = -Infinity;
  voices.forEach((voice, index) => {
    if (!voice.localService || !pattern.test(voice.lang)) return;
    const score =
      (wanted && voice.lang.toLowerCase().replace('_', '-') === wanted ? 8 : 0) +
      (betterVoice.test(voice.name) ? 4 : 0) +
      (voice.default ? 2 : 0) -
      (poorVoice.test(voice.name) ? 20 : 0);
    if (score > bestScore) {
      best = index;
      bestScore = score;
    }
  });
  return best;
}

function deviceLanguages(): readonly string[] {
  return typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
}

function webVoice(language: Language): SpeechSynthesisVoice | undefined {
  const voices = globalThis.speechSynthesis?.getVoices() ?? [];
  return voices[offlineVoice(voices, language)];
}

async function deviceCanSpeak(language: Language): Promise<boolean> {
  if (!env.native) return webVoice(language) !== undefined;
  try {
    const { TextToSpeech } = await textToSpeech();
    const { voices } = await TextToSpeech.getSupportedVoices();
    const index = offlineVoice(voices, language);
    if (index < 0) nativeVoices.delete(language);
    else nativeVoices.set(language, { lang: voices[index]!.lang, index });
    return index >= 0;
  } catch {
    return false;
  }
}

/**
 * Speaks `text` in `language`, cutting off anything still being spoken: with its pre-rendered clip when it has one,
 * otherwise (or when the clip can't play) with the device's own voice. Never throws.
 */
export function speak(text: string, language: Language): void {
  const turn = ++spoken;
  stopClip();
  if (!hasClip(text, language)) {
    speakWithDevice(text, language, turn);
    return;
  }
  stopDevice();
  void playClip(text, language, () => turn === spoken).then((played) => {
    if (!played && turn === spoken) speakWithDevice(text, language, turn);
  });
}

function speakWithDevice(text: string, language: Language, turn: number): void {
  deviceSpoke = true;
  if (!env.native) {
    const voice = webVoice(language);
    const synth = globalThis.speechSynthesis;
    if (!voice || !synth) return;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = 0.9;
    synth.speak(utterance);
    return;
  }
  const voice = nativeVoices.get(language);
  if (!voice) return;
  void textToSpeech()
    .then(({ TextToSpeech, QueueStrategy }) =>
      turn === spoken
        ? TextToSpeech.speak({
            text,
            lang: voice.lang,
            voice: voice.index,
            rate: 0.9,
            queueStrategy: QueueStrategy.Flush,
          })
        : undefined,
    )
    .catch(() => undefined);
}

/** Stops speaking at once. Never throws. */
export function stopVoice(): void {
  spoken++;
  stopClip();
  stopDevice();
}

function stopDevice(): void {
  if (!deviceSpoke) return;
  deviceSpoke = false;
  if (!env.native) {
    globalThis.speechSynthesis?.cancel();
    return;
  }
  void textToSpeech()
    .then(({ TextToSpeech }) => TextToSpeech.stop())
    .catch(() => undefined);
}

/** Android app only: one short, soft vibration. Never throws. */
export function pulse(): void {
  if (!env.native) return;
  void haptics()
    .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light }))
    .catch(() => undefined);
}

/**
 * Finds out whether `language` can be spoken, by its clips or by this device's own voice, and records it in
 * {@link voiceAvailable}.
 */
export function checkVoice(language: Language): void {
  void deviceCanSpeak(language).then((device) => {
    const yes = clipsAvailable(language) || device;
    voiceAvailable.update((all) => (all[language] === yes ? all : { ...all, [language]: yes }));
  });
}
