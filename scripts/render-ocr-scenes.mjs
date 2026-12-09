// Renders the self-made OCR benchmark scenes in scripts/ocr-scenes to PNG Screenshots with headless Chrome or Edge,
// and writes cases.json beside them: each Screenshot's languages, the phrases Search should find, and every word it
// really shows (taken from the scene's HTML), so the benchmark can count garbage words.
//   node scripts/render-ocr-scenes.mjs [out folder, default ocr-benchmark]
// Add --quality to render the five quality fixtures and write quality-cases.json.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const scenesDir = path.resolve('scripts/ocr-scenes');
const { values, positionals } = parseArgs({ allowPositionals: true, options: { quality: { type: 'boolean' } } });
const out = path.resolve(positionals[0] ?? 'ocr-benchmark');

const browsers = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const browser = browsers.find((candidate) => existsSync(candidate));
if (!browser) throw new Error('No Chrome or Edge found; set CHROME_PATH');

/** The words a scene shows: its HTML without styles, scripts and tags. */
function wordsOf(html) {
  const text = html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, ' ')
    .replace(/<input[^>]*value="([^"]*)"[^>]*>/g, ' $1 ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return text.split(/\s+/).filter(Boolean).join(' ');
}

const scenes = JSON.parse(await readFile(path.join(scenesDir, 'scenes.json'), 'utf8'));
const selected = scenes.filter((scene) => values.quality ? scene.quality : scene.phrases);
const manifest = values.quality ? 'quality-cases.json' : 'cases.json';
await mkdir(out, { recursive: true });
const cases = [];
for (const { scene, width, height, scale, languages, phrases } of selected) {
  const file = `${scene}.png`;
  execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--disable-extensions',
    `--user-data-dir=${path.join(out, '.chrome-profile')}`,
    `--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`,
    '--virtual-time-budget=3000', `--screenshot=${path.join(out, file)}`,
    pathToFileURL(path.join(scenesDir, `${scene}.html`)).href,
  ], { stdio: 'ignore' });
  const words = wordsOf(await readFile(path.join(scenesDir, `${scene}.html`), 'utf8'));
  cases.push(values.quality ? { file, languages, words } : { file, languages, phrases, words });
  console.log(`rendered ${file}`);
}
await writeFile(path.join(out, manifest), `${JSON.stringify(cases, null, 2)}\n`);
console.log(`${cases.length} Screenshots and ${manifest} in ${out}`);
