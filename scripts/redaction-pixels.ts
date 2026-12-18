// Run through check-redaction.mjs. Only the vault is simulated. Real canvas, WebP mux and store code run here.
import { saveLocalEdit } from '../src/editScope';
import { EditSession } from '../src/editSession';
import { Embeds } from '../src/embeds';
import { defaultLineStyle } from '../src/lineStyle';
import { canvasOf, emptyAnnotations, fullCrop, type Mark, type Rect, type RedactionMark } from '../src/marks';
import { drawShot, selectionPixels } from '../src/render';
import { readReplacementFile, transferAnnotations } from '../src/replacement';
import { inspectSequences, sequenceImages, sheetLayout, type SequenceMode } from '../src/sequenceExport';
import { defaultStepStyle } from '../src/stepStyle';
import { CanvasRenderer } from '../src/store/canvas';
import { ScreenshotStore, type EditedFrame } from '../src/store/store';
import { demuxFrames, isAnimatedImage } from '../src/webp';
import { MemoryNotes } from '../tests/support/memoryNotes';
import { MemoryStorage } from '../tests/support/memoryStorage';
import { checkComparisonPixels } from './comparison-pixels';

Object.assign(globalThis, { createEl: (tag: string) => document.createElement(tag) });
const renderer = new CanvasRenderer(() => ({ font: 'sans-serif' }));

function assert(condition: unknown, failure: string): asserts condition {
  if (!condition) throw new Error(failure);
}

function surface() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 40;
  return canvas.getContext('2d')!;
}

async function pattern(type = 'image/png') {
  const ctx = surface();
  for (let y = 0; y < 40; y++) for (let x = 0; x < 64; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#ee2277' : '#22ee88';
    ctx.fillRect(x, y, 1, 1);
  }
  const blob = await new Promise<Blob>((done) => ctx.canvas.toBlob((result) => done(result!), type));
  return blob.arrayBuffer();
}

let checked = 0;
async function checkPixels(path: string, bytes: ArrayBuffer, original: boolean, secure: boolean) {
  const frames = isAnimatedImage(new Uint8Array(bytes)) ? demuxFrames(new Uint8Array(bytes)).map((f) => f.image.buffer) : [bytes];
  for (const frame of frames) {
    const bitmap = await createImageBitmap(new Blob([frame]));
    const ctx = surface();
    ctx.drawImage(bitmap, 0, 0);
    const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data].join(',');
    // The crop hides the right-hand mask. A highlight, a pixelation block and a second fill overlap the first.
    for (let y = 4; y < 20; y++) for (let x = 4; x < 28; x++) {
      const expected = x >= 18 && y >= 12 ? '255,255,255,255' : '0,0,0,255';
      assert(pixel(x, y) === expected, path + ' leaked a covered pixel at ' + [x, y] + ' (' + pixel(x, y) + ')');
    }
    if (bitmap.width === 64) {
      assert(pixel(58, 12) === '20,85,155,255', path + ' lost a mask outside the crop');
    } else assert(bitmap.width === 48 && !original, path + ' has an unexpected crop');
    if (original) {
      const unchanged = pixel(34, 8) === '34,238,136,255' && pixel(35, 8) === '238,34,119,255';
      assert(unchanged === !secure, path + ' ignored the pixelation mode');
    }
    checked++;
    bitmap.close();
  }
}

