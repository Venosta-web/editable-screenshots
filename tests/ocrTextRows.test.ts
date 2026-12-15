import { describe, expect, it, vi } from 'vitest';
import { textFromLines, type Gray } from '../src/ocr/prepare';
import { recoverTextRows, textRows, type LocatedWord } from '../src/ocr/textRows';

// Five dark vertical strokes per label, with space to distinguish neighbouring controls.
function labels(count = 1): Gray {
  const width = 64, height = count * 16;
  const data = new Uint8ClampedArray(width * height).fill(255);
  for (let row = 0; row < count; row++) {
    for (let y = row * 16 + 4; y < row * 16 + 12; y++) {
      for (let x = 5; x < 25; x += 4) data.fill(0, y * width + x, y * width + x + 2);
    }
  }
  return { width, height, data };
}

function word(text: string, confidence: number, x0 = 5, x1 = 23, y0 = 4): LocatedWord {
  return { text, confidence, bbox: { x0, x1, y0, y1: y0 + 8 } };
}

describe('Tesseract row recovery', () => {
  it('separates adjacent controls, ignores borders and handles light text on a dark background', () => {
    const image = labels();
    for (let y = 0; y < image.height; y++) {
      const start = y * image.width;
      image.data.copyWithin(start + 32, start, start + 32);
    }
    const rows = textRows(image);
    expect(rows).toEqual([word('', 0).bbox, word('', 0, 37, 55).bbox]);
    image.data = image.data.map(value => 255 - value);
    expect(textRows(image)).toEqual(rows);
    image.data.fill(255);
    for (let y = 0; y < image.height; y++) {
      image.data[y * image.width] = 0;
      image.data[y * image.width + 63] = 0;
    }
    expect(textRows(image)).toEqual([]);
  });

  it('compares in page coordinates and keeps genuine repeated labels in distinct locations', async () => {
    const image = labels(2);
    const page = { width: 128, height: 64, data: new Uint8ClampedArray(128 * 64) };
    const read = vi.fn(async () => [word('Save', 95)]);
    const lines = await recoverTextRows(image, page, [[word('Save', 92, 10, 46, 12)]], 40, read);
    expect(read).toHaveBeenCalledOnce();
    expect(textFromLines(lines, 40)).toBe('Save\nSave');
  });

  it('confirms a dropped word and restores filename punctuation without duplicating text', async () => {
    const image = labels();
    const before = [[word('Save', 96, 5, 9), word('report', 31, 10, 18), word('txt', 67, 19, 23)]];
    const lines = await recoverTextRows(image, image, before, 40, async () => [word('Save', 96), word('report.txt', 60)]);
    expect(textFromLines(lines, 40)).toBe('Save report.txt');
  });

  it('takes the filename dot from the retry and keeps the original extension and quotes', async () => {
    const image = labels();
    const before = [[word('2027', 68, 5, 14), word('xlsx".', 68, 15, 23)]];
    const retry = async (text: string) => {
      const lines = await recoverTextRows(image, image, before, 40, async () => [word(text, 72)]);
      return textFromLines(lines, 40);
    };
    expect(await retry('2027.xIsx”.')).toBe('2027.xlsx".');
    expect(await retry('2027.xIsm”.')).toBe('2027 xlsx".');
  });

  it('rejects uncertain new text and does not change a reliable path to a different separator', async () => {
    const image = labels();
    const weak = await recoverTextRows(image, image, [], 40, async () => [word('ivi', 55)]);
    expect(weak).toEqual([]);
    const before = [[word('C:/log', 96, 5, 14), word('file', 24, 15, 23)]];
    const lines = await recoverTextRows(image, image, before, 40, async () => [word('C:-log', 97), word('file', 97)]);
    expect(textFromLines(lines, 40)).toBe('C:/log');
  });

  it('keeps horizontal numbers and skips spurious rotated columns of short, uncertain words', async () => {
    const image = labels(3);
    // Both lines clear the separate confidence filter for fragments (ADR 0016).
    const column = [word('8', 78), word('U8', 78, 5, 23, 20), word('03', 78, 5, 23, 36)];
    const row = [word('10', 78, 5, 9), word('20', 78, 10, 14), word('30', 78, 15, 23)];
    const lines = await recoverTextRows(image, image, [column, row], 40, async () => []);
    expect(textFromLines(lines, 40)).toBe('10 20 30');
  });

  it('keeps accents and large headings but rejects weak initials on oversized background shapes', async () => {
    const image = labels();
    const large = { x0: 0, x1: 300, y0: 200, y1: 360 };
    const before = [
      [word('Änderungen', 65)], [word('OK', 96, 5, 23, 25)], [word('Cancel', 92, 5, 23, 45)],
      [{ text: 'HN', confidence: 45, bbox: large }], [{ text: 'HR', confidence: 94, bbox: large }],
    ];
    const lines = await recoverTextRows(image, image, before, 40, async () => [word('Anderungen', 91)]);
    expect(textFromLines(lines, 40)).toBe('Änderungen\nOK\nCancel\nHR');
  });

  it('accepts a confident German ü for i or ii without changing other characters', async () => {
    const image = labels();
    const retry = async (before: string, after: string, german = true, confidence = 94) => {
      const read = async () => [word(after, confidence)];
      const lines = await recoverTextRows(image, image, [[word(before, 72)]], 40, read, { german });
      return textFromLines(lines, 40);
    };
    expect(await retry('fiir', 'für')).toBe('für');
    expect(await retry('Tastenkirzel', 'Tastenkürzel')).toBe('Tastenkürzel');
    expect(await retry('fiir', 'für', false)).toBe('fiir');
    expect(await retry('fiir', 'für', true, 50)).toBe('fiir');
    expect(await retry('fiir.txt', 'für-txt')).toBe('fiir.txt');
  });

  it('limits retries and keeps the first reading when a retry fails', async () => {
    const image = labels(20);
    const read = vi.fn(async () => []);
    await recoverTextRows(image, image, [], 40, read);
    expect(read).toHaveBeenCalledTimes(12);
    read.mockClear();
    await recoverTextRows(image, image, [], 40, read, { attempts: 3 });
    expect(read).toHaveBeenCalledTimes(9);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const before = [[word('0xc000007b', 75)]];
      const lines = await recoverTextRows(image, image, before, 40, async () => { throw new Error('row failed'); });
      expect(textFromLines(lines, 40)).toBe('0xc000007b');
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});
