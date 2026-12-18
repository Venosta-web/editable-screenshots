import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { describe, expect, it, vi } from 'vitest';
import {
  comparisonCases, comparisonTables, measure, repeats, selectiveScale, total, windowsUnavailable, type Fixture, type Run,
} from '../scripts/ocr-comparison';
import { areaMargin, windowsPrepare } from '../src/ocr/prepare';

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
      for (const ms of [200, 8, 10, 12]) {
        reader.read.mockImplementationOnce(() => { vi.advanceTimersByTime(ms); return Promise.resolve('Filter'); });
      }
      const run = await measure(reader, cases, () => { vi.advanceTimersByTime(50); return pixels(); }, false);
      expect(run.startupMs).toBe(100);
      expect(total([run])).toMatchObject({ ms: 10, reads: [8, 10, 12] });
      expect(total([run, run])).toMatchObject({ ms: 20, reads: [16, 20, 24] });
      const slower = engine('de-DE');
      slower.read.mockImplementation(() => { vi.advanceTimersByTime(21); return Promise.resolve('Filter'); });
      const candidate = await measure(slower, cases, pixels, true);
      const report = comparisonTables([{
        cases: comparisonCases([], [], [dialog]), runs: { Candidate: candidate, 'Windows OCR': run },
      }]);
      expect(report).toContain('| Relative to Windows OCR | 2.100× | 1.000× |');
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
    const report = comparisonTables([{ cases, runs: { 'Windows OCR': windows, Tesseract: tesseract } }]);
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
    const report = comparisonTables([{ cases, runs: { 'Windows OCR': windows, Tesseract: tesseract } }]);
    expect(report).toContain('failed during startup');
    expect(report).toContain('failed during reading dialog.png');
    expect(report).toContain('| Exact words | Incomplete | Incomplete |');
    expect(report).not.toContain('private path');
    expect(reader.terminate).toHaveBeenCalledTimes(2);
  });
});