async function exercise(secure: boolean, count: number) {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: secure ? 'secure' : 'reversible',
    stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const path = count === 1 ? 'guide.png' : 'guide.webp';
  const frames: EditedFrame[] = [];
  const mask: RedactionMark = { type: 'redact', x: 4, y: 4, w: 24, h: 16, fill: '#000000' };
  const raw = await pattern();
  for (let i = 0; i < count; i++) {
    const shot = await store.frameFromBytes(raw, 'image/png');
    const state = emptyAnnotations();
    state.crop = { x: 0, y: 0, w: 48, h: 40 };
    state.marks.push(mask, { ...mask, x: 18, y: 12, fill: '#ffffff' },
      { ...mask, x: 54, w: 10, fill: '#14559b' },
      { type: 'pixelate', x: 0, y: 0, w: 40, h: 20 },
      { type: 'highlight', x: 8, y: 8, w: 6, h: 6, ...defaultLineStyle });
    frames.push({ shot, state });
  }
  const edited = { frames, interval: 1000 };
  // Inspect the arguments of every binary write, even writes later rolled back.
  const writes: [string, ArrayBuffer, boolean][] = [];
  for (const key of ['createScreenshot', 'modifyScreenshot', 'writeBinary'] as const) {
    const write = storage[key].bind(storage);
    storage[key] = async (target: string, data: ArrayBuffer, insert?: () => void | Promise<void>) => {
      writes.push([target, data.slice(0), key === 'writeBinary']);
      await write(target, data, insert!);
    };
  }
  // A local edit must cover every write to the copy and leave the shared image alone.
  storage.put('shared.png', new Uint8Array(raw));
  const markdown = '![[shared.png|120]] ![[shared.png|240]]';
  const notes = new MemoryNotes(storage.files).note('Guide.md', markdown);
  const embeds = new Embeds(notes, (name) => store.isScreenshot(name));
  const { target } = embeds.atCursor('Guide.md', markdown, { line: 0, ch: 1 })!;
  await saveLocalEdit(store, notes, 'shared.png', edited, target, 'occurrence');
  assert(writes.length === count + 1 && writes.every(([file]) => file !== 'shared.png'), 'Incorrect local writes');
  const filesBeforeFailure = storage.files.size;
  const failure = new Error('note changed');
  try {
    await store.saveDraft(path, edited, () => { throw failure; });
    throw new Error('Expected rollback');
  } catch (error) {
    if (error !== failure) throw error;
  }
  assert(storage.files.size === filesBeforeFailure, 'Draft rollback left a file');
  await store.saveDraft(path, edited, () => {});
  assert(writes.length === 3 * (count + 1), 'Missing initial or retry writes');
  storage.put(path, new Uint8Array(raw));
  await store.restore(path);
  const loaded = await store.load(path);
  assert(loaded.frames.length === count, 'Wrong restored frame count');
  const survivor = loaded.frames.at(-1)!;
  // Removing every mark and widening the crop, including converting a sequence to a still.
  await store.save(path, { frames: [{ shot: survivor, state: emptyAnnotations() }], interval: 1000 });
  assert(!(await store.isSequence(path)), 'Frame metadata survived conversion to one still');
  for (const [file, bytes, original] of writes) await checkPixels(file, bytes, original, secure);
  await checkPixels(path, await storage.readScreenshot(path), true, secure);
}

