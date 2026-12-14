import { describe, expect, it } from 'vitest';
import { scoreQuality } from '../scripts/ocr-quality-score';

describe('OCR quality score', () => {
  it('matches complete words and caps credit at the expected occurrence count', () => {
    const recognized = 'U\u0308BER über über Filterung';
    const expected = 'Über über Filter';

    expect(scoreQuality(recognized, expected)).toEqual({ found: 2, expected: 3, extra: 2, junk: 0, accented: { found: 2, expected: 2 } });
  });

  it('counts only lines without expected words that are mostly symbols or short fragments', () => {
    const recognized = '» !!!\nA | bc\n+++ Filter\nNoise\n!!! ABC\n\n';

    expect(scoreQuality(recognized, 'Filter').junk).toBe(2);
  });

  it('counts the expected words with letters beyond A to Z apart', () => {
    const recognized = 'Gerate Datenträger Benutzeroberflache Übersicht';
    const expected = 'Geräte Datenträger Benutzeroberfläche Übersicht Weiter';

    expect(scoreQuality(recognized, expected).accented).toEqual({ found: 2, expected: 4 });
  });
});
