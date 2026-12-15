import { describe, expect, it, vi } from 'vitest';
import { comparisonCases, comparisonTables, measure, repeats, total, windowsUnavailable } from '../scripts/ocr-comparison';

const dialog = { file: 'dialog.png', words: 'Über Filter', languages: ['eng', 'deu'] };
const search = { ...dialog, phrases: ['filter ÜBER', 'Filter.xlsx'] };
const cases = comparisonCases([dialog], [search]);
const pixels = () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) });

function engine(language: string) {
  return {
    start: vi.fn().mockResolvedValue(language),
    read: vi.fn().mockResolvedValue('Über Filter'),
    terminate: vi.fn().mockResolvedValue(undefined),
  };
}

describe('same-device OCR comparison', () => {
  it('uses the union of both lists once, preserving phrases and the plugin reading order', () => {
    const other = { ...search, file: 'other.png' };
    const merged = comparisonCases([dialog], [search, other]);
    expect(merged.map(entry => entry.file)).toEqual(['dialog.png', 'other.png']);
    expect(merged[0]).toEqual({ ...search, languages: ['deu', 'eng'] });
    expect(() => comparisonCases([dialog], [{ ...search, words: 'Different' }])).toThrow('Conflicting');
    expect(() => comparisonCases([dialog], [{ ...search, languages: ['eng'] }])).toThrow('Conflicting');
  });

  it('scores one read per Screenshot, separating search terms from exact words and counting duplicate extras', async () => {
    const reader = engine('de-DE');
    reader.read.mockResolvedValueOnce('warm-up').mockResolvedValue('FILTERUNG über Über\n!!!');
    const run = await measure(reader, cases, pixels, true);
    expect(reader.start).toHaveBeenCalledExactlyOnceWith(['deu', 'eng']);
    expect(reader.read).toHaveBeenCalledTimes(1 + repeats);
    expect(reader.terminate).toHaveBeenCalledOnce();
    expect(run.missed).toEqual(['dialog.png — Filter.xlsx']);
    expect(run.scores.get(dialog.file)).toMatchObject({
      hits: 1, phrases: 2, found: 1, expected: 2, accented: { found: 1, expected: 1 }, extra: 2, junk: 1,
    });
    const english = await measure(engine('eng'), [{ file: 'other.png', words: 'Filter', languages: ['eng'] }], pixels, false);
    expect(total([run, english])).toMatchObject({
      hits: 1, phrases: 2, found: 2, expected: 3, accented: { found: 1, expected: 1 }, extra: 3, junk: 1,
    });
  });

  it('times startup and the mean of repeated reads separately, excluding warm-up and decoding', async () => {
    vi.useFakeTimers();
    try {
      const reader = engine('eng');
      reader.start.mockImplementation(() => { vi.advanceTimersByTime(100); return Promise.resolve('eng'); });
      reader.read.mockImplementationOnce(() => { vi.advanceTimersByTime(200); return Promise.resolve(''); })
        .mockImplementation(() => { vi.advanceTimersByTime(10); return Promise.resolve('Filter'); });
      const run = await measure(reader, cases, () => { vi.advanceTimersByTime(50); return pixels(); }, false);
      expect(run.startupMs).toBe(100);
      expect(total([run])?.ms).toBe(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it('detects an unavailable inventory, missing Windows languages and user-profile substitutions', async () => {
    expect(windowsUnavailable(['eng'], null)).toContain('check failed');
    expect(windowsUnavailable(['eng'], [])).toContain('missing Windows OCR language en');
    expect(windowsUnavailable(['deu', 'eng'], ['en-US'])).toContain('missing Windows OCR language de');
    expect(windowsUnavailable(['deu', 'eng'], ['de-AT', 'en-US'])).toBeUndefined();

    const reader = engine('en-US');
    const windows = await measure(reader, cases, pixels, true);
    expect(reader.read).not.toHaveBeenCalled();
    expect(reader.terminate).toHaveBeenCalledOnce();
    const tesseract = await measure(engine('deu+eng'), cases, pixels, false);
    const report = comparisonTables([{ cases, windows, tesseract }]);
    expect(report).toContain('requested de, Windows selected en-US instead');
    expect(report).toContain('| Search phrases | Incomplete | 1/2 |');
    expect(report).toContain('| dialog.png | n/a · 1/2 |');
  });

  it('keeps failures out of totals and local error details out of the report', async () => {
    const reader = engine('de-DE');
    reader.start.mockRejectedValueOnce(new Error('private path'));
    const windows = await measure(reader, cases, pixels, true);
    reader.read.mockResolvedValueOnce('warm-up').mockRejectedValueOnce(new Error('private path'));
    const tesseract = await measure(reader, cases, pixels, false);
    const report = comparisonTables([{ cases, windows, tesseract }]);
    expect(report).toContain('failed during startup');
    expect(report).toContain('failed during reading dialog.png');
    expect(report).toContain('| Exact words | Incomplete | Incomplete |');
    expect(report).not.toContain('private path');
    expect(reader.terminate).toHaveBeenCalledTimes(2);
  });
});