// A redaction added to an existing image stays covered even if moved after reopening. JPEG is lossy,
// so inspect the interior of each solid rectangle with a small tolerance for codec rounding.
async function moveAfterSave(extension: string, type: string) {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'reversible',
    stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const path = 'example.' + extension;
  storage.put(path, new Uint8Array(await pattern(type)));
  for (const x of [0, 32]) {
    const { frames: [shot], interval } = await store.load(path);
    assert(shot, 'Missing still');
    const state = emptyAnnotations();
    state.marks.push({ type: 'redact', x, y: 0, w: 32, h: 32, fill: '#000000' });
    await store.save(path, { frames: [{ shot, state }], interval });
    for (const file of [path, '_originals/' + path]) {
      const bitmap = await renderer.decode(await storage.readBinary(file), type);
      const ctx = surface();
      ctx.drawImage(bitmap, 0, 0);
      for (const at of x ? [16, 48] : [16]) {
        const rgba = ctx.getImageData(at, 16, 1, 1).data;
        assert(rgba[3] === 255 && rgba.slice(0, 3).every((channel) => channel <= 3), file + ' recovered the old pattern');
      }
      checked++;
      bitmap.close();
    }
  }
  // Align a fresh PNG 16 pixels to the left. The previous Original is black across both old positions.
  const session = new EditSession(await store.load(path), (frame) => store.copyOf(frame));
  try {
    const file = new File([await pattern()], 'capture.png');
    const image = await readReplacementFile(file, session.still!);
    const capture = await store.frameFromBytes(image.bytes, image.type);
    const previous = session.frame.shot.image;
    const bounds = { ...fullCrop(previous), x: -16 };
    const preview = surface();
    const { state } = transferAnnotations(session.frame.state, previous, capture.image, bounds);
    drawShot(preview, capture.image, state, { font: 'sans-serif' }, {
      view: fullCrop(capture.image), overlay: { image: previous, bounds, opacity: 0.75 },
    });
    const blended = preview.getImageData(8, 16, 1, 1).data;
    assert(blended[1]! > 45 && blended[1]! < 75, 'The previous capture was missing from the preview');
    assert(session.replace(capture, bounds) && session.uncheckedFrame === 0, 'Missing Replacement review');
    // Part of the confirmed mask is outside the Crop. Inspect even the Original of the failed save.
    session.change(() => { session.frame.state.crop = { x: 0, y: 0, w: 32, h: 40 }; });
    session.preview!.confirm(session.frame.state, true);
    const writes: [string, ArrayBuffer][] = [];
    const write = storage.writeBinary.bind(storage);
    storage.writeBinary = async (target, bytes) => {
      writes.push([target, bytes.slice(0)]);
      await write(target, bytes);
    };
    storage.failOnce((operation) => operation === 'writeBinary');
    try {
      await store.save(path, session.edited());
      throw new Error('Expected the first Original write to fail');
    } catch (error) {
      if (!(error instanceof Error && error.message.startsWith('writeBinary '))) throw error;
    }
    await store.save(path, session.edited());
    assert(writes.length === 2, 'Missing failed or retried Original');
    writes.push([path, await storage.readScreenshot(path)]);
    for (const [file, bytes] of writes) {
      const bitmap = await renderer.decode(bytes, type);
      const ctx = surface();
      ctx.drawImage(bitmap, 0, 0);
      const pixel = (x: number) => ctx.getImageData(x, 16, 1, 1).data;
      assert(bitmap.width === (file === path ? 32 : 64), file + ' used the wrong crop');
      assert(pixel(8).slice(0, 3).some((value) => value > 96), file + ' kept the alignment overlay');
      for (const at of file === path ? [24] : [24, 40]) {
        assert(pixel(at)[3] === 255 && pixel(at).slice(0, 3).every((value) => value <= 3), file + ' lost a transferred mask');
      }
      checked++;
      bitmap.close();
    }
  } finally {
    session.dispose();
  }
}

// A margin can occupy the same coordinates as a hidden part of the Original.
// Check the decoded still and both Frames, including the transparent space around a smaller Frame.
async function checkMargins() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const raw = await pattern();
  const shot = await store.frameFromBytes(raw, 'image/png');
  const state = emptyAnnotations();
  state.crop = { x: 16, y: 8, w: 32, h: 24 };
  state.margins = { top: 4, left: 12, right: 4, bottom: 4, fill: null };
  state.marks.push(
    { type: 'pixelate', x: 4, y: 8, w: 18, h: 10 },
    { type: 'redact', x: 12, y: 20, w: 12, h: 6, fill: '#000000' },
    { type: 'redact', x: 50, y: 10, w: 6, h: 6, fill: '#000000' },
    { type: 'highlight', x: 6, y: 24, w: 6, h: 4, margin: true, colour: '#0000ff', size: 'large' },
  );
  const small = { shot, state };
  const large = { shot: await store.frameFromBytes(raw, 'image/png'), state: emptyAnnotations() };
  const read = async (data: ArrayBuffer, width: number, height: number) => {
    const bitmap = await createImageBitmap(new Blob([data]));
    assert(bitmap.width === width && bitmap.height === height, 'Unexpected margin dimensions');
    const ctx = surface();
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    checked++;
    return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data].join(',');
  };
  try {
    await store.saveDraft('padded.png', { frames: [small], interval: 1000 }, () => {});
    const still = await read(await storage.readScreenshot('padded.png'), 48, 32);
    assert(still(5, 6) === '0,0,0,0' && still(47, 8) === '0,0,0,0', 'Hidden image or pixelation leaked into a margin');
    assert(still(10, 17) === '0,0,0,0' && still(13, 17) === '0,0,0,255', 'Redaction crossed the Crop boundary');
    assert(still(2, 20) === '0,0,255,255', 'Missing margin highlight');
    assert(still(30, 20) === '34,238,136,255', 'Captured target moved');
    const original = await read(await storage.readBinary('_originals/padded.png'), 64, 40);
    assert(original(13, 22) === '0,0,0,255' && original(51, 11) === '0,0,0,255', 'Hidden masks missed the Original');
    state.margins.fill = '#123456';
    await store.saveDraft('padded-sequence.webp', { frames: [small, large], interval: 1000 }, () => {});
    const frames = demuxFrames(storage.bytes('padded-sequence.webp'));
    const first = await read(frames[0]!.image.buffer, 64, 40);
    const second = await read(frames[1]!.image.buffer, 64, 40);
    assert(first(7, 4) === '0,0,0,0' && first(8, 4) === '18,52,86,255', 'Incorrect Frame offset or fill');
    assert(first(55, 12) === '18,52,86,255' && first(56, 12) === '0,0,0,0', 'Margin leaked outside the Frame');
    assert(first(21, 21) === '0,0,0,255' && first(38, 24) === still(30, 20), 'Frame target moved');
    assert(second(8, 4) === '34,238,136,255', 'Margins applied to the wrong Frame');
  } finally {
    shot.image.close();
    large.shot.image.close();
  }
}

