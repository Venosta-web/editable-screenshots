// Unlike Search phrases or word recall, every punctuation mark belongs to its term.
const terms = (text: string): string[] => text.normalize('NFC').match(/\S+/gu) ?? [];

export interface ExactScore {
  found: number;
  expected: number;
  missed: string[];
  wrong: { expected: string; actual: string }[];
  extra: string[];
  excluded: string[];
}

/** Align the single-column fixtures in reading order. An insertion or omission
 * shouldn't shift the rest of the text, and each reading can earn credit only once. */
export function scoreExact(text: string, transcription: string, excluded: string[] = []): ExactScore {
  const expected = terms(transcription);
  const actual = terms(text);
  // Search also finds a hidden term embedded in a longer string or with changed case.
  const hidden = excluded.map(term => term.normalize('NFC').toLowerCase());
  const isExcluded = (term: string) => hidden.some(part => term.toLowerCase().includes(part));
  if (expected.some(isExcluded)) throw new Error('Excluded text cannot be part of the expected transcription');
  const result: ExactScore = {
    found: 0, expected: expected.length, missed: [], wrong: [], extra: [], excluded: actual.filter(isExcluded),
  };

  // Minimum number of term edits from each pair of suffixes to the end.
  const cost = Array.from({ length: expected.length + 1 }, () => new Uint32Array(actual.length + 1));
  for (let i = expected.length; i >= 0; i--) {
    const row = cost[i]!;
    for (let j = actual.length; j >= 0; j--) {
      if (i === expected.length) row[j] = actual.length - j;
      else if (j === actual.length) row[j] = expected.length - i;
      else if (expected[i] === actual[j]) row[j] = cost[i + 1]![j + 1]!;
      else row[j] = 1 + Math.min(cost[i + 1]![j + 1]!, cost[i + 1]![j]!, row[j + 1]!);
    }
  }

  let i = 0, j = 0;
  while (i < expected.length && j < actual.length) {
    if (expected[i] === actual[j]) {
      result.found++;
      i++;
      j++;
      continue;
    }

    // Break ties by resuming exact matches immediately after a gap. If both
    // gaps would do that (swapped neighbours), prefer the two substitutions.
    const remaining = cost[i]![j]! - 1;
    const omit = cost[i + 1]![j] === remaining;
    const insert = cost[i]![j + 1] === remaining;
    const afterOmission = omit && expected[i + 1] === actual[j];
    const afterInsertion = insert && expected[i] === actual[j + 1];
    if (afterOmission === afterInsertion && cost[i + 1]![j + 1] === remaining) {
      result.wrong.push({ expected: expected[i++]!, actual: actual[j++]! });
    } else if (omit && !afterInsertion) {
      result.missed.push(expected[i++]!);
    } else {
      result.extra.push(actual[j++]!);
    }
  }
  result.missed.push(...expected.slice(i));
  result.extra.push(...actual.slice(j));
  return result;
}
