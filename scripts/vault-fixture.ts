// A fixed collection for the pre-sidebar baseline. No input vault and no random choices.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { PNG } from 'pngjs';
import { recognitionVersion, withImageText } from '../src/imageText';
import { emptyAnnotations, serializeAnnotations } from '../src/marks';
import { serializeSequence } from '../src/sequence';
import { framesPaths, originalPaths } from '../src/store/layout';
import { muxAnimated } from '../src/webp';

const number = (id: number) => String(id).padStart(4, '0');
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const old = new Date('2020-01-01T00:00:00Z');
const recent = new Date('2026-06-01T00:00:00Z');

export function collection() {
  const images = Array.from({ length: 1500 }, (_, index) => {
    const id = index + 1;
    const sequence = id % 30 === 0;
    const large = id % 30 === 1;
    const missingOriginal = id % 60 === 4;
    const outside = id % 60 === 5;
    const reversible = id % 60 === 6;
    const secure = id % 60 === 7;
    const path = `Captures/shot-${number(id)}.${sequence ? 'webp' : 'png'}`;
    return {
      id, path, sequence, large, secure,
      record: sequence || large || missingOriginal || outside || reversible || secure || id % 6 === 2,
      expected: {
        uses: 0, notes: 0, missingOriginal: missingOriginal || id % 300 === 0, outside, reversible,
        pending: false, old: id % 10 === 9,
      },
    };
  });
  const missing: string[] = [];
  const notes = Array.from({ length: 150 }, (_, index) => {
    const folder = index < 120 ? 'Guides' : 'Archive';
    const path = `${folder}/procedure-${number(index + 1)}.md`;
    const first = index * 9;
    // Two copies of the shared capture, nine local ones, a repeat and a neighbour's capture.
    const embeds = [images[0]!, ...images.slice(first, first + 9), images[first + 2]!,
      images[(first + 10) % 1350]!, images[0]!];
    for (const image of embeds) image.expected.uses++;
    for (const image of new Set(embeds)) image.expected.notes++;
    const lines = [`# Procedure ${index + 1}`, '', ...embeds.map(image => `![[${image.path}]]`)];
    // Neither a link nor a code sample counts as a use of this otherwise unused file.
    lines.push('', `See [[${images.at(-1)!.path}]] or \`![[${images.at(-1)!.path}]]\`.`);
    if (index % 13 === 0) {
      const link = `Missing/lost-${number(index + 1)}.png`;
      missing.push(link);
      lines.push('', `![[${link}]]`);
    }
    const pending = images[first + 3]!;
    pending.expected.pending = index % 5 === 0;
    const text = withImageText(lines.join('\n') + '\n', link => link, link =>
      pending.expected.pending && link === pending.path
        ? { pending: true, recognition: recognitionVersion, fingerprint: '', languages: '', areas: '', text: '' }
        : null);
    return { path, text };
  });
  const expected = Object.fromEntries(images.map(({ path, expected }) => [path, expected]));
  return {
    images, notes, manifest: {
      version: 1, editor: images[0]!.path, change: images[1]!.path, olderThan: '2026-01-01', missing, expected,
    },
  };
}

// An ancillary PNG chunk gives each capture its own Fingerprint without recompressing 1,450 images.
function numbered(png: Buffer, id: number) {
  const data = Buffer.from('tEXtCapture\0' + number(id));
  const chunk = Buffer.alloc(data.length + 8);
  chunk.writeUInt32BE(data.length - 4);
  data.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(data), data.length + 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

const area = { type: 'pixelate' as const, x: 80, y: 120, w: 240, h: 96 };

function assets() {
  const load = (name: string) => readFileSync(join('tests/fixtures', name));
  const form = load('ocr/12-form-with-marks.png');
  const banners = load('ocr/14-banners-buttons.png');
  const dense = PNG.sync.read(load('ocr/21-dense-full-window.png'));
  const tiled = new PNG({ width: dense.width * 2, height: dense.height * 2 });
  for (const x of [0, dense.width]) for (const y of [0, dense.height]) {
    PNG.bitblt(dense, tiled, 0, 0, dense.width, dense.height, x, y);
  }
  const marked = PNG.sync.read(form);
  for (let y = area.y; y < area.y + area.h; y++) for (let x = area.x; x < area.x + area.w; x++) {
    const source = ((y - y % 16) * marked.width + x - x % 16) * 4;
    marked.data.copy(marked.data, (y * marked.width + x) * 4, source, source + 4);
  }
  return {
    form, banners, large: PNG.sync.write(tiled), pixelated: PNG.sync.write(marked),
    frames: [load('vault/form.webp'), load('vault/banners.webp')],
  };
}

/** Create a new vault. The expectation file and the one replacement never enter the vault. */
export function generate(root: string) {
  const vault = join(root, 'Vault');
  mkdirSync(vault);
  const { images, notes, manifest } = collection();
  const { form, banners, large, pixelated, frames } = assets();
  const write = (path: string, data: Uint8Array | string, date = recent) => {
    const target = join(vault, path);
    writeFileSync(target, data, { flag: 'wx' });
    utimesSync(target, date, date);
  };
  for (const directory of ['Guides', 'Archive', 'Captures', 'Captures/_originals']) mkdirSync(join(vault, directory));
  for (const note of notes) write(note.path, note.text);
  for (const { path, id, sequence, record, large: big, secure, expected } of images) {
    const paths = originalPaths(path, '_originals');
    const date = expected.old ? old : recent;
    if (sequence) {
      const layout = framesPaths(paths)!;
      const interval = 500 + id;
      const bytes = muxAnimated(frames, { width: 1280, height: 720 }, interval);
      write(path, bytes, date);
      mkdirSync(join(vault, layout.folder));
      write(layout.record, serializeSequence({
        interval, fingerprint: sha(bytes),
        frames: frames.map((frame, i) => {
          const original = `${i + 1}.webp`;
          if (!expected.missingOriginal || !i) write(layout.folder + '/' + original, frame);
          return { original, id: String(i + 1), state: emptyAnnotations(), burned: false, source: null };
        }),
      }));
      continue;
    }
    const state = emptyAnnotations();
    if (secure || expected.reversible) state.marks.push(area);
    const original = numbered(big ? large : form, id);
    const saved = state.marks.length ? numbered(pixelated, id) : original;
    write(path, expected.outside ? numbered(banners, id) : saved, date);
    if (!record) continue;
    if (!expected.missingOriginal) write(paths.image, secure ? saved : original);
    write(paths.marks, serializeAnnotations(state, { fingerprint: sha(saved), burned: secure }));
  }
  writeFileSync(join(root, 'expected.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  writeFileSync(join(root, 'replacement.png'), numbered(banners, 2), { flag: 'wx' });
  return manifest;
}