async function checkLabels() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const shot = await store.frameFromBytes(await pattern(), 'image/png');
  const state = emptyAnnotations();
  state.margins = { left: 180, top: 16, bottom: 16, right: 0, fill: null };
  state.marks.push(
    { type: 'redact', x: 8, y: 12, w: 12, h: 16, fill: '#000000' },
    { type: 'label', x: -170, y: -7, w: 158, h: 54, margin: true, text: 'Größe\nprüfen',
      style: 'code', background: true, monospace: true, target: { x: 46, y: 20 } },
  );
  try {
    await store.saveDraft('label.png', { frames: [{ shot, state }], interval: 1000 }, () => {});
    // Decode the standalone image without consulting any editing records.
    const bitmap = await createImageBitmap(new Blob([await storage.readScreenshot('label.png')]));
    const ctx = surface();
    ctx.canvas.width = bitmap.width;
    ctx.canvas.height = bitmap.height;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    checked++;
    const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data].join(',');
    assert(pixel(5, 5) === '0,0,0,0' && pixel(25, 30) === '21,38,59,255', 'Missing code background or transparent margin');
    for (const y of [25, 47]) {
      const row = ctx.getImageData(20, y - 8, 138, 16).data;
      assert(row.some((v, i) => i % 4 === 0 && v > 200), 'Missing line of label text');
    }
    assert(pixel(174, 36) === '147,197,253,255' && pixel(226, 36) === '147,197,253,255', 'Missing callout line or endpoint');
    assert(pixel(194, 36) === '0,0,0,255', 'Callout line covered a Redaction');
  } finally {
    shot.image.close();
  }
}

