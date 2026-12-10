// Measures OCR with the plugin's preparation and engines (ADR 0011).
//   npm run benchmark:ocr  scores the checked-in quality fixtures, using bundled Tesseract and local Language data.
// With --quality, a custom folder needs quality-cases.json with each Screenshot's file, languages and words.
//   node scripts/ocr-benchmark.mjs [folder, default ocr-benchmark] [--engine tesseract|windows] [--only <name part>]
//        [--target <px>] [--max-scale <n>] [--max-side <px>] [--min-confidence <0-100>] [--psm <mode>] [--save]
//        [--second <code|none>]
// --psm reads with that one layout mode instead of the plugin's sparse-text and automatic readings (ADR 0017).
// Each Screenshot is read in the plugin's order of its languages. --second reads every Screenshot as a user with that
// second language would, so English Screenshots can be checked against a German reading order too.
// Render the self-made Screenshots first with `node scripts/render-ocr-scenes.mjs`. Any folder works that holds
// images and a cases.json: [{ file, languages, phrases, words? }], where `words` is every word the image really shows.
//   Recall:  the share of phrases Search would find: every space-separated term of the phrase appears somewhere in
//            the Recognized text, ignoring case, as in Obsidian's Search.
//   Garbage: the share of recognized words the image doesn't show. Only images with `words` count.
// `--engine windows` needs Windows; it runs the same PowerShell process the plugin starts.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { createWorker } from 'tesseract.js';
import { languageFiles } from '../src/ocr/languageFiles.ts';
import { prepareForOcr, tesseractMinConfidence, tesseractPrepare, textFromLines, toRgba, windowsPrepare } from '../src/ocr/prepare.ts';
import { readingOrder } from '../src/ocr/readingOrder.ts';
import { readTesseractLines, tesseractLayouts, tesseractOem } from '../src/ocr/tesseract.ts';
import { WindowsOcr } from '../src/ocr/windowsOcr.ts';
import { scoreQuality } from './ocr-quality-score.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engine: { type: 'string', default: 'tesseract' },
    only: { type: 'string' },
    target: { type: 'string' },
    'max-scale': { type: 'string' },
    'max-side': { type: 'string' },
    'min-confidence': { type: 'string' },
    psm: { type: 'string' },
    quality: { type: 'boolean', default: false },
    save: { type: 'boolean', default: false },
    second: { type: 'string' },
  },
});
if (!['tesseract', 'windows'].includes(values.engine)) throw new Error(`Unknown OCR engine: ${values.engine}`);
const windows = values.engine === 'windows';
const preset = windows ? windowsPrepare : tesseractPrepare;
const prepare = {
  targetSide: Number(values.target ?? preset.targetSide),
  maxScale: Number(values['max-scale'] ?? preset.maxScale),
  maxSide: Number(values['max-side'] ?? preset.maxSide),
};
const minConfidence = Number(values['min-confidence'] ?? (windows ? 0 : tesseractMinConfidence));
const folder = path.resolve(positionals[0] ?? (values.quality ? 'tests/fixtures/ocr' : 'ocr-benchmark'));
const manifest = values.quality ? 'quality-cases.json' : 'cases.json';
const cases = JSON.parse(await readFile(path.join(folder, manifest), 'utf8'))
  .filter((entry) => !values.only || entry.file.includes(values.only));
if (!cases.length) throw new Error(`No Screenshots match in ${manifest}`);
if (values.quality && cases.some(({ words }) => typeof words !== 'string' || !/[\p{L}\p{N}]/u.test(words))) {
  throw new Error(`Each Screenshot in ${manifest} needs expected words`);
}

const require = createRequire(import.meta.url);
const bundledWorkerPath = fileURLToPath(new URL('./ocr-bundled-worker.mjs', import.meta.url));
const langPath = path.join(folder, '.lang');
const languageSource = (code) => require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`);

async function loadLanguage(code) {
  const data = await readFile(languageSource(code));
  if (createHash('sha256').update(data).digest('hex') !== languageFiles[code]?.sha256) {
    throw new Error(`Installed OCR Language data does not match the plugin's release for ${code}`);
  }
  return { code, data };
}

