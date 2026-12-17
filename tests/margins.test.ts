import { describe, expect, it, vi } from 'vitest';
import { EditSession } from '../src/editSession';
import { defaultLineStyle } from '../src/lineStyle';
import { fitsCanvas, placeInMargin, type Margins } from '../src/margins';
import { canvasOf, emptyAnnotations, markVisible, serializeAnnotations, type StepMark } from '../src/marks';
import { supportsEditingFormat } from '../src/sequence';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { demuxFrames } from '../src/webp';
import { fakeImage, FakeRenderer, readFake } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';

const margins: Margins = { left: 60, right: 10, top: 20, bottom: 5, fill: '#f0f3ff' };
const crop = { x: 40, y: 30, w: 240, h: 120 };
const step = (x: number): StepMark => ({ type: 'step', x, y: 60, ...defaultStepStyle });

function setup() {
  const storage = new MemoryStorage();
  const renderer = new FakeRenderer();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const open = async (path: string) => new EditSession(await store.load(path), (shot) => store.copyOf(shot));
  return { storage, renderer, store, open };
}

describe('Canvas margins', () => {
  it('distinguishes deliberate placements from hidden steps even at the same Original coordinates', () => {
    const hidden = step(10), added = step(10);
    placeInMargin(added, crop);
    expect(markVisible(hidden, crop, margins)).toBe(false);
    expect(markVisible(added, crop, margins)).toBe(true);
    expect(markVisible(added, crop, { ...margins, left: 5 })).toBe(false);
    added.x = 80;
    placeInMargin(added, crop);
    expect(added).toEqual(step(80));
  });

  it('keeps a margin-only edit and restores the Original after undo, redo and clearing the margins', async () => {
    const { storage, store, open } = setup();
    const path = 'still.png', original = fakeImage('still', 640, 480);
    storage.put(path, original);
    const session = await open(path);
    session.setMargins(margins);
    expect(session.setMargins({ ...margins })).toBe(false);
    session.undo();
    expect(session.dirty).toBe(false);
    session.redo();
    await store.save(path, session.edited());
    session.dispose();
    expect(readFake(storage.bytes(path))).toMatchObject({ width: 710, height: 505 });
    expect(storage.bytes('_originals/still.png')).toEqual(original);
    expect(JSON.parse(storage.text('_originals/still.json'))).toMatchObject({ version: 4, margins });
    const reopened = await open(path);
    expect(reopened.frame.state.margins).toEqual(margins);
    reopened.setMargins(null);
    await store.save(path, reopened.edited());
    expect(storage.bytes(path)).toEqual(original);
    expect(storage.files.has('_originals/still.json')).toBe(false);
    reopened.dispose();
  });

  it('round-trips an arrow from the margin, a hidden step, a custom start and clipped Text areas across repeated edits', async () => {
    const { storage, store, open } = setup();
    const path = 'sample.webp';
    const shot = await store.frameFromBytes(fakeImage('capture', 640, 480).buffer, 'image/png');
    const arrow = { type: 'arrow' as const, x1: -10, y1: 20, x2: 90, y2: 80, ...defaultLineStyle };
    placeInMargin(arrow, crop);
    const state = { ...emptyAnnotations(), crop, margins, marks: [step(10), arrow, step(90)] };
    state.textAreas.push({ type: 'text', x: 30, y: 40, w: 30, h: 25 });
    await store.saveDraft(path, { frames: [{ shot, state }], startingNumber: 6, interval: 1000 }, () => {});
    expect((await store.screenshotToRead(path))?.textAreas).toEqual([[{ x: 60, y: 30, w: 20, h: 25 }]]);
    for (const left of [95, 10, 60]) {
      const session = await open(path);
      expect(session.startingNumber).toBe(6);
      expect(session.frame.state.marks).toEqual(state.marks);
      session.setMargins({ ...margins, left, fill: null });
      session.frame.state.crop = { ...crop, x: 50 };
      await store.save(path, session.edited());
      session.dispose();
      expect(readFake(storage.bytes(path))).toMatchObject({ width: left + 250, height: 145 });
    }
    const final = await open(path);
    expect(final.frame.state.marks).toEqual(state.marks);
    expect(canvasOf(final.frame.state, final.frame.shot.image)).toEqual({ x: -10, y: 10, w: 310, h: 145 });
    expect(final.frame.state.margins?.fill).toBeNull();
    expect(await store.nextStepNumber(path)).toBe(8);
    final.dispose();
  });

  it('centres each padded Frame independently and offsets Text areas once in the animated WebP', async () => {
    const { storage, store, open, renderer } = setup();
    const render = vi.spyOn(renderer, 'renderFrame');
    const path = 'guide.webp';
    storage.put(path, fakeImage('first', 480, 300));
    const session = await open(path);
    session.frame.state.crop = crop;
    session.frame.state.marks.push(step(70));
    session.frame.state.textAreas.push({ type: 'text', x: 60, y: 50, w: 20, h: 10 });
    session.setMargins(margins);
    const second = await store.frameFromBytes(fakeImage('second', 180, 200).buffer, 'image/jpeg');
    second.state.textAreas.push({ type: 'text', x: 10, y: 20, w: 30, h: 40 });
    session.insertFrames([second]);
    session.setMargins({ top: 10, left: 20, right: 0, bottom: 10, fill: null });
    const expected = session.edited().frames.map(({ state }) => state);
    await store.save(path, session.edited());
    session.dispose();
    const canvas = { width: 310, height: 220 };
    expect(render.mock.calls.map((call) => call[2])).toEqual([
      { canvas, firstStep: 1, offset: { x: 0, y: 37 } }, { canvas, firstStep: 2, offset: { x: 55, y: 0 } },
    ]);
    expect(demuxFrames(storage.bytes(path)).map(({ width, height }) => ({ width, height }))).toEqual([canvas, canvas]);
    expect((await store.screenshotToRead(path))?.textAreas).toEqual([
      [{ x: 80, y: 77, w: 20, h: 10 }], [{ x: 85, y: 30, w: 30, h: 40 }],
    ]);
    expect(JSON.parse(storage.text('_originals/guide.frames/sequence.json'))).toMatchObject({ version: 4 });
    const reopened = await open(path);
    expect(reopened.frames.map(({ state }) => state)).toEqual(expected);
    reopened.dispose();
  });

  it('refuses transparent JPEGs before touching a draft, the embedded image or a redacted Original', async () => {
    const { store, storage, open, renderer } = setup();
    const path = 'sample.JPEG';
    storage.put(path, fakeImage('jpeg', 100, 100));
    const session = await open(path);
    session.setMargins({ ...margins, fill: null });
    session.frame.state.marks.push({ type: 'redact', x: 1, y: 2, w: 20, h: 10, fill: '#000000' });
    const before = storage.snapshot();
    const render = vi.spyOn(renderer, 'renderShot');
    await expect(store.save(path, session.edited())).rejects.toMatchObject({ kind: 'transparency' });
    await expect(store.saveDraft('copy.jpg', session.edited(), () => {})).rejects.toMatchObject({ kind: 'transparency' });
    expect(render).not.toHaveBeenCalled();
    expect(storage.snapshot()).toEqual(before);
    session.setMargins(margins);
    await store.save(path, session.edited());
    expect(readFake(storage.bytes(path))).toMatchObject({ width: 170, height: 125 });
    session.dispose();
  });

  it('protects invalid margin records and keeps existing files on their earlier formats', () => {
    for (const change of [{ left: -1 }, { top: 0.1 }, { bottom: 1e15 }, { fill: '#ffffff80' }]) {
      const frame = { margins: { ...margins, ...change } };
      expect(supportsEditingFormat(JSON.stringify({ version: 4, ...frame }))).toBe(false);
      expect(supportsEditingFormat(JSON.stringify({ version: 4, frames: [{}, frame] }))).toBe(false);
    }
    expect(fitsCanvas({ ...crop, w: 16384 }, 'image/webp')).toBe(false);
    expect(JSON.parse(serializeAnnotations(emptyAnnotations()))).toEqual({ version: 1, crop: null, marks: [] });
  });
});