async function checkMagnifiers() {
  const raw = await pattern();
  for (const mode of ['redact', 'secure', 'reversible', 'partial', 'hidden', 'sequence']) {
    const storage = new MemoryStorage();
    const store = new ScreenshotStore(storage, renderer, () => ({
      originalsFolder: '_originals', pixelation: mode === 'reversible' ? 'reversible' : 'secure',
      stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
    }));
    const sequence = mode === 'sequence';
    const path = sequence ? 'detail.webp' : 'detail.png';
    const shot = await store.frameFromBytes(raw, 'image/png');
    const state = emptyAnnotations();
    state.margins = { left: 0, right: 52, top: 0, bottom: 0, fill: null };
    const source = { x: 8, y: 10, w: 18, h: 12 };
    state.marks.push({ type: 'magnifier', x: 70, y: 4, source, zoom: 2, colour: '#2563eb', line: false, margin: true });
    const inset = (ctx: CanvasRenderingContext2D, offset: number, before = false) => {
      const { data, width } = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
      const pixel = (x: number, y: number) => {
        const index = (x - offset + y * width) * 4;
        return data.slice(index, index + 4).join(',');
      };
      for (let dx = 2; dx < 34; dx++) for (let dy = 2; dy < 22; dy++) {
        const x = source.x + Math.floor(dx / 2), y = source.y + Math.floor(dy / 2);
        const actual = pixel(70 + dx, 4 + dy);
        const original = (x + y) % 2 ? '238,34,119,255' : '34,238,136,255';
        const expected = x < offset ? '226,232,240,255' : pixel(x, y);
        assert(actual === expected, mode + ' enlarged the wrong pixel at ' + [dx, dy] + ': ' + actual + ' vs ' + expected);
        if (before) assert(actual === original, 'The unmasked detail was missing');
        else if (mode === 'redact' || sequence) assert(actual === '18,52,86,255', mode + ' leaked a Redaction');
        else if (mode === 'secure' || mode === 'reversible') assert(actual !== original, mode + ' recovered the pattern');
      }
    };
    const preview = ({ shot, state }: EditedFrame, before = false, draft?: Mark) => {
      const view = canvasOf(state, shot.image);
      const ctx = surface();
      ctx.canvas.width = view.w;
      drawShot(ctx, shot.image, state, { font: 'sans-serif' }, { view, draft });
      inset(ctx, view.x, before);
    };
    const frames = [{ shot, state }];
    try {
      preview(frames[0]!, true);
      if (mode === 'partial' || mode === 'hidden') {
        const x = mode === 'partial' ? 18 : 28;
        state.crop = { x, y: 0, w: 64 - x, h: 40 };
      } else {
        const mask: Mark = mode === 'redact' || sequence
          ? { type: 'redact', ...source, fill: '#123456' }
          : { type: 'pixelate', ...source };
        preview(frames[0]!, false, mask);
        state.marks.push(mask);
      }
      if (sequence) {
        state.marks.push({ type: 'pixelate', x: 0, y: 0, w: 30, h: 30 });
        frames.push({ shot: await store.frameFromBytes(raw, 'image/png'), state: emptyAnnotations() });
      }
      preview(frames[0]!);
      await store.saveDraft(path, { frames, interval: 1000 }, () => {});
      const bytes = sequence ? demuxFrames(storage.bytes(path))[0]!.image.buffer : await storage.readScreenshot(path);
      const bitmap = await createImageBitmap(new Blob([bytes]));
      const ctx = surface();
      ctx.canvas.width = bitmap.width;
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      inset(ctx, state.crop?.x ?? 0);
      checked++;
      const reopened = new EditSession(await store.load(path), (frame) => store.copyOf(frame));
      try {
        preview(reopened.frame);
      } finally {
        reopened.dispose();
      }
    } finally {
      for (const frame of frames) frame.shot.image.close();
    }
  }
}