describe('Windows preparation candidates', () => {
  it('keeps the original scale for second languages and images too large for a full 3× enlargement', () => {
    const small = { width: 500, height: 215 };
    expect(selectiveScale(['deu', 'eng'], small)).toEqual(windowsPrepare);
    expect(selectiveScale(['eng', 'fra'], small)).toEqual(windowsPrepare);
    expect(selectiveScale(['eng'], { width: 1920, height: 1080 })).toEqual(windowsPrepare);
    expect(selectiveScale(['eng'], { width: 720, height: 1334 })).toEqual(windowsPrepare);
    expect(selectiveScale(['eng'], { width: 1333, height: 720 })).toEqual({ ...windowsPrepare, maxScale: 3 });
    expect(selectiveScale(['eng'], small)).toEqual({ ...windowsPrepare, maxScale: 3 });
  });

  const folder = new URL('./fixtures/ocr/', import.meta.url);
  const manifest = (name: string) => JSON.parse(readFileSync(new URL(`${name}.json`, folder), 'utf8')) as Fixture[];

  it.skipIf(process.platform !== 'win32')('reads every German dialog word and adds none with selective scaling', async t => {
    const fixture = comparisonCases(manifest('quality-cases'), []).find(f => f.file === '19-german-dialog.png')!;
    const images = new Map([[fixture.file, readFileSync(new URL(fixture.file, folder))]]);
    const worker = new Worker(new URL('../scripts/ocr-compare-worker.mjs', import.meta.url), {
      execArgv: ['--experimental-strip-types'],
      workerData: { windows: true, selective: true, cases: [fixture], images },
    });
    try {
      const [run] = await once(worker, 'message') as [Run];
      if (run.error?.startsWith('requested de,') || run.error === 'failed during startup') {
        t.skip('German Windows OCR unavailable');
      }
      expect(run.error).toBeUndefined();
      const score = run.scores.get(fixture.file)!;
      expect(score.found).toBe(score.expected);
      expect(score.accented.found).toBe(score.accented.expected);
      expect(score.extra).toBe(0);
      expect(score.junk).toBe(0);
    } finally {
      await worker.terminate();
    }
  }, 30_000);

  const area = { x: 1, y: 0, w: 1, h: 1 };
  const image = () => ({ width: 2, height: 1, data: new Uint8ClampedArray([0, 0, 0, 0, 1, 1, 1, 1]) });
  const scoped = comparisonCases([], [], [{
    file: 'area.png', languages: ['eng'], words: 'Host server01', area, excluded: ['serverol'],
  }]);

  it('counts the shared images once and requires identifiers to come from the transcription', () => {
    const fixtures = comparisonCases(manifest('quality-cases'), manifest('cases'), manifest('exact-cases'));
    expect(fixtures).toHaveLength(26);
    for (const fixture of fixtures) {
      for (const term of fixture.identifiers ?? []) expect(fixture.words.split(/\s+/)).toContain(term);
    }
    expect(() => comparisonCases([], [], [{ ...dialog, file: '../private.jpg' }])).toThrow('synthetic');
    expect(() => comparisonCases([dialog], [], [{ ...dialog, area }])).toThrow('Conflicting');
  });

  it('distinguishes identifier punctuation and repetitions from word recall, including in JPEGs', async () => {
    const reader = engine('de-DE');
    const input = comparisonCases([dialog], [], [{
      file: 'labels.jpg', languages: dialog.languages, words: 'Müller a-01.log a-01.log', identifiers: ['a-01.log'],
    }]);
    reader.read.mockResolvedValue('Müller a-01.log a_01.log');
    const run = await measure(reader, input, pixels, true);
    expect(run.scores.get('labels.jpg')).toMatchObject({
      found: 7, expected: 7, accented: { found: 1, expected: 1 }, extra: 0,
      terms: { found: 2, expected: 3, wrong: 1, extra: 0 }, identifiers: { found: 1, expected: 2 },
    });
    expect(total([run])).toMatchObject({ terms: { found: 2, expected: 3 }, identifiers: { found: 1, expected: 2 } });
    const report = comparisonTables([{ cases: input, runs: { Candidate: run } }]);
    expect(report).toContain('| Identifiers | 1/2 |');
    expect(report).toContain('| labels.jpg | Candidate | — | 7/7 | 1/1 |');
  });

  it.each([true, false])('limits warm-up and all reads to the area, including its repeated edges (Windows %s)', async windows => {
    const reader = engine(windows ? 'en-US' : 'eng');
    const run = await measure(reader, scoped, image, windows);
    expect(run.error).toBeUndefined();
    expect(reader.read).toHaveBeenCalledTimes(1 + repeats);
    const side = 1 + 2 * areaMargin;
    for (const [part] of reader.read.mock.calls) {
      expect(part).toEqual({ width: side, height: side, data: new Uint8ClampedArray(side * side * 4).fill(1) });
    }
    const empty = await measure(reader, scoped, pixels, windows);
    expect(empty.error).toContain('warm-up');
    expect(reader.read).toHaveBeenCalledTimes(1 + repeats);
  });

  it('checks excluded text even during the untimed warm-up', async () => {
    const reader = engine('en-US');
    reader.read.mockResolvedValueOnce('SERVEROL');
    const run = await measure(reader, scoped, image, true);
    expect(run.error).toContain('excluded text during warm-up');
    expect(reader.read).toHaveBeenCalledOnce();
    expect(total([run])).toBeUndefined();
  });

  it('invalidates only the leaking path even if the first scored read was clean', async () => {
    const reader = engine('en-US');
    reader.read.mockResolvedValueOnce('warm-up').mockResolvedValueOnce('Host server01').mockResolvedValue('id=SERVEROL!');
    const candidate = await measure(reader, scoped, image, true);
    expect(candidate.error).toContain('excluded text on area.png, read 2');
    expect(reader.terminate).toHaveBeenCalledOnce();
    const clean = await measure(engine('eng'), scoped, image, false);
    const report = comparisonTables([{ cases: scoped, runs: { Candidate: candidate, Tesseract: clean } }]);
    expect(report).toContain('| Exact terms | Incomplete | 0/2 |');
    expect(report).toContain('| area.png | Candidate | n/a |');
    expect(report).not.toContain('SERVEROL');
  });
});
