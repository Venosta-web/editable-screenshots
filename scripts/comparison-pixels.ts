// Real PNGs and print exports on an in-memory vault. Return the two exports for visual inspection.
import { readComparison, type Pair } from '../src/comparison';
import { comparisonSource, loadComparison } from '../src/comparisonSources';
import { EditSession } from '../src/editSession';
import { fingerprintOf } from '../src/fingerprint';
import { defaultLineStyle } from '../src/lineStyle';
import { exportFiles, prepareGuide } from '../src/portableExport';
import { encode } from '../src/render';
import { defaultStepStyle } from '../src/stepStyle';
import { CanvasRenderer } from '../src/store/canvas';
import { ScreenshotStore } from '../src/store/store';
import { isAnimatedImage } from '../src/webp';
import { MemoryStorage } from '../tests/support/memoryStorage';

function assert(ok: unknown, failure: string): asserts ok {
  if (!ok) throw new Error(failure);
}

/** Magenta outside the Crop and a red account field at a different location in each capture. */
async function dialog(wide: boolean, after: boolean) {
  const width = wide ? 1120 : 460;
  const height = wide ? 440 : 680;
  const canvas = document.createElement('canvas');
  canvas.width = width + 40;
  canvas.height = height + 40;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ff00ff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(20, 20);
  ctx.fillStyle = '#f1f5f8';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#22344b';
  ctx.fillRect(0, 0, width, 68);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(wide ? 'Connection settings' : 'Access settings', 28, 44);
  const fields = [['Environment', after ? 'Production' : 'Staging'], ['Transport', after ? 'TLS 1.3' : 'TLS 1.2'],
    ['Region', after ? 'West' : 'East'], ['Authentication', after ? 'Single sign-on' : 'Password']];
  const account = { x: after ? width - 210 : 30, y: height - 61, w: 180, h: 30 };
  for (const [i, [key, value]] of fields.entries()) {
    const x = 30 + (wide ? i % 2 * 540 : 0), y = 110 + (wide ? Math.floor(i / 2) : i) * 112;
    ctx.fillStyle = '#495a70';
    ctx.font = '20px sans-serif';
    ctx.fillText(key!, x, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y + 12, 400, 56);
    ctx.fillStyle = '#192c40';
    ctx.font = 'bold 23px sans-serif';
    ctx.fillText(value!, x + 12, y + 48);
  }
  ctx.fillStyle = '#ff0000';
  ctx.fillRect(account.x, account.y, account.w, account.h);
  return { bytes: await encode(canvas, 'image/png', 'Fixture encoding failed'),
    crop: { x: 20, y: 20, w: width, h: height }, account: { ...account, x: account.x + 20, y: account.y + 20 } };
}

async function compare(wide: boolean) {
  const storage = new MemoryStorage();
  const renderer = new CanvasRenderer(() => ({ font: 'sans-serif' }));
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure',
    stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const path = 'comparison.png';
  const source = 'settings.png';
  const inputs = await Promise.all([dialog(wide, false), dialog(wide, true)]);
  storage.put(source, new Uint8Array(inputs[0]!.bytes));
  await store.details.capture(source, 'Earlier');
  storage.put(source, new Uint8Array(inputs[1]!.bytes));
  const version = (await store.details.read(source)).versions[0]!;
  const before = new Map<string, string>();
  for (const file of storage.files.keys()) before.set(file, await fingerprintOf(await storage.readBinary(file)));
  const sources = [await comparisonSource(store, source, version.id), await comparisonSource(store, source)] as const;
  const titles: Pair<string> = ['Before migration', 'After migration'];
  const loaded = await loadComparison(store, [...sources], titles);
  const session = new EditSession(loaded, shot => store.copyOf(shot));
  try {
    assert(session.comparison?.layout === (wide ? 'vertical' : 'horizontal'), 'Unexpected default layout');
    for (const [i, { crop, account }] of inputs.entries()) {
      session.show(i);
      session.change(() => {
        session.frame.state.crop = crop;
        session.frame.state.marks.push({ type: 'redact', ...account, fill: '#000000' });
      });
    }
    await store.saveDraft(path, session.edited(), () => {});
  } finally {
    session.dispose();
  }
  const reopened = new EditSession(await store.load(path), shot => store.copyOf(shot));
  try {
    assert(reopened.comparison?.captions.join() === titles.join(), 'Lost captions on reopen');
    for (const [i, { account }] of inputs.entries()) {
      reopened.show(i);
      const { state, shot } = reopened.frame;
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(shot.image, -account.x, -account.y);
      assert(ctx.getImageData(1, 1, 1, 1).data.join() === '0,0,0,255', 'Redaction missing from Comparison Original');
      reopened.change(() => {
        state.marks = [{ type: 'highlight', x: i ? 46 : 46 + (wide ? 540 : 0), y: i ? 138 : 138 + (wide ? 0 : 112),
          w: 408, h: 64, ...defaultLineStyle, colour: i ? '#087c5a' : '#c16b12' }];
      });
    }
    await store.save(path, reopened.edited());
  } finally {
    reopened.dispose();
  }
  const record = readComparison(storage.text('_originals/comparison.json'))!;
  const plan = prepareGuide('Setup.md', '![[comparison.png]]', link => link, '_originals', {
    exportMissingImage: '(Missing)', exportExcludedImage: '(Excluded)',
  })('stills');
  const files = [];
  for await (const file of exportFiles(plan, path => storage.readScreenshot(path), new AbortController().signal, () => {})) files.push(file);
  const png = files[0]!.data;
  assert(files.length === 2 && !isAnimatedImage(png), 'Print export did not contain exactly one still');
  const bitmap = await createImageBitmap(new Blob([png]));
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  for (const [i, { crop, account }] of inputs.entries()) {
    const { x, y } = record.offsets[i]!;
    const pixels = ctx.getImageData(x + account.x - crop.x, y + account.y - crop.y, account.w, account.h).data;
    assert(pixels.every((byte, j) => byte === (j % 4 === 3 ? 255 : 0)), 'Old field exposed on side ' + i);
    assert(ctx.getImageData(x, y, 1, 1).data.join() === '34,52,75,255', 'Wrong Crop on side ' + i);
  }
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 0; i < pixels.length; i += 4) {
    assert(pixels[i] !== 255 || pixels[i + 1] !== 0, 'Crop or account pixels leaked');
  }
  for (const [file, hash] of before) assert(await fingerprintOf(await storage.readBinary(file)) === hash, 'Source changed');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([png], { type: 'image/png' }));
  });
}

export async function checkComparisonPixels() {
  return [await compare(false), await compare(true)];
}
