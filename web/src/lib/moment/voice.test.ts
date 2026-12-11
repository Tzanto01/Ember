import { describe, expect, it } from 'vitest';
import { offlineVoice } from './voice';

const voice = (name: string, lang: string, localService = true, isDefault = false) => ({
  name,
  lang,
  localService,
  default: isDefault,
});

describe('offlineVoice', () => {
  it('never takes a voice that needs the network, or one for another language', () => {
    const voices = [
      voice('Cloud English', 'en-US', false),
      voice('Hans', 'de-DE'),
      voice('Plain English', 'en-GB'),
    ];

    expect(offlineVoice(voices, 'en', [])).toBe(2);
    expect(offlineVoice([voices[0]!, voices[1]!], 'en', [])).toBe(-1);
  });

  it('ranks the region of the device first, then natural voices, then the default voice', () => {
    const voices = [
      voice('Plain', 'en-US', true, true),
      voice('Natural Voice', 'en-US'),
      voice('Plain British', 'en-GB'),
    ];

    expect(offlineVoice(voices, 'en', ['en-GB', 'de'])).toBe(2);
    expect(offlineVoice(voices, 'en', ['en-AU'])).toBe(1);
    expect(offlineVoice([voices[0]!, voice('Another', 'en-US')], 'en', [])).toBe(0);
  });

  it('puts a robotic voice behind any other local one and keeps list order on a tie', () => {
    const voices = [
      voice('eSpeak English', 'en'),
      voice('First', 'en-US'),
      voice('Second', 'en-US'),
    ];

    expect(offlineVoice(voices, 'en', [])).toBe(1);
    expect(
      offlineVoice([voice('eSpeak', 'en-GB'), voice('Natural', 'en-US')], 'en', ['en-GB']),
    ).toBe(1);
  });

  it('matches underscore tags such as the ones some Android voices report', () => {
    expect(offlineVoice([voice('Hans', 'de_DE'), voice('Anna', 'de_AT')], 'de', ['de-AT'])).toBe(1);
  });
});
