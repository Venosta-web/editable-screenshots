// npm run benchmark:ocr:compare — only checked-in synthetic fixtures, never a vault or a custom folder.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { Worker } from 'node:worker_threads';
import { recognitionVersion } from '../src/imageText.ts';
import { languageDataRelease } from '../src/ocr/languageFiles.ts';
import { windowsPrepare } from '../src/ocr/prepare.ts';
import { comparisonCases, comparisonTables, windowsUnavailable } from './ocr-comparison.ts';

const require = createRequire(import.meta.url);
const folder = new URL('../tests/fixtures/ocr/', import.meta.url);
const manifest = async name => JSON.parse(await readFile(new URL(name, folder), 'utf8'));
const { values: { candidates, reverse, 'scale-cap': scaleCap } } = parseArgs({
  options: { candidates: { type: 'boolean' }, reverse: { type: 'boolean' }, 'scale-cap': { type: 'boolean' } },
});
if (candidates && scaleCap) throw new Error('Choose either --candidates or --scale-cap');
if (reverse && !candidates && !scaleCap) throw new Error('--reverse needs --candidates or --scale-cap');
const cases = comparisonCases(await manifest('quality-cases.json'), await manifest('cases.json'),
  candidates || scaleCap ? await manifest('exact-cases.json') : []);

// Vary one Windows preparation setting at a time, then both. Leave the two plugin defaults untouched.
const paths = [{ name: 'Windows OCR', windows: true }];
if (candidates || scaleCap) paths.push({ name: '3× cap', windows: true, prepare: { ...windowsPrepare, maxScale: 3 } });
if (scaleCap) paths.push({ name: 'Selective 3×', windows: true, selective: true });
if (candidates) {
  paths.push(
    { name: 'Invert dark', windows: true, prepare: { ...windowsPrepare, invertDark: true } },
    { name: 'Both', windows: true, prepare: { ...windowsPrepare, maxScale: 3, invertDark: true } },
  );
}
paths.push({ name: 'Tesseract', windows: false });
if (reverse) paths.reverse();

function pluginRevision() {
  try {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: 'pipe' }).trim();
    const revision = git('rev-parse', 'HEAD');
    const changed = git('status', '--porcelain', '--', 'src', 'tests/fixtures/ocr', 'tesseract-core-fix.mjs', 'package-lock.json');
    return revision + (changed ? ' (modified plugin or fixtures)' : '');
  } catch {
    return 'unknown revision';
  }
}

// Inventory is outside both startup timers. WindowsOcr.start reports the actual tag independently.
function windowsLanguages() {
  if (process.platform !== 'win32') return null;
  try {
    const script = `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Runtime.WindowsRuntime
      [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]::AvailableRecognizerLanguages |
        Select-Object -ExpandProperty LanguageTag
    `;
    const tags = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', stdio: 'pipe', windowsHide: true, timeout: 30000 });
    return tags.trim().split(/\s+/).filter(Boolean);
  } catch {
    return null;
  }
}

const available = windowsLanguages();
let tesseractVersion;
try {
  tesseractVersion = require('tesseract.js/package.json').version;
} catch {
  tesseractVersion = null;
}
const unavailable = error => ({ error, scores: new Map(), missed: [] });

function run({ windows, prepare, selective }, cases, images) {
  if (windows) {
    if (process.platform !== 'win32') return unavailable('Windows OCR requires Windows');
    const reason = windowsUnavailable(cases[0].languages, available);
    if (reason) return unavailable(reason);
  } else if (!tesseractVersion) {
    return unavailable('Tesseract.js is missing');
  }
  return new Promise(resolve => {
    const worker = new Worker(new URL('./ocr-compare-worker.mjs', import.meta.url), {
      workerData: { windows, prepare, selective, cases, images },
    });
    const timer = setTimeout(() => {
      resolve(unavailable('engine timed out'));
      void worker.terminate();
    }, 300_000);
    worker.once('message', resolve);
    worker.once('error', () => resolve(unavailable('engine failed')));
    worker.once('exit', () => {
      clearTimeout(timer);
      resolve(unavailable('engine stopped without results'));
    });
  });
}

const groups = [];
for (const [order, fixtures] of Map.groupBy(cases, entry => entry.languages.join('+'))) {
  const images = new Map();
  for (const { file } of fixtures) images.set(file, await readFile(new URL(file, folder)));
  const runs = {};
  for (const path of paths) {
    console.error(`${path.name} (${order}), ${fixtures.length} Screenshots`);
    const result = await run(path, fixtures, images);
    if (result.error) process.exitCode = 1;
    runs[path.name] = result;
  }
  groups.push({ cases: fixtures, runs });
}

const report = [
  '# Windows OCR and bundled Tesseract', '',
  `- ${os.version()} (build ${os.release()}), ${os.arch()}, Node ${process.version}`,
  ...(scaleCap ? [`- Processor — ${os.cpus()[0]?.model ?? 'unknown'}`] : []),
  `- Editable Screenshots ${require('../package.json').version}, revision \`${pluginRevision()}\`, Recognition version ${recognitionVersion}`,
  `- Windows OCR languages available — ${available ? available.join(', ') || 'none' : 'unavailable'}`,
  `- Tesseract.js ${tesseractVersion ?? 'unavailable'}, ${languageDataRelease}`,
  `- ${cases.length} synthetic Screenshots, counted once each`, '',
  ...(candidates ? [
    'Windows OCR uses the plugin defaults. The three Windows candidates raise the scale cap from 2× to 3×,',
    'enable dark-theme preparation or do both. Tesseract uses its own plugin defaults.',
    'Each language group runs in column order. Excluded text on any read invalidates that total.', '',
  ] : []),
  ...(scaleCap ? [
    'The 3× cap applies to all Windows inputs. Selective 3× raises the cap only for English-only reads',
    'when the entire prepared image fits the 4000 px target at 3×. All other inputs use the Windows defaults.',
    'Each language group runs in column order. Excluded text on any read invalidates that total.', '',
  ] : []),
  comparisonTables(groups), '',
].join('\n');
await mkdir('ocr-benchmark/out', { recursive: true });
const filename = scaleCap ? 'scale-cap' : candidates ? 'candidates' : 'comparison';
await writeFile(`ocr-benchmark/out/${filename}${reverse ? '-reversed' : ''}.md`, report);
console.log(report);
