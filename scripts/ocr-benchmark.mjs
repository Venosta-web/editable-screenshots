// Measures OCR with the plugin's preparation and engines (ADR 0011).
//   npm run benchmark:ocr  scores the checked-in quality fixtures, using bundled Tesseract and local Language data.
// With --quality, a custom folder needs quality-cases.json with each Screenshot's file, languages and words.
//   node scripts/ocr-benchmark.mjs [folder, default ocr-benchmark] [--engine tesseract|windows] [--only <name part>]
//        [--x-height <px>] [--target <px>] [--max-scale <n>] [--max-side <px>] [--max-pixels <n>]
//        [--invert yes|no]
//        [--min-confidence <0-100>] [--psm <mode>] [--save]
//        [--second <code|none>]
// Each Screenshot is read in the plugin's order of its languages. --second reads every Screenshot as a user with that
// second language would, so English Screenshots can be checked against a German reading order too.
// Render the self-made Screenshots first with `node scripts/render-ocr-scenes.mjs`. Any folder works that holds
// images and a cases.json: [{ file, languages, phrases, words? }], where `words` is every word the image really shows.
//   Recall:  the share of phrases Search would find: every space-separated term of the phrase appears somewhere in
//            the Recognized text, ignoring case, as in Obsidian's Search.
//   Garbage: the share of recognized words the image doesn't show. Only images with `words` count.
// `--engine windows` needs Windows; it runs the same PowerShell process the plugin starts.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { tesseractMinConfidence, tesseractPrepare, windowsPrepare } from '../src/ocr/prepare.ts';
import { readingOrder } from '../src/ocr/readingOrder.ts';
import { benchmarkEngine, decode, encode } from './ocr-benchmark-engine.mjs';
import { foundPhrases, scoreQuality } from './ocr-quality-score.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    engine: { type: 'string', default: 'tesseract' },
    only: { type: 'string' },
    'x-height': { type: 'string' },
    target: { type: 'string' },
    'max-scale': { type: 'string' },
    'max-side': { type: 'string' },
    'max-pixels': { type: 'string' },
    invert: { type: 'string' },
    'min-confidence': { type: 'string' },
    psm: { type: 'string' },
    quality: { type: 'boolean', default: false },
    'check-limits': { type: 'boolean', default: false },
    save: { type: 'boolean', default: false },
    second: { type: 'string' },
  },
});
if (!['tesseract', 'windows'].includes(values.engine)) throw new Error(`Unknown OCR engine: ${values.engine}`);
const windows = values.engine === 'windows';
const preset = windows ? windowsPrepare : tesseractPrepare;
const prepare = {
  xHeight: values['x-height'] ? Number(values['x-height']) : preset.xHeight,
  targetSide: Number(values.target ?? preset.targetSide),
  maxScale: Number(values['max-scale'] ?? preset.maxScale),
  maxSide: Number(values['max-side'] ?? preset.maxSide),
  maxPixels: Number(values['max-pixels'] ?? preset.maxPixels),
  invertDark: values.invert === undefined ? preset.invertDark : values.invert === 'yes',
};
const minConfidence = Number(values['min-confidence'] ?? (windows ? 0 : tesseractMinConfidence));
const folder = path.resolve(positionals[0] ?? (values.quality ? 'tests/fixtures/ocr' : 'ocr-benchmark'));
const manifest = values.quality ? 'quality-cases.json' : 'cases.json';
const cases = JSON.parse(await readFile(path.join(folder, manifest), 'utf8'))
  .filter((entry) => !values.only || entry.file.includes(values.only));
if (!cases.length) throw new Error(`No Screenshots match in ${manifest}`);
if (values['check-limits'] && (!values.quality || cases.length !== 1 || windows)) {
  throw new Error('--check-limits needs one Tesseract quality fixture in a fresh process');
}
if (values.quality && cases.some(({ words }) => typeof words !== 'string' || !/[\p{L}\p{N}]/u.test(words))) {
  throw new Error(`Each Screenshot in ${manifest} needs expected words`);
}

