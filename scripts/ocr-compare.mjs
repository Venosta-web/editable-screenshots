// npm run benchmark:ocr:compare — only checked-in synthetic fixtures, never a vault or a custom folder.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { recognitionVersion } from '../src/imageText.ts';
import { languageDataRelease } from '../src/ocr/languageFiles.ts';
import { comparisonCases, comparisonTables, windowsUnavailable } from './ocr-comparison.ts';

const require = createRequire(import.meta.url);
const folder = new URL('../tests/fixtures/ocr/', import.meta.url);
const manifest = async name => JSON.parse(await readFile(new URL(name, folder), 'utf8'));
const cases = comparisonCases(await manifest('quality-cases.json'), await manifest('cases.json'));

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

function run(windows, cases, images) {
  if (windows) {
    if (process.platform !== 'win32') return unavailable('Windows OCR requires Windows');
    const reason = windowsUnavailable(cases[0].languages, available);
    if (reason) return unavailable(reason);
  } else if (!tesseractVersion) {
    return unavailable('Tesseract.js is missing');
  }
  return new Promise(resolve => {
    const worker = new Worker(new URL('./ocr-compare-worker.mjs', import.meta.url), {
      workerData: { windows, cases, images },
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
  console.error(`Windows OCR (${order}), ${fixtures.length} Screenshots`);
  const windows = await run(true, fixtures, images);
  console.error(`Tesseract (${order}), ${fixtures.length} Screenshots`);
  const tesseract = await run(false, fixtures, images);
  if (windows.error || tesseract.error) process.exitCode = 1;
  groups.push({ cases: fixtures, windows, tesseract });
}

const report = [
  '# Windows OCR and bundled Tesseract', '',
  `- ${os.version()} (build ${os.release()}), ${os.arch()}, Node ${process.version}`,
  `- Editable Screenshots ${require('../package.json').version}, revision \`${pluginRevision()}\`, Recognition version ${recognitionVersion}`,
  `- Windows OCR languages available — ${available ? available.join(', ') || 'none' : 'unavailable'}`,
  `- Tesseract.js ${tesseractVersion ?? 'unavailable'}, ${languageDataRelease}`,
  `- ${cases.length} synthetic Screenshots from both fixture lists, counted once each`, '',
  comparisonTables(groups), '',
].join('\n');
await mkdir('ocr-benchmark/out', { recursive: true });
await writeFile('ocr-benchmark/out/comparison.md', report);
console.log(report);
