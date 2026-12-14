import { describe, expect, it, vi } from 'vitest';
import { restoreUmlauts, verifyExtensions, verifyNumericSuffixes } from '../src/ocr/glyphs';
import type { Gray } from '../src/ocr/prepare';

function sheet(): Gray {
  const width = 240, height = 22;
  return { width, height, data: new Uint8ClampedArray(width * height).fill(255) };
}

function word(text: string, confidence = 75, offset = 2) {
  const box = (index: number) => ({ x0: offset + 12 * index, x1: offset + 12 * index + 10, y0: 4, y1: 18 });
  const symbols = [...text].map((letter, i) => ({ text: letter, bbox: box(i), confidence: 99 }));
  return { text, confidence, symbols, bbox: { ...box(0), x1: box(symbols.length - 1).x1 } };
}

describe('German vowel dots', () => {
  it.each([false, true])('requires two separate dots above the letter (dark background %s)', dark => {
    const image = sheet();
    const label = word('aouAOUaou');
    label.symbols.forEach(({ bbox }, index) => {
      const start = bbox.y0 * image.width + bbox.x0;
      // The final three letters have no dots, one dot and two attached strokes respectively.
      for (let y = 0; y < 14; y++) {
        const row = start + y * image.width;
        if ((index < 6 && y < 2) || index === 8 || y >= 4) image.data[row + 7] = 0;
        if ((index !== 6 && y < 2) || index === 8 || y >= 4) image.data[row + 2] = 0;
      }
    });
    if (dark) image.data = image.data.map(value => 255 - value);
    const unaligned = { ...label, text: 'aouAOUaou.' };
    restoreUmlauts(image, [label, unaligned]);
    expect(label.text).toBe('äöüÄÖÜaou');
    expect(unaligned.text).toBe('aouAOUaou.');
  });
});

describe('Technical identifiers', () => {
  it('requires both digit shapes and local evidence of a numeric ending', () => {
    const image = sheet();
    const reference = word('01', 91, 150);
    const candidate = word('server@l');
    const letters = word('protocol');
    // Both words use the same positions. Draw a zero and a one there and at the reference.
    for (const reading of [reference, candidate]) {
      const [zero, one] = reading.symbols.slice(-2);
      for (let y = 4; y < 18; y++) {
        const x = zero!.bbox.x0 + (y === 4 || y === 17 ? 3 : 1);
        image.data[y * image.width + x] = image.data[y * image.width + zero!.bbox.x1 - 2] = 0;
        image.data[y * image.width + one!.bbox.x0 + 5] = 0;
      }
    }
    verifyNumericSuffixes(image, [candidate]);
    expect(candidate.text).toBe('server@l');
    const mismatch = word('serverol', 70, 30);
    const strong = word('serverol', 95);
    verifyNumericSuffixes(image, [reference, candidate, mismatch, strong, letters]);
    expect(candidate.text).toBe('server01');
    expect(mismatch.text).toBe('serverol');
    expect(strong.text).toBe('serverol');
    expect(letters.text).toBe('protocol');
  });

  it('only replaces the ambiguous letter when a separate reading confirms the entire extension', async () => {
    const image = sheet();
    const filename = '2027.xIsx".';
    const words = [word(filename), word(filename), word(filename), word(filename), word(filename, 96)];
    const read = vi.fn()
      .mockResolvedValueOnce([{ text: 'xlsx', confidence: 71 }])
      .mockResolvedValueOnce([{ text: 'xls', confidence: 97 }])
      .mockResolvedValueOnce([{ text: 'xlsx', confidence: 55 }]);
    expect(await verifyExtensions(image, words, 40, read)).toBe(3);
    expect(words.map(w => w.text)).toEqual(['2027.xlsx".', filename, filename, filename, filename]);
  });
});
