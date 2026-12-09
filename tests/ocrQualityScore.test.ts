import { describe, expect, it } from 'vitest';
import { scoreQuality } from '../scripts/ocr-quality-score';

describe('OCR quality score', () => {
  it('matches complete words and caps credit at the expected occurrence count', () => {
    const recognized = 'U\u0308BER über über Filterung';
    const expected = 'Über über Filter';

    expect(scoreQuality(recognized, expected)).toEqual({ found: 2, expected: 3, junk: 0 });
  });

  it('counts only lines without expected words that are mostly symbols or short fragments', () => {
    const recognized = '» !!!\nA | bc\n+++ Filter\nNoise\n!!! ABC\n\n';

    expect(scoreQuality(recognized, 'Filter').junk).toBe(2);
  });
});
