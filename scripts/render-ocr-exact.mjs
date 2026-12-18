// Regenerate the exact spelling fixtures offline with the plugin's canvas renderer.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { runBrowser } from './run-browser.mjs';

const out = path.resolve(process.argv[2] ?? 'ocr-benchmark/exact');
const scenes = JSON.parse(await readFile('scripts/ocr-scenes/scenes.json', 'utf8')).filter(entry => entry.exact);
const images = JSON.parse(await runBrowser('scripts/ocr-scenes/exact.js'));
await mkdir(out, { recursive: true });
const cases = [];
for (const [i, { scene, languages, exact }] of scenes.entries()) {
  const file = scene + '.png';
  const bytes = Buffer.from(images[i], 'base64');
  await writeFile(path.join(out, file), bytes);
  const entry = {
    file, languages, words: exact.lines.join('\n'), area: exact.area, excluded: exact.excluded, identifiers: exact.identifiers,
  };
  cases.push(entry);
  if (exact.jpeg) {
    const compressed = scene + '.jpg';
    await writeFile(path.join(out, compressed), jpeg.encode(PNG.sync.read(bytes), exact.jpeg).data);
    cases.push({ ...entry, file: compressed });
  }
}
await writeFile(path.join(out, 'exact-cases.json'), JSON.stringify(cases, null, 2) + '\n');
console.log(`${cases.length} Screenshots and exact-cases.json in ${out}`);
