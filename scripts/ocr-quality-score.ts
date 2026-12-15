const wordsIn = (text: string): string[] =>
  text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];

// Words with a letter beyond A to Z, such as umlauts, which a reading order that puts English first tends to lose.
const accented = (word: string): boolean => /[^a-z0-9]/u.test(word);

/** Search can find the terms in any order, including parts of words. Keep punctuation within each term. */
export function foundPhrases(text: string, phrases: string[]): string[] {
  const haystack = text.toLowerCase();
  return phrases.filter(phrase => phrase.toLowerCase().split(/\s+/).every(term => haystack.includes(term)));
}

export interface QualityScore {
  found: number;
  expected: number;
  extra: number;
  junk: number;
  /** The same count for the expected words with accented letters only. */
  accented: { found: number; expected: number };
}

export function scoreQuality(text: string, transcription: string): QualityScore {
  const expected = wordsIn(transcription);
  const remaining = new Map<string, number>();
  for (const word of expected) remaining.set(word, (remaining.get(word) ?? 0) + 1);

  let found = 0;
  let extra = 0;
  let accentedFound = 0;
  let junk = 0;
  for (const line of text.split('\n')) {
    const words = wordsIn(line);
    for (const word of words) {
      const count = remaining.get(word) ?? 0;
      if (count === 0) {
        extra++;
        continue;
      }
      remaining.set(word, count - 1);
      found++;
      if (accented(word)) accentedFound++;
    }

    if (words.some((word) => remaining.has(word))) continue;
    const visible = [...line.normalize('NFC').replace(/\s/gu, '')].length;
    const longWords = words.reduce((count, word) => {
      const length = [...word].length;
      return count + (length > 2 ? length : 0);
    }, 0);
    if (visible - longWords > visible / 2) junk++;
  }

  return { found, expected: expected.length, extra, junk, accented: { found: accentedFound, expected: expected.filter(accented).length } };
}
