import { describe, expect, it } from 'vitest';
import { defaultLineStyle } from '../../src/lineStyle';
import { emptyAnnotations } from '../../src/marks';
import { defaultStepStyle } from '../../src/stepStyle';
import { ScreenshotStore } from '../../src/store/store';
import { muxAnimated } from '../../src/webp';
import { FakeRenderer, fakeImage, readFake, type FakeBitmap } from '../support/fakeRenderer';
import { MemoryStorage } from '../support/memoryStorage';

const pixelate = { type: 'pixelate', x: 2, y: 3, w: 6, h: 8 };
const unsupported = { type: 'future-mark', x: 20, y: 26 };
const plain = '_originals/guide.json';
const sequence = '_originals/wizard.frames/sequence.json';

function setup() {
  const storage = new MemoryStorage();
  const renderer = new FakeRenderer();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  storage.put('guide.png', fakeImage('shown'));
  storage.put('_originals/guide.png', fakeImage('original'));
  storage.put(plain, JSON.stringify({ version: 1, marks: [pixelate] }));
  storage.put('wizard.webp', muxAnimated([fakeImage('one'), fakeImage('two')], { width: 40, height: 30 }, 500));
  for (const id of ['one', 'two']) storage.put(`_originals/wizard.frames/${id}.png`, fakeImage(id));
  storage.put(sequence, sequenceText({}));
  return { storage, renderer, store };
}

function sequenceText(second: object) {
  return JSON.stringify({
    version: 1,
    interval: 500,
    frames: [
      { id: 'one', original: 'one.png', marks: [pixelate] },
      { id: 'two', original: 'two.png', marks: [pixelate], ...second },
    ],
  });
}

