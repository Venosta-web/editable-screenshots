const wordsIn = (text: string): string[] =>
  text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];

export function scoreQuality(text: string, transcription: string): { found: number; expected: number; junk: number } {
  const expected = wordsIn(transcription);
  const remaining = new Map<string, number>();
  for (const word of expected) remaining.set(word, (remaining.get(word) ?? 0) + 1);

  let found = 0;
  let junk = 0;
  for (const line of text.split('\n')) {
    const words = wordsIn(line);
    for (const word of words) {
      const count = remaining.get(word) ?? 0;
      if (count === 0) continue;
      remaining.set(word, count - 1);
      found++;
    }

    if (words.some((word) => remaining.has(word))) continue;
    const visible = [...line.normalize('NFC').replace(/\s/gu, '')].length;
    const longWords = words.reduce((count, word) => {
      const length = [...word].length;
      return count + (length > 2 ? length : 0);
    }, 0);
    if (visible - longWords > visible / 2) junk++;
  }

  return { found, expected: expected.length, junk };
}