async function checkSpotlight() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const raw = await pattern();
  const shot = await store.frameFromBytes(raw, 'image/png');
  const state = emptyAnnotations();
  state.crop = { x: 8, y: 4, w: 48, h: 32 };
  state.margins = { left: 8, right: 8, top: 4, bottom: 4, fill: '#f0f3ff' };
  const left = { type: 'spotlight' as const, x: 4, y: 8, w: 24, h: 12, intensity: 50 };
  const right = { ...left, x: 20, y: 12 };
  state.marks.push(left, right,
    { type: 'redact', x: 24, y: 16, w: 6, h: 4, fill: '#123456' },
    { type: 'redact', x: 44, y: 26, w: 6, h: 4, fill: '#123456' });
  const check = (ctx: CanvasRenderingContext2D) => {
    const pixel = (x: number, y: number) => ctx.getImageData(x, y, 1, 1).data.join(',');
    for (const x of [10, 22, 38]) {
      assert(pixel(x, 14) === '34,238,136,255', 'Spotlight darkened a bright area or an overlap');
    }
    assert(pixel(50, 32) === '17,119,68,255', 'Spotlight did not dim the background exactly once');
    assert(pixel(4, 14) === '240,243,255,255' && pixel(62, 18) === '240,243,255,255', 'Spotlight changed the margins');
    assert(pixel(26, 18) === '18,52,86,255' && pixel(46, 28) === '18,52,86,255', 'Spotlight changed a Redaction');
  };
  const decode = async (data: ArrayBuffer) => {
    const bitmap = await createImageBitmap(new Blob([data]));
    const ctx = surface();
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    checked++;
    return ctx;
  };
  const second = await store.frameFromBytes(raw, 'image/png');
  try {
    const preview = surface();
    const view = canvasOf(state, shot.image);
    const translucent = surface();
    translucent.fillStyle = 'rgba(255,255,255,0.5)';
    translucent.fillRect(48, 30, 4, 4);
    const bitmap = await createImageBitmap(translucent.canvas);
    drawShot(preview, bitmap, { ...state, marks: [left] }, { font: 'sans-serif' }, { view });
    bitmap.close();
    const dimmed = preview.getImageData(50, 32, 1, 1).data;
    assert(dimmed[3] === 128 && dimmed[0]! < 130, 'Spotlight changed the opacity of a translucent pixel');
    assert(preview.getImageData(52, 32, 1, 1).data[3] === 0, 'Spotlight filled a transparent pixel');

    drawShot(preview, shot.image, { ...state, marks: state.marks.filter((m) => m !== right) },
      { font: 'sans-serif' }, { view, draft: right });
    check(preview);
    const first = { shot, state };
    await store.saveDraft('spotlight.png', { frames: [first], interval: 1000 }, () => {});
    check(await decode(await storage.readScreenshot('spotlight.png')));
    const reopened = new EditSession(await store.load('spotlight.png'), (frame) => store.copyOf(frame));
    try {
      const { state: saved, shot: loaded } = reopened.frame;
      drawShot(preview, loaded.image, saved, { font: 'sans-serif' }, { view });
      check(preview);
      saved.crop = { x: 44, y: 4, w: 12, h: 32 };
      drawShot(preview, loaded.image, saved, { font: 'sans-serif' }, { view: canvasOf(saved, loaded.image) });
      assert(preview.getImageData(14, 14, 1, 1).data.join(',') === '34,238,136,255', 'Hidden areas dimmed the Crop');
    } finally {
      reopened.dispose();
    }
    await store.saveDraft('spotlight-sequence.webp', { frames: [first, { shot: second, state: emptyAnnotations() }], interval: 1000 }, () => {});
    const frames = demuxFrames(storage.bytes('spotlight-sequence.webp'));
    check(await decode(frames[0]!.image.buffer));
    const plain = await decode(frames[1]!.image.buffer);
    assert(plain.getImageData(50, 32, 1, 1).data.join(',') === '34,238,136,255', 'Dimming leaked onto another Frame');
  } finally {
    shot.image.close();
    second.image.close();
  }
}

