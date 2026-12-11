/** The fewest characters a new passphrase has (contract "Private mode v1.43", plan B9 §3.3). */
export const minPassphraseLength = 12;
/**
 * The fewest estimated guesses, as a power of ten, a new passphrase takes. The wrap is open to offline guessing by anyone
 * holding a session, so zxcvbn's own "strong" (10^10) isn't enough: it falls in days on one GPU.
 */
export const minPassphraseGuessesLog10 = 14;
/** Words in a suggested passphrase: 6 of 7776 are about 77 bits. */
export const suggestedWords = 6;

/** The estimator couldn't be loaded, so no passphrase may be set: it is optional, so refusing costs nothing. */
export class PassphraseCheckUnavailableError extends Error {
  constructor() {
    super('The passphrase check could not be loaded.');
    this.name = 'PassphraseCheckUnavailableError';
  }
}

export type PassphraseCheck = { ok: true } | { ok: false; reason: 'short' | 'weak' };

type Estimator = typeof import('./passphrase-estimator');

let estimator: Promise<Estimator> | null = null;

function loadEstimator(): Promise<Estimator> {
  estimator ??= import('./passphrase-estimator').catch(() => {
    estimator = null;
    throw new PassphraseCheckUnavailableError();
  });
  return estimator;
}

/** Starts loading the estimator ahead of the first check; failures surface at `checkPassphrase`. */
export function preparePassphraseCheck(): void {
  void loadEstimator().catch(() => undefined);
}

/**
 * Whether `passphrase` may be set: at least {@link minPassphraseLength} characters (as typed, after NFC) and at least
 * {@link minPassphraseGuessesLog10} estimated guesses. `userInputs` are words the estimator treats as known, such as the
 * account's name or address. Rejects with {@link PassphraseCheckUnavailableError} when the estimator can't be loaded.
 */
export async function checkPassphrase(
  passphrase: string,
  userInputs: readonly string[] = [],
): Promise<PassphraseCheck> {
  const normalized = passphrase.normalize('NFC');
  if (Array.from(normalized).length < minPassphraseLength) return { ok: false, reason: 'short' };
  const { estimateGuessesLog10 } = await loadEstimator();
  const known = userInputs
    .flatMap((input) => input.split(/[^\p{L}\p{N}]+/u))
    .filter((word) => word.length >= 3);
  return estimateGuessesLog10(normalized, known) >= minPassphraseGuessesLog10
    ? { ok: true }
    : { ok: false, reason: 'weak' };
}

/** A new passphrase that {@link checkPassphrase} refused. */
export class WeakPassphraseError extends Error {
  constructor(readonly reason: 'short' | 'weak') {
    super(`The passphrase is too ${reason === 'short' ? 'short' : 'easy to guess'}.`);
    this.name = 'WeakPassphraseError';
  }
}

/** Resolves when `passphrase` passes {@link checkPassphrase}; rejects with {@link WeakPassphraseError} or {@link PassphraseCheckUnavailableError}. */
export async function requireStrongPassphrase(
  passphrase: string,
  userInputs: readonly string[] = [],
): Promise<void> {
  const result = await checkPassphrase(passphrase, userInputs);
  if (!result.ok) throw new WeakPassphraseError(result.reason);
}

/** A uniform random integer in `[0, bound)`, without modulo bias. */
function randomBelow(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  const draw = new Uint32Array(1);
  do crypto.getRandomValues(draw);
  while (draw[0]! >= limit);
  return draw[0]! % bound;
}

/** A passphrase of {@link suggestedWords} random common words, joined by dashes, that passes {@link checkPassphrase}. */
export async function suggestPassphrase(): Promise<string> {
  const { wordList } = await loadEstimator();
  return Array.from({ length: suggestedWords }, () => wordList[randomBelow(wordList.length)]!).join(
    '-',
  );
}
