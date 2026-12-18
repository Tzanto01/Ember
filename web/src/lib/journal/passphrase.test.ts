import { describe, expect, it } from 'vitest';
import {
  checkPassphrase,
  minPassphraseLength,
  suggestedWords,
  suggestPassphrase,
} from './passphrase';

describe('passphrase check', () => {
  it('refuses a passphrase under 12 characters before loading the estimator', async () => {
    expect(await checkPassphrase('x'.repeat(minPassphraseLength - 1))).toEqual({
      ok: false,
      reason: 'short',
    });
    expect(await checkPassphrase('')).toEqual({ ok: false, reason: 'short' });
  });

  it.each([
    'passwordpassword',
    'aaaaaaaaaaaaaaaa',
    'qwertyuiopasdfgh',
    '1234567890123456',
    'Summer2026!Summer',
  ])('refuses the guessable passphrase %s', async (passphrase) => {
    expect(await checkPassphrase(passphrase)).toEqual({ ok: false, reason: 'weak' });
  });

  it.each([
    'coffee table window garden',
    'apple-orange-banana-cherry',
    'kaffee tisch fenster garten',
    'sonne.mond.sterne.himmel',
    'ich liebe meine katze',
    'Kaffee Tisch Fenster Garten',
    'kaffee—tisch—fenster—garten',
    'coffee & table & window & garden!',
  ])('refuses the phrase of four everyday words %s', async (passphrase) => {
    expect(await checkPassphrase(passphrase)).toEqual({ ok: false, reason: 'weak' });
  });

  it('counts the account name and address as known words', async () => {
    const userInputs = ['Greta Lindqvist', 'greta.lindqvist@example.test'];

    expect(await checkPassphrase('gretalindqvist2026', userInputs)).toEqual({
      ok: false,
      reason: 'weak',
    });
  });

  it('accepts a long passphrase of unrelated words', async () => {
    expect(await checkPassphrase('violet-anchor-pebble-sunrise-mitten-orbit')).toEqual({
      ok: true,
    });
  });

  it('accepts a long random password with symbols', async () => {
    expect(await checkPassphrase('q7#Vx!m2&Rk=9pL$')).toEqual({ ok: true });
  });

  it('suggests six random words that pass the check, a different set every time', async () => {
    const suggestions = await Promise.all(Array.from({ length: 5 }, () => suggestPassphrase()));

    for (const suggestion of suggestions) {
      expect(suggestion.split('-')).toHaveLength(suggestedWords);
      expect(suggestion).toMatch(/^[a-z]+(-[a-z]+){5}$/);
      expect(await checkPassphrase(suggestion)).toEqual({ ok: true });
    }
    expect(new Set(suggestions).size).toBe(suggestions.length);
  });
});