async function stageLanguage(code) {
  await mkdir(langPath, { recursive: true });
  const target = path.join(langPath, `${code}.traineddata.gz`);
  if (!existsSync(target)) await copyFile(languageSource(code), target);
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

let worker = null;
let workerLanguages = '';
const windowsOcr = windows ? new WindowsOcr() : null;
async function read(png, languages) {
  if (windowsOcr) return windowsOcr.recognize(languages, png);
  if (languages.join('+') !== workerLanguages) {
    await worker?.terminate();
    worker = null;
    const options = { cacheMethod: 'none', gzip: true };
    if (values.quality) {
      const data = await Promise.all(languages.map(loadLanguage));
      worker = await createWorker(data, tesseractOem, { ...options, workerPath: bundledWorkerPath });
    } else {
      await Promise.all(languages.map(stageLanguage));
      worker = await createWorker(languages, tesseractOem, { ...options, langPath });
    }
    workerLanguages = languages.join('+');
  }
  return readTesseractLines(worker, png, values.psm === undefined ? tesseractLayouts : [values.psm]);
}

const outDir = values.quality && !positionals[0]
  ? path.resolve('ocr-benchmark', 'out')
  : path.join(folder, 'out');
const percent = (found, total) => (total ? 100 * found / total : 0).toFixed(1);
const formatQuality = ({ found, expected, junk, accented }) =>
  `word recall ${percent(found, expected)}% (${found}/${expected}) | accented ${accented.found}/${accented.expected} | junk lines ${junk}`;

let phrasesTotal = 0, phrasesFound = 0, wordsTotal = 0, garbageTotal = 0, seconds = 0;
const qualityTotal = { found: 0, expected: 0, junk: 0, accented: { found: 0, expected: 0 } };
try {
  if (values.save) await mkdir(outDir, { recursive: true });
  for (const entry of cases) {
    const second = values.second ?? (entry.languages ?? []).find((code) => code !== 'eng') ?? 'none';
    const languages = readingOrder(second === 'none' ? ['eng'] : ['eng', second]);
    if (windowsOcr) await windowsOcr.start(languages);
    const started = performance.now();
    const png = encode(prepareForOcr(decode(await readFile(path.join(folder, entry.file)), entry.file), prepare));
    const text = textFromLines(await read(png, languages), minConfidence);
    const label = `${entry.file} (${languages.join('+')})`.padEnd(44);
    let output = text;
    if (values.quality) {
      const result = scoreQuality(text, entry.words);
      qualityTotal.found += result.found;
      qualityTotal.expected += result.expected;
      qualityTotal.junk += result.junk;
      qualityTotal.accented.found += result.accented.found;
      qualityTotal.accented.expected += result.accented.expected;
      console.log(`${label} ${formatQuality(result)}`);
    } else {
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
      const missed = result.missed.length ? `  missed: ${result.missed.join(' · ')}` : '';
      console.log(`${label} ${String(result.found.length).padStart(2)}/${entry.phrases.length} phrases  ${garbage.padEnd(16)} ${elapsed.toFixed(1)} s${missed}`);
      output += `\n\n--- garbage ---\n${(result.garbage ?? []).join(' ')}`;
    }
    if (values.save) {
      await writeFile(path.join(outDir, `${entry.file}.txt`), `${output}\n`);
      await writeFile(path.join(outDir, `${entry.file}.prepared.png`), png);
    }
  }
} finally {
  windowsOcr?.terminate();
  await worker?.terminate();
}
if (values.quality) {
  console.log(`\n${'Total'.padEnd(44)} ${formatQuality(qualityTotal)}`);
} else {
  console.log(`\nRecall ${percent(phrasesFound, phrasesTotal)} % (${phrasesFound}/${phrasesTotal})   Garbage ${percent(garbageTotal, wordsTotal)} % (${garbageTotal}/${wordsTotal})   ${seconds.toFixed(1)} s`);
}
