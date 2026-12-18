import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scoreExact } from '../scripts/ocr-exact-score';
import type { Area } from '../src/ocr/prepare';

describe('Exact OCR terms', () => {
  it.each([
    ['Geräte', 'Gerate'], ['Muller', 'Müller'], ['server01', 'server10'], ['server01', 'serverol'],
    ['Report_2027.xlsx', 'Report_2027xlsx'], ['ERR_IO-1042', 'ERR-IO-1042'],
    ['C:\\Logs\\agent.log', 'C:/Logs/agent.log'], ['-Port', '-port'], ['host.test', 'host.test:'],
  ])('counts a wrong %s even with another correct occurrence', (expected, actual) => {
    expect(scoreExact(`${actual} and ${expected}`, `${expected} and ${expected}`)).toEqual({
      found: 2, expected: 3, missed: [], wrong: [{ expected, actual }], extra: [], excluded: [],
    });
  });

  it('keeps swapped lookalikes distinct, even when both spellings appear', () => {
    const result = scoreExact('serverol server01', 'server01 serverol');
    expect(result.found).toBe(0);
    expect(result.wrong).toHaveLength(2);
  });

  it('distinguishes omissions, repetitions and noise while allowing whitespace and canonical Unicode', () => {
    const result = scoreExact('U\u0308ber\nHost server01 server01 !!!', 'Über Geräte Host server01');
    expect(result).toEqual({
      found: 3, expected: 4, missed: ['Geräte'], wrong: [], extra: ['server01', '!!!'], excluded: [],
    });
    expect(scoreExact('Müller', 'Müller Müller').missed).toEqual(['Müller']);
  });

  it('flags excluded readings independently of substitutions and noise', () => {
    const result = scoreExact('Host SERVEROL! id=8448', 'Host server01', ['serverol', '8448']);
    expect(result.found).toBe(1);
    expect(result.excluded).toEqual(['SERVEROL!', 'id=8448']);
    expect(() => scoreExact('inside', 'inside', ['inside'])).toThrow('Excluded');
  });
});

interface Fixture {
  file: string;
  words: string;
  area?: Area;
  excluded?: string[];
}

const folder = new URL('./fixtures/ocr/', import.meta.url);
const cases = JSON.parse(readFileSync(new URL('exact-cases.json', folder), 'utf8')) as Fixture[];

// Use the benchmark's actual decoder, area selection, bundled worker and output filters on Linux CI.
function benchmark(fixtures: Fixture[], check: (directory: string, status: number | null, log: string) => void) {
  const directory = mkdtempSync(path.join(tmpdir(), 'ocr-exact-'));
  try {
    for (const { file } of fixtures) copyFileSync(new URL(file, folder), path.join(directory, file));
    writeFileSync(path.join(directory, 'exact-cases.json'), JSON.stringify(fixtures));
    const run = spawnSync(process.execPath, [
      '--experimental-strip-types', 'scripts/ocr-benchmark.mjs', '--exact', '--save', directory,
    ], { encoding: 'utf8', timeout: 45_000 });
    if (run.error) throw run.error;
    check(directory, run.status, run.stdout + run.stderr);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('Shared OCR benchmark', () => {
  it.each(['29-recognition-area.png', '30-crop.png', '31-pixelation.png'])(
    'gives no credit for the excluded row in %s', file => {
      const { words, excluded } = cases.find(entry => entry.file === file)!;
      const clean = scoreExact(words, words, excluded);
      expect(clean.found).toBe(clean.expected);
      expect(clean.excluded).toEqual([]);
      const leaked = scoreExact(excluded!.join(' '), words, excluded);
      expect(leaked.found).toBe(0);
      expect(leaked.excluded).toEqual(excluded);
    },
  );

  it('holds the Tesseract baseline per Screenshot and never reads excluded text', () => {
    // Maximum missed, wrong and extra terms respectively. Other fixtures read perfectly.
    const limits: Record<string, [number, number, number]> = {
      '27-terminal-dark.png': [0, 2, 0],
      '27-terminal-dark.jpg': [2, 0, 0],
      '28-files-light.png': [0, 5, 2],
      '28-files-light.jpg': [0, 5, 3],
      '29-recognition-area.png': [1, 0, 0],
      '30-crop.png': [1, 0, 0],
    };
    benchmark(cases, (directory, status, log) => {
      expect(status, log).toBe(0);
      for (const { file, words, excluded } of cases) {
        const text = readFileSync(path.join(directory, 'out', file + '.txt'), 'utf8');
        const result = scoreExact(text, words, excluded);
        const [missed, wrong, extra] = limits[file] ?? [0, 0, 0];
        expect(result.missed.length, file).toBeLessThanOrEqual(missed);
        expect(result.wrong.length, file).toBeLessThanOrEqual(wrong);
        expect(result.extra.length, file).toBeLessThanOrEqual(extra);
        expect(result.excluded, file).toEqual([]);
      }
    });
  }, 50_000);

  it('fails on the tempting row when the Text recognition area is deliberately removed', () => {
    const fixture = cases.find(entry => entry.area)!;
    benchmark([{ ...fixture, area: undefined }], (_directory, status, log) => {
      expect(status, log).toBe(1);
      expect(log).toContain('EXCLUDED: serverol · 8448');
    });
  }, 50_000);
});
