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

/** Spaces, dashes and punctuation that people put between the words of a phrase. */
const wordGaps = /[\s\p{Pd}_.,;:+|/\\~*&#=!?\u00b7]+/gu;
const word = /^\p{L}{3,}$/u;

/**
 * Estimated guesses, as a power of ten, an attacker needs for `passphrase`; `userInputs` (names, the address) count as
 * known words. zxcvbn matches only one gap between words and guesses the rest as random characters, and it credits
 * capitals that German nouns carry anyway, which overrates "Kaffee Tisch Fenster Garten". So a phrase of at least three
 * words is also scored joined and lowercased, and the lower score counts. Anything else, such as a random password whose
 * symbols would only shorten it, keeps its own score.
 */
export function estimateGuessesLog10(passphrase: string, userInputs: readonly string[]): number {
  const known = [...userInputs];
  const score = zxcvbn.check(passphrase, known).guessesLog10;
  const words = passphrase.split(wordGaps).filter((part) => word.test(part));
  if (words.length < 3) return score;
  const joined = passphrase.replace(wordGaps, '').toLowerCase();
  return Math.min(score, zxcvbn.check(joined, known).guessesLog10);
}

/** 7776 common English words of 3 to 9 letters: the source of suggested passphrases. */
export const wordList: readonly string[] = dictionary['diceware-common'];