// Inspect exactly what the editor can pass to OCR, before the engine or any filters run.
async function checkExtraction() {
  const image = await createImageBitmap(new Blob([await pattern()]));
  const style = { font: 'sans-serif' };
  try {
    const state = emptyAnnotations();
    state.crop = { x: 8, y: 4, w: 48, h: 32 };
    state.textAreas.push({ type: 'text', x: 9, y: 8, w: 26, h: 22 });
    const mask = { type: 'redact' as const, x: 14, y: 8, w: 10, h: 10, fill: '#123456' };
    state.marks.push({ type: 'pixelate', x: 30, y: 8, w: 16, h: 16 }, mask);
    const preview = document.createElement('canvas');
    const read = (area: Rect) => selectionPixels(image, state, style, 4, area, preview);
    const cropped = read(fullCrop(image));
    assert(cropped.width === 48 && cropped.height === 32, 'Extraction included pixels beyond the Crop');
    const covered = read(mask);
    assert(covered.data.every((byte, i) => byte === [18, 52, 86, 255][i % 4]), 'Extraction recovered redacted pixels');
    const blocks = read({ x: 32, y: 10, w: 4, h: 4 });
    assert(blocks.data.every((byte, i) => byte === blocks.data[i % 4]), 'Extraction recovered a pixelated pattern');
    state.margins = { top: 4, left: 8, bottom: 4, right: 32, fill: null };
    const margin = read({ x: 0, y: 0, w: 8, h: 40 });
    assert(margin.data.every(byte => byte === 0), 'Extraction saw the hidden Original in a margin');
    state.marks.push(
      { type: 'magnifier', x: 60, y: 4, source: mask, zoom: 2, colour: '#2563eb', line: false, margin: true },
      { type: 'spotlight', x: 12, y: 8, w: 12, h: 20, intensity: 50 },
    );
    const inset = read({ x: 64, y: 8, w: 12, h: 12 });
    assert(inset.data.every((byte, i) => byte === [18, 52, 86, 255][i % 4]), 'Extracted a hidden Magnifier source');
    const view = canvasOf(state, image);
    const ctx = surface();
    ctx.canvas.width = view.w;
    ctx.canvas.height = view.h;
    drawShot(ctx, image, state, style, { view, firstStep: 4 });
    const area = { x: 5, y: 6, w: 75, h: 26 };
    const visible = ctx.getImageData(area.x, area.y, area.w, area.h);
    const result = read(area);
    assert(preview.width === area.w && preview.height === area.h, 'The review showed the wrong area');
    assert(result.width === area.w && result.height === area.h, 'Extracted pixels outside the selection');
    assert(result.data.every((byte, i) => byte === visible.data[i]), 'Extraction included hidden pixels or editor guides');
  } finally {
    image.close();
  }
}

// Compare the finished pixels in all three layouts, including the last, smaller Frame.
async function checkSequenceExport() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const path = 'print.webp', size = { width: 240, height: 128 };
  const frames: EditedFrame[] = [];
  const { signal } = new AbortController();
  const pixels = async (data: ArrayBuffer) => {
    const bitmap = await createImageBitmap(new Blob([data]));
    const surface = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = surface.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, surface.width, surface.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return ctx;
  };
  try {
    for (const [i, colour] of ['#2365aa', '#663399', '#26754c'].entries()) {
      const source = new OffscreenCanvas(264, 152);
      const ctx = source.getContext('2d')!;
      ctx.fillStyle = '#ff00ff';
      ctx.fillRect(0, 0, 264, 152);
      const state = emptyAnnotations();
      state.crop = { x: 8, y: 8, w: 240 - i * 20, h: 128 - i * 8 };
      ctx.fillStyle = colour;
      ctx.fillRect(8, 8, state.crop.w, state.crop.h);
      state.marks.push({ type: 'step', x: 50, y: 52, ...defaultStepStyle },
        { type: 'redact', x: 96, y: 48, w: 60, h: 36, fill: '#000000' });
      frames.push({ shot: await store.frameFromBytes(await (await source.convertToBlob()).arrayBuffer(), 'image/png'), state });
    }
    await store.saveDraft(path, { frames, interval: 1000, startingNumber: 7 }, () => {});
    const bytes = await storage.readScreenshot(path);
    const info = await inspectSequences([{ source: path }], {
      inventory: source => store.sequenceInventory(source), read: source => storage.readScreenshot(source),
    }, signal);
    const render = async (mode: SequenceMode) => {
      const files: ArrayBuffer[] = [];
      for await (const file of sequenceImages(path, bytes, info.get(path)!, mode, signal)) files.push(file);
      return files;
    };
    const [animated] = await render('animated');
    assert(animated === bytes, 'Changed the animated WebP');
    const animation = demuxFrames(new Uint8Array(animated));
    const stills = await render('stills');
    const sheet = await pixels((await render('sheet'))[0]!);
    const layout = sheetLayout(size, frames.length);
    assert(stills.length === frames.length && animation.length === frames.length, 'Lost a Frame');
    for (const [i, { shot, state }] of frames.entries()) {
      const expected = await pixels(await renderer.renderFrame(shot.image, state, {
        canvas: size, offset: { x: i * 10, y: i * 4 }, firstStep: 7 + i,
      }));
      const reference = expected.getImageData(0, 0, size.width, size.height).data;
      const position = layout.position(i);
      const views = [
        (await pixels(animation[i]!.image.buffer)).getImageData(0, 0, size.width, size.height),
        (await pixels(stills[i]!)).getImageData(0, 0, size.width, size.height),
        sheet.getImageData(position.x, position.y + layout.header, size.width, size.height),
      ];
      for (const view of views) {
        assert(view.data.every((byte, j) => byte === reference[j]), `Export changed the Crop, concealment or step number of Frame ${i + 1}`);
        checked++;
      }
    }
  } finally {
    for (const frame of frames) frame.shot.image.close();
  }
}