describe('protecting unsupported editing formats (ADR 25)', () => {
  it('round-trips an older still with styles, a Crop, Text areas and a damaged known mark', async () => {
    const { storage, store } = setup();
    const crop = { x: 1, y: 2, w: 30, h: 20 };
    const arrow = { type: 'arrow', x1: 2, y1: 3, x2: 8, y2: 12, size: 'large', colour: '#f0f0f0' };
    storage.put(plain, JSON.stringify({ crop, marks: [arrow, { type: 'step', x: 7 }, pixelate], textAreas: [crop] }));
    expect(await store.open('guide.png')).toEqual({ kind: 'ready' });
    const { frames, interval } = await store.load('guide.png');
    await store.save('guide.png', { frames: frames.map((shot) => ({ shot, state: shot.state })), interval });
    const state = (await store.load('guide.png')).frames[0]!.state;
    expect(state).toMatchObject({ crop, marks: [arrow, pixelate], textAreas: [{ type: 'text', ...crop }] });
  });

  it('round-trips version 1 Frames with their own colours, Crop and Text areas', async () => {
    const { storage, store } = setup();
    const crop = { x: 2, y: 1, w: 30, h: 24 };
    const step = { type: 'step', x: 12, y: 8, size: 'small', fill: '#338811', ink: '#ffeebb' };
    storage.put(sequence, sequenceText({ crop, textAreas: [crop], marks: [step] }));
    expect(await store.open('wizard.webp')).toEqual({ kind: 'ready' });
    const { frames, interval } = await store.load('wizard.webp');
    await store.save('wizard.webp', { frames: frames.map((shot) => ({ shot, state: shot.state })), interval });
    expect((await store.load('wizard.webp')).frames.map((shot) => shot.state)).toMatchObject([
      { marks: [pixelate] },
      { crop, marks: [step], textAreas: [{ type: 'text', ...crop }] },
    ]);
  });

  it.each([
    ['newer version', 'guide.png', plain, JSON.stringify({ version: 999, marks: [pixelate] })],
    ['unknown mark', 'guide.png', plain, JSON.stringify({ marks: [pixelate, unsupported] })],
    ['unrecognised mark structure', 'guide.png', plain, JSON.stringify({ marks: [{ kind: 'new' }] })],
    ['inherited property name', 'guide.png', plain, JSON.stringify({ marks: [{ type: 'constructor' }] })],
    ['newer sequence', 'wizard.webp', sequence, JSON.stringify({ version: 999 })],
    ['unknown mark on Frame 2', 'wizard.webp', sequence, sequenceText({ marks: [pixelate, unsupported] })],
    ['unknown version on Frame 2', 'wizard.webp', sequence, sequenceText({ version: 999 })],
  ])('protects the entire Screenshot when editing data changes (%s)', async (_, path, record, text) => {
    const { store, storage } = setup();
    const { frames, interval } = await store.load(path);
    storage.put(record, text);
    const before = storage.snapshot();
    expect(await store.open(path)).toEqual({ kind: 'unsupported' });
    expect(await store.keep(path, path === 'guide.png' ? 'original' : 'frames')).toEqual({ kind: 'unsupported' });
    await expect(store.load(path)).rejects.toMatchObject({ kind: 'unsupported' });
    await expect(store.restore(path)).rejects.toMatchObject({ kind: 'unsupported' });
    await expect(store.save(path, { frames: frames.map((shot) => ({ shot, state: shot.state })), interval }))
      .rejects.toMatchObject({ kind: 'unsupported' });
    await expect(store.save(path, { frames: [{ shot: frames[0]!, state: emptyAnnotations() }], interval }))
      .rejects.toMatchObject({ kind: 'unsupported' });
    expect(storage.trashed).toEqual([]);
    expect(storage.snapshot()).toEqual(before);
  });

  it('does not pair a copy with an unsupported Original or alter its source', async () => {
    const { store, storage } = setup();
    const fingerprint = await store.screenshotFingerprint('guide.png');
    storage.put(plain, JSON.stringify({ fingerprint, marks: [unsupported] }));
    storage.put('copy.png', storage.bytes('guide.png'));
    const before = storage.snapshot();
    expect(await store.open('copy.png')).toEqual({ kind: 'unsupported' });
    expect(storage.snapshot()).toEqual(before);
  });

  it('rechecks after rendering and before the first write', async () => {
    const { store, storage, renderer } = setup();
    const { frames, interval } = await store.load('guide.png');
    const before = storage.snapshot();
    const future = JSON.stringify({ marks: [unsupported] });
    renderer.failOnce((method) => {
      if (method === 'renderShot') storage.put(plain, future);
      return false;
    });
    await expect(store.save('guide.png', { frames: [{ shot: frames[0]!, state: frames[0]!.state }], interval }))
      .rejects.toMatchObject({ kind: 'unsupported' });
    expect(storage.snapshot()).toEqual({ ...before, [plain]: future });
  });

  it('does not replace a newer sequence record during conversion to WebP', async () => {
    const { store, storage } = setup();
    const { frames, interval } = await store.load('guide.png');
    storage.put('_originals/guide.frames/sequence.json', sequenceText({ marks: [unsupported] }));
    const before = storage.snapshot();
    const shot = frames[0]!;
    await expect(store.save('guide.png', { frames: [shot, store.copyOf(shot)].map((s) => ({ shot: s, state: s.state })), interval }))
      .rejects.toMatchObject({ kind: 'unsupported' });
    expect(storage.snapshot()).toEqual(before);
  });

  it('skips the whole protected sequence and burns in the other still', async () => {
    const { storage, store } = setup();
    storage.put(sequence, sequenceText({ marks: [pixelate, unsupported] }));
    const before = storage.snapshot();
    const clear = await store.clearOriginals();
    const review = await store.reviewBurnIn(clear);
    expect(clear).toMatchObject({ count: 1, skipped: 1 });
    expect(await store.burnIn(review)).toMatchObject({ burned: 1, failed: 0, skipped: 1 });
    const after = storage.snapshot();
    for (const path of Object.keys(before).filter((path) => path.includes('wizard'))) expect(after[path]).toBe(before[path]);
    expect(readFake(storage.bytes('_originals/guide.png')).tag).toBe('burned(original)');
  });

  it('rechecks stills and sequences when a newer edit syncs after the batch preview', async () => {
    const { store, storage } = setup();
    const clear = await store.clearOriginals();
    const review = await store.reviewBurnIn(clear);
    expect(clear.count).toBe(3);
    storage.put(plain, JSON.stringify({ marks: [pixelate, unsupported] }));
    storage.put(sequence, sequenceText({ version: 999 }));
    const before = storage.snapshot();
    expect(await store.burnIn(review)).toMatchObject({ burned: 0, failed: 0, skipped: 2 });
    expect(storage.snapshot()).toEqual(before);
  });

  it('leaves both Originals intact if a newer edit syncs while rendering Frame 2 of a batch', async () => {
    const { store, storage, renderer } = setup();
    storage.put(plain, JSON.stringify({ marks: [] }));
    const clear = await store.clearOriginals();
    const review = await store.reviewBurnIn(clear);
    const before = storage.snapshot();
    const newer = sequenceText({ marks: [unsupported] });
    let rendered = 0;
    renderer.failOnce((method) => {
      if (method === 'burnPixelation' && ++rendered === 2) storage.put(sequence, newer);
      return false;
    });
    expect(await store.burnIn(review)).toMatchObject({ burned: 0, failed: 0, skipped: 1 });
    expect(storage.snapshot()).toEqual({ ...before, [sequence]: newer });
  });

  it('uses the visible Note image for a new Frame if its marks are unsupported', async () => {
    const { store, storage } = setup();
    storage.put(plain, JSON.stringify({ marks: [pixelate, unsupported] }));
    const fingerprint = (await store.screenshotFingerprint('guide.png'))!;
    const frame = await store.frameFromNoteImage('guide.png', fingerprint);
    expect((frame.image as FakeBitmap).tag).toBe('shown');
    expect(frame.state.marks).toEqual([]);
  });
});
