import { ZxcvbnFactory } from '@zxcvbn-ts/core';
import { adjacencyGraphs, dictionary } from '@zxcvbn-ts/language-common';

/**
 * The passphrase estimator and its word list. Only `passphrase.ts` imports this module, and only on demand, so the estimator
 * (about 230 kB gzipped with its dictionaries) is a chunk of its own that the service worker doesn't precache. The English
 * and German dictionaries are left out: they cost too much for what they add, so natural-language phrases are overrated
 * and the bar in `passphrase.ts` has margin built in.
 */
const zxcvbn = new ZxcvbnFactory({ graphs: adjacencyGraphs, dictionary });

/** Estimated guesses, as a power of ten, an attacker needs for `passphrase`; `userInputs` (names, the address) count as known words. */
export function estimateGuessesLog10(passphrase: string, userInputs: readonly string[]): number {
  return zxcvbn.check(passphrase, [...userInputs]).guessesLog10;
}

/** 7776 common English words of 3 to 9 letters: the source of suggested passphrases. */
export const wordList: readonly string[] = dictionary['diceware-common'];