// Words split at anything that isn't a letter or digit, so `invoiceTotal(items` counts as two real words.
const wordsIn = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function score(text, { phrases, words }) {
  const found = foundPhrases(text, phrases);
  const recognized = wordsIn(text);
  const truth = words ? new Set(wordsIn(words)) : null;
  return {
    found,
    missed: phrases.filter((phrase) => !found.includes(phrase)),
    garbage: truth ? recognized.filter((word) => !truth.has(word)) : null,
    recognized: recognized.length,
  };
}

const engine = await benchmarkEngine({
  windows, prepare, minConfidence, psm: values.psm,
  langPath: values.quality ? undefined : path.join(folder, '.lang'),
});
let active = '';

const outDir = values.quality && !positionals[0]
  ? path.resolve('ocr-benchmark', 'out')
  : path.join(folder, 'out');
const percent = (found, total) => (total ? 100 * found / total : 0).toFixed(1);
const formatQuality = ({ found, expected, extra, junk, accented }) =>
  `word recall ${percent(found, expected)}% (${found}/${expected}) | accented ${accented.found}/${accented.expected} | extra words ${extra} | junk lines ${junk}`;

let phrasesTotal = 0, phrasesFound = 0, wordsTotal = 0, garbageTotal = 0, seconds = 0;
const qualityTotal = { found: 0, expected: 0, extra: 0, junk: 0, accented: { found: 0, expected: 0 } };
try {
  if (values.save) await mkdir(outDir, { recursive: true });
  for (const entry of cases) {
    const second = values.second ?? (entry.languages ?? []).find((code) => code !== 'eng') ?? 'none';
    const languages = readingOrder(second === 'none' ? ['eng'] : ['eng', second]);
    const pixels = decode(await readFile(path.join(folder, entry.file)), entry.file);
    let started = performance.now();
    if (active !== languages.join('+')) {
      await engine.terminate();
      await engine.start(languages);
      active = languages.join('+');
    }
    // Preserve the single-engine benchmark's historical timing (Tesseract includes worker startup).
    if (windows) started = performance.now();
    let dimensions, png;
    const text = await engine.read(pixels, (image) => {
      const bytes = encode(image);
      // The first encoded image is the full page. Later images are individual retries.
      dimensions ??= `${image.width}×${image.height}`;
      if (values.save) png ??= bytes;
      return bytes;
    });
    const elapsed = (performance.now() - started) / 1000;
    seconds += elapsed;
    const label = `${entry.file} (${languages.join('+')})`.padEnd(44);
    let output = text;
    if (values.quality) {
      const result = scoreQuality(text, entry.words);
      qualityTotal.found += result.found;
      qualityTotal.expected += result.expected;
      qualityTotal.extra += result.extra;
      qualityTotal.junk += result.junk;
      qualityTotal.accented.found += result.accented.found;
      qualityTotal.accented.expected += result.accented.expected;
      console.log(`${label} ${formatQuality(result)} | ${dimensions} ${elapsed.toFixed(1)} s`);
    } else {
      const result = score(text, entry);
      phrasesTotal += entry.phrases.length;
      phrasesFound += result.found.length;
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
  await engine.terminate();
}
if (values.quality) {
  console.log(`\n${'Total'.padEnd(44)} ${formatQuality(qualityTotal)} | ${seconds.toFixed(1)} s`);
  // Peak memory of the whole process, the Tesseract worker thread included.
  const peakMB = Math.round(process.resourceUsage().maxRSS / 1024);
  console.log(`Peak memory ${peakMB} MB`);
  if (values['check-limits'] && (seconds >= 10 || peakMB >= 350)) {
    console.error('Dense OCR must take under 10 seconds and peak below 350 MB (CONTRIBUTING.md).');
    process.exitCode = 1;
  }
} else {
  console.log(`\nRecall ${percent(phrasesFound, phrasesTotal)} % (${phrasesFound}/${phrasesTotal})   Garbage ${percent(garbageTotal, wordsTotal)} % (${garbageTotal}/${wordsTotal})   ${seconds.toFixed(1)} s`);
}
