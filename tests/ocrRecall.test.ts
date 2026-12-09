// Guards recognition quality on Linux CI, where only the Tesseract path runs (ADR 0011). The fixtures are self-made
// Screenshots rendered by scripts/render-ocr-scenes.mjs; the full benchmark is scripts/ocr-benchmark.mjs.
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareForOcr, tesseractMinConfidence, tesseractPrepare, textFromLines, toRgba } from '../src/ocr/prepare';

interface Case {
  file: string;
  languages: string[];
  phrases: string[];
}

const folder = new URL('./fixtures/ocr/', import.meta.url);
const cases = JSON.parse(readFileSync(new URL('cases.json', folder), 'utf8')) as Case[];
const require = createRequire(import.meta.url);
// Measured when the fixtures were made: 27 of 29 phrases. One more may slip before the test fails.
const minimumFound = 26;

describe('Tesseract recognition of the OCR fixtures', () => {
  // Tesseract.js in Node reads Language data from a folder; passing it as { code, data } hits the bug workerFix.ts
  // fixes for the plugin's own worker.
  const langPath = mkdtempSync(path.join(tmpdir(), 'ocr-recall-'));
  const workers = new Map<string, Worker>();
  // Each fixture is read with its own languages, as in the benchmark.
  async function workerFor(languages: string[]): Promise<Worker> {
    const key = languages.join('+');
    const known = workers.get(key);
    if (known) return known;
    const worker = await createWorker(languages, OEM.LSTM_ONLY, { langPath, cacheMethod: 'none', gzip: true });
    // As the plugin sets it (src/ocr/engine.ts).
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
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

  it('finds the phrases Search would look for', async () => {
    let found = 0;
    const missed: string[] = [];
    for (const entry of cases) {
      const png = PNG.sync.read(readFileSync(new URL(entry.file, folder)));
      const prepared = toRgba(prepareForOcr({ width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) }, tesseractPrepare));
      const out = new PNG({ width: prepared.width, height: prepared.height });
      out.data = Buffer.from(prepared.data.buffer);
      const image = PNG.sync.write(out, { colorType: 0 });
      const { data } = await (await workerFor(entry.languages)).recognize(image, {}, { text: true, blocks: true });
      const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => line.words)));
      const text = textFromLines(lines, tesseractMinConfidence).toLowerCase();
      for (const phrase of entry.phrases) {
        if (phrase.toLowerCase().split(/\s+/).every((term) => text.includes(term))) found++;
        else missed.push(`${entry.file}: ${phrase}`);
      }
    }
    expect(found, `missed ${missed.join(' · ')}`).toBeGreaterThanOrEqual(minimumFound);
  }, 120_000);
});
