// Renders the self-made OCR benchmark scenes in scripts/ocr-scenes to PNG Screenshots with headless Chrome or Edge,
// and writes cases.json beside them: each Screenshot's languages, the phrases Search should find, and every word it
// really shows (taken from the scene's HTML), so the benchmark can count garbage words.
//   node scripts/render-ocr-scenes.mjs [out folder, default ocr-benchmark]
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const scenesDir = path.resolve('scripts/ocr-scenes');
const out = path.resolve(process.argv[2] ?? 'ocr-benchmark');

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
await mkdir(out, { recursive: true });
const cases = [];
for (const { scene, width, height, scale, languages, phrases } of scenes) {
  const file = `${scene}.png`;
  execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--disable-extensions',
    `--user-data-dir=${path.join(out, '.chrome-profile')}`,
    `--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`,
    '--virtual-time-budget=3000', `--screenshot=${path.join(out, file)}`,
    pathToFileURL(path.join(scenesDir, `${scene}.html`)).href,
  ], { stdio: 'ignore' });
  const words = wordsOf(await readFile(path.join(scenesDir, `${scene}.html`), 'utf8'));
  cases.push({ file, languages, phrases, words });
  console.log(`rendered ${file}`);
}
await writeFile(path.join(out, 'cases.json'), `${JSON.stringify(cases, null, 2)}\n`);
console.log(`${cases.length} Screenshots and cases.json in ${out}`);