async function checkNamedVersions() {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'reversible',
    stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const path = 'migration.png';
  const images = new Set<ImageBitmap>();
  const capture = async (x: number) => {
    const ctx = surface();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 64, 40);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(x, 8, 8, 8);
    const blob = await new Promise<Blob>(resolve => ctx.canvas.toBlob(blob => resolve(blob!)));
    const shot = await store.frameFromBytes(await blob.arrayBuffer(), 'image/png');
    images.add(shot.image);
    const state = emptyAnnotations();
    state.crop = { x: 0, y: 0, w: 48, h: 40 };
    state.marks.push({ type: 'redact', x, y: 8, w: 8, h: 8, fill: '#000000' });
    return { shot, state };
  };
  const verify = async (bytes: ArrayBuffer, field: number) => {
    const bitmap = await renderer.decode(bytes, 'image/png');
    images.add(bitmap);
    assert(bitmap.width === 48, 'A version included pixels outside the Crop');
    const ctx = surface();
    ctx.drawImage(bitmap, 0, 0);
    for (const x of [4, 36]) for (let y = 8; y < 16; y++) {
      const pixels = ctx.getImageData(x, y, 8, 1).data;
      assert(pixels.every((byte, i) => byte === (i % 4 === 3 || x !== field ? 255 : 0)),
        'The version exposed a field or covered the wrong location');
    }
    checked++;
  };
  try {
    const first = await capture(4);
    await store.saveDraft(path, { frames: [first], interval: 1000 }, () => {});
    images.add(first.shot.image);
    await store.details.capture(path, 'Before migration');
    const version = (await store.details.read(path)).versions[0]!;
    await verify(await store.details.version(path, version.id), 4);
    const { frames, still } = await store.load(path);
    for (const frame of frames) images.add(frame.image);
    const second = await capture(36);
    const saved = await store.save(path, { frames: [second], interval: 1000, replacement: still });
    images.add(second.shot.image);
    const data = await store.details.read(path);
    assert(saved.reviewVersions === 1 && data.versions.length === 1 && data.versions[0]?.needsReview,
      'Replacement lost the review warning or created history');
    await verify(await storage.readScreenshot(path), 36);
    await verify(await store.details.version(path, version.id, 'preview'), 4);
    await store.details.checkVersion(path, version.id, data.revision!);
    const copy = await store.copyVersion(path, version.id);
    await verify(await storage.readScreenshot(copy), 4);
    await verify(await storage.readScreenshot(path), 36);
  } finally {
    for (const image of images) image.close();
  }
}

async function run() {
  checked += (await checkComparisonPixels()).length;
  await checkNamedVersions();
  await checkSequenceExport();
  await checkExtraction();
  await checkSpotlight();
  await checkMagnifiers();
  await checkLabels();
  await checkMargins();
  for (const secure of [false, true]) for (const count of [1, 2]) await exercise(secure, count);
  await moveAfterSave('png', 'image/png');
  await moveAfterSave('jpg', 'image/jpeg');
  await moveAfterSave('webp', 'image/webp');
  return 'Passed redaction checks for ' + checked + ' decoded images and Frames';
}
void run().catch((error: Error) => error.stack ?? error.message)
  .then((body) => fetch('/result', { method: 'POST', body }));
