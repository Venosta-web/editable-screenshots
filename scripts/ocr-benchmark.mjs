// Measures how well OCR reads a folder of Screenshots, with the plugin's own preparation and engines (ADR 0011).
//   node scripts/ocr-benchmark.mjs [folder, default ocr-benchmark] [--engine tesseract|windows] [--only <name part>]
//        [--target <px>] [--max-scale <n>] [--max-side <px>] [--min-confidence <0-100>] [--psm <mode>] [--save]
// Render the self-made Screenshots first with `node scripts/render-ocr-scenes.mjs`. Any folder works that holds
// images and a cases.json: [{ file, languages, phrases, words? }], where `words` is every word the image really shows.
//   Recall:  the share of phrases Search would find: every space-separated term of the phrase appears somewhere in
//            the Recognized text, ignoring case, as in Obsidian's Search.
//   Garbage: the share of recognized words the image doesn't show. Only images with `words` count.
// `--engine windows` needs Windows; it runs the same PowerShell process the plugin starts.
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { createWorker, OEM } from 'tesseract.js';
import { prepareForOcr, tesseractMinConfidence, tesseractPrepare, textFromLines, toRgba, windowsPrepare } from '../src/ocr/prepare.ts';
import { WindowsOcr } from '../src/ocr/windowsOcr.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engine: { type: 'string', default: 'tesseract' },
    only: { type: 'string' },
    target: { type: 'string' },
    'max-scale': { type: 'string' },
    'max-side': { type: 'string' },
    'min-confidence': { type: 'string' },
    psm: { type: 'string', default: '3' },
    save: { type: 'boolean', default: false },
  },
});
const windows = values.engine === 'windows';
const preset = windows ? windowsPrepare : tesseractPrepare;
const prepare = {
  targetSide: Number(values.target ?? preset.targetSide),
  maxScale: Number(values['max-scale'] ?? preset.maxScale),
  maxSide: Number(values['max-side'] ?? preset.maxSide),
};
const minConfidence = Number(values['min-confidence'] ?? (windows ? 0 : tesseractMinConfidence));
const folder = path.resolve(positionals[0] ?? 'ocr-benchmark');

const require = createRequire(import.meta.url);
const langPath = path.join(folder, '.lang');
async function ensureLanguage(code) {
  await mkdir(langPath, { recursive: true });
  const target = path.join(langPath, `${code}.traineddata.gz`);
  if (!existsSync(target)) await copyFile(require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`), target);
}

function decode(bytes, file) {
  if (/\.png$/i.test(file)) {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length) };
  }
  const image = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
}

function encode(gray) {
  const rgba = toRgba(gray);
  return PNG.sync.write({ width: rgba.width, height: rgba.height, data: Buffer.from(rgba.data.buffer) }, { colorType: 0 });
}

// Words split at anything that isn't a letter or digit, so `invoiceTotal(items` counts as two real words.
const wordsIn = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function score(text, { phrases, words }) {
  const haystack = text.toLowerCase();
  const found = phrases.filter((phrase) => phrase.toLowerCase().split(/\s+/).every((term) => haystack.includes(term)));
  const recognized = wordsIn(text);
  const truth = words ? new Set(wordsIn(words)) : null;
  return {
    found,
    missed: phrases.filter((phrase) => !found.includes(phrase)),
    garbage: truth ? recognized.filter((word) => !truth.has(word)) : null,
    recognized: recognized.length,
  };
}

const cases = JSON.parse(await readFile(path.join(folder, 'cases.json'), 'utf8'))
  .filter((entry) => !values.only || entry.file.includes(values.only));

let worker = null;
let workerLanguages = '';
const windowsOcr = windows ? new WindowsOcr() : null;
async function read(png, languages) {
  if (windowsOcr) return windowsOcr.recognize(languages, png);
  if (languages.join('+') !== workerLanguages) {
    await worker?.terminate();
    for (const code of languages) await ensureLanguage(code);
    worker = await createWorker(languages, OEM.LSTM_ONLY, { langPath, cacheMethod: 'none', gzip: true });
    workerLanguages = languages.join('+');
  }
  await worker.setParameters({ tessedit_pageseg_mode: values.psm });
  const { data } = await worker.recognize(png, {}, { text: true, blocks: true });
  return (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => line.words)));
}

let phrasesTotal = 0, phrasesFound = 0, wordsTotal = 0, garbageTotal = 0, seconds = 0;
const outDir = path.join(folder, 'out');
if (values.save) await mkdir(outDir, { recursive: true });
for (const entry of cases) {
  const languages = entry.languages ?? ['eng'];
  // Starting the engine isn't counted: the plugin keeps it running between Screenshots.
  if (windowsOcr) await windowsOcr.start(languages);
  const started = performance.now();
  const png = encode(prepareForOcr(decode(await readFile(path.join(folder, entry.file)), entry.file), prepare));
  const text = textFromLines(await read(png, languages), minConfidence);
  const elapsed = (performance.now() - started) / 1000;
  const result = score(text, entry);
  phrasesTotal += entry.phrases.length;
  phrasesFound += result.found.length;
  seconds += elapsed;
  if (result.garbage) {
    wordsTotal += result.recognized;
    garbageTotal += result.garbage.length;
  }
  const garbage = result.garbage ? `${result.garbage.length}/${result.recognized} garbage` : '';
  console.log(`${entry.file.padEnd(34)} ${String(result.found.length).padStart(2)}/${entry.phrases.length} phrases  ${garbage.padEnd(16)} ${elapsed.toFixed(1)} s${result.missed.length ? `  missed: ${result.missed.join(' · ')}` : ''}`);
  if (values.save) {
    await writeFile(path.join(outDir, `${entry.file}.txt`), `${text}\n\n--- garbage ---\n${(result.garbage ?? []).join(' ')}\n`);
    await writeFile(path.join(outDir, `${entry.file}.prepared.png`), png);
  }
}
await worker?.terminate();
windowsOcr?.terminate();
const recall = phrasesFound / phrasesTotal;
const garbage = wordsTotal ? garbageTotal / wordsTotal : 0;
console.log(`\nRecall ${(recall * 100).toFixed(1)} % (${phrasesFound}/${phrasesTotal})   Garbage ${(garbage * 100).toFixed(1)} % (${garbageTotal}/${wordsTotal})   ${seconds.toFixed(1)} s`);
