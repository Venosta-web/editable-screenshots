// Guards recognition quality on Linux CI, where only the Tesseract path runs (ADR 0011). The fixtures are self-made
// Screenshots rendered by scripts/render-ocr-scenes.mjs; the full benchmark is scripts/ocr-benchmark.mjs.
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createWorker, type Worker } from 'tesseract.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readingOrder } from '../src/ocr/readingOrder';
import { scoreQuality } from '../scripts/ocr-quality-score';
import { areaPixels, tesseractMinConfidence, textFromLines, toRgba, type Gray } from '../src/ocr/prepare';
import { readTesseractLines, readTesseractSelection, tesseractOem, tesseractParameters } from '../src/ocr/tesseract';

interface Case {
  file: string;
  languages: string[];
  words: string;
  phrases?: string[];
}

const folder = new URL('./fixtures/ocr/', import.meta.url);
const cases = JSON.parse(readFileSync(new URL('cases.json', folder), 'utf8')) as Case[];
const quality = JSON.parse(readFileSync(new URL('quality-cases.json', folder), 'utf8')) as Case[];
const require = createRequire(import.meta.url);

// Remaining misses and extra words on the pinned fixtures. Keep separate limits so one
// recovered label can't mask a new wrong identifier or an entire missing row elsewhere.
const allowedErrors: Record<string, { missing: number; extra: number }> = {
  '02-settings-dark.png': { missing: 0, extra: 3 },
  '10-cropped-dialog.png': { missing: 1, extra: 1 },
  '21-dense-full-window.png': { missing: 8, extra: 6 },
};

function fixturePixels(file: string) {
  const png = PNG.sync.read(readFileSync(new URL(file, folder)));
  return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
}

function encode(image: Gray) {
  const prepared = toRgba(image);
  const out = new PNG({ width: prepared.width, height: prepared.height });
  out.data = Buffer.from(prepared.data.buffer);
  return PNG.sync.write(out, { colorType: 0 });
}

async function readFixture(worker: Worker, entry: Case, failFirstRetry = false): Promise<string> {
  const pixels = fixturePixels(entry.file);
  let calls = 0;
  const lines = await readTesseractLines(worker, pixels, image => {
    if (failFirstRetry && ++calls === 2) return Buffer.from('invalid retry PNG');
    return encode(image);
  }, entry.languages);
  return textFromLines(lines, tesseractMinConfidence);
}

describe('Tesseract recognition of the OCR fixtures', () => {
  // Tesseract.js in Node reads Language data from a folder; passing it as { code, data } hits the bug workerFix.ts
  // fixes for the plugin's own worker.
  const langPath = mkdtempSync(path.join(tmpdir(), 'ocr-recall-'));
  const workers = new Map<string, Worker>();
  // Each fixture is read with its own languages, in the plugin's order, as in the benchmark.
  async function workerFor(fixtureLanguages: string[]): Promise<Worker> {
    const languages = readingOrder(fixtureLanguages);
    const key = languages.join('+');
    const known = workers.get(key);
    if (known) return known;
    const worker = await createWorker(languages, tesseractOem, { langPath, cacheMethod: 'none', gzip: true });
    await worker.setParameters(tesseractParameters);
    workers.set(key, worker);
    return worker;
  }
  beforeAll(() => {
    for (const code of ['eng', 'deu']) {
      copyFileSync(require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`), path.join(langPath, `${code}.traineddata.gz`));
    }
  });
  afterAll(async () => {
    for (const worker of workers.values()) await worker.terminate();
    rmSync(langPath, { recursive: true, force: true });
  });

  it('reads a temporary selection with punctuation, line breaks and German characters', async () => {
    const terminal = areaPixels(fixturePixels('04-terminal.png'), { x: 4, y: 189, w: 850, h: 62 }, 0)!;
    const command = await readTesseractSelection(await workerFor(['eng']), terminal, encode);
    expect(command).toContain('Restart-Service -Name WSearch\nRestart-Service :');
    expect(command).not.toContain('Test-NetConnection');
    const settings = areaPixels(fixturePixels('20-german-drive-properties.png'), { x: 17, y: 147, w: 280, h: 60 }, 0)!;
    const text = await readTesseractSelection(await workerFor(['deu', 'eng']), settings, encode);
    expect(text).toContain('Größe der Benutzeroberfläche:');
    expect(text).toContain('Dienstag, 4. März');
  }, 30_000);

  it('keeps automatic layout on the next screenshot after a failed single-line retry', async () => {
    // Let the real worker reject the bad image after applying its layout options.
    // An error handler stops Tesseract.js from also throwing outside the rejected promise.
    const errorHandler = vi.fn();
    const worker = await createWorker(['eng'], tesseractOem, { langPath, cacheMethod: 'none', gzip: true, errorHandler });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await worker.setParameters(tesseractParameters);
      const checklist = quality.find(entry => entry.file === '18-checklist.png')!;
      const tree = quality.find(entry => entry.file === '16-workspace-tree.png')!;
      const first = await readFixture(worker, checklist, true);
      expect(errorHandler).toHaveBeenCalledOnce();
      const retained = scoreQuality(first, checklist.words);
      expect(retained.found).toBe(retained.expected);
      const result = scoreQuality(await readFixture(worker, tree), tree.words);
      expect(result.found).toBe(result.expected);
    } finally {
      warn.mockRestore();
      await worker.terminate();
    }
  }, 30_000);

  it.each([...cases, ...quality.filter(entry => !cases.some(other => other.file === entry.file))])(
    'reads $file without adding spurious search terms', async entry => {
      const text = await readFixture(await workerFor(entry.languages), entry);
      for (const phrase of entry.phrases ?? []) {
        for (const term of phrase.split(/\s+/)) expect(text.toLowerCase(), phrase).toContain(term.toLowerCase());
      }
      if (quality.some(test => test.file === entry.file)) {
        const score = scoreQuality(text, entry.words);
        const limit = allowedErrors[entry.file] ?? { missing: 0, extra: 0 };
        expect(score.expected - score.found, text).toBeLessThanOrEqual(limit.missing);
        expect(score.accented.found, text).toBe(score.accented.expected);
        expect(score.junk, text).toBe(0);
        expect(score.extra, text).toBeLessThanOrEqual(limit.extra);
      }
      if (entry.file === '04-terminal.png') {
        expect(text).toContain('C:\\Users\\admin> Restart-Service -Name WSearch');
        expect(text).toContain('10.20.30.41');
        expect(text).toContain('ComputerName : fileserver01');
        expect(text).not.toMatch(/fileserver(?!01)/);
      }
      if (entry.file === '08-windows-settings-de-dark.png') expect(text.match(/Bluetooth und Geräte/g)).toHaveLength(2);
      if (entry.file === '10-cropped-dialog.png') expect(text).toContain('Projektplan 2027.xlsx');
    }, 30_000,
  );
});
