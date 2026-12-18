import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import { adjacencyGraphs, dictionary } from '@zxcvbn-ts/language-common';
import { dictionary as germanDictionary } from '@zxcvbn-ts/language-de';
import { dictionary as englishDictionary } from '@zxcvbn-ts/language-en';

/**
 * The passphrase estimator and its word lists. Only `passphrase.ts` imports this module, and only on demand, so the
 * estimator with its common, English and German dictionaries is a chunk of its own that the service worker doesn't
 * precache.
 */
const zxcvbn = new ZxcvbnFactory({
  graphs: adjacencyGraphs,
  dictionary: { ...dictionary, ...englishDictionary, ...germanDictionary },
});

/** Spaces and punctuation that people put between the words of a phrase. */
const wordGaps = /[\s\-_.,;:+|/\\~*]+/gu;

/**
 * Estimated guesses, as a power of ten, an attacker needs for `passphrase`; `userInputs` (names, the address) count as
 * known words. zxcvbn matches only one gap between words and guesses the rest as random characters, which overrates a
 * phrase like "kaffee tisch fenster garten", so the phrase is also scored with its gaps taken out and the lower score counts.
 */
export function estimateGuessesLog10(passphrase: string, userInputs: readonly string[]): number {
  const known = [...userInputs];
  const score = zxcvbn.check(passphrase, known).guessesLog10;
  const joined = passphrase.replace(wordGaps, '');
  return joined === passphrase || joined === ''
    ? score
    : Math.min(score, zxcvbn.check(joined, known).guessesLog10);
}

/** 7776 common English words of 3 to 9 letters: the source of suggested passphrases. */
export const wordList: readonly string[] = dictionary['diceware-common'];
