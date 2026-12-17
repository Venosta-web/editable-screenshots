import { describe, expect, it, vi } from 'vitest';
import { EditSession } from '../src/editSession';
import { layoutOf } from '../src/annotationPresets';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations, moveMark, type Annotations, type Mark } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';
import type { StoreSettings } from '../src/store/ports';
import { ScreenshotStore, type Shot } from '../src/store/store';
import { fakeImage, FakeRenderer, type FakeBitmap } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';

function setup() {
  const settings: StoreSettings = {
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  };
  return new ScreenshotStore(new MemoryStorage(), new FakeRenderer(), () => settings);
}

type Store = ReturnType<typeof setup>;

const highlight = (x = 2): Mark => ({ type: 'highlight', x, y: 2, w: 10, h: 8, ...defaultLineStyle });
const step = (x = 5): Mark => ({ type: 'step', x, y: 5, ...defaultStepStyle });
const marked = (...marks: Mark[]): Annotations => ({ ...emptyAnnotations(), marks });
const tagOf = (shot: Shot) => (shot.image as FakeBitmap).tag;
const tags = (session: EditSession) => session.frames.map(({ shot }) => tagOf(shot));

/** A Frame tagged `tag` as the editor gets it from the store, with these marks and the Note image it came from. */
async function frame(store: Store, tag: string, state = emptyAnnotations(), source: string | null = null): Promise<Shot> {
  const shot = await store.frameFromBytes(fakeImage(tag).buffer, 'image/png');
  return { ...shot, state, source };
}

/** An Edit session on Frames tagged with these names, the store's copy for Duplicate. */
async function sessionOf(store: Store, ...shots: (string | Shot)[]): Promise<EditSession> {
  const frames = await Promise.all(shots.map(async (shot) => (typeof shot === 'string' ? frame(store, shot) : shot)));
  return new EditSession({ frames, interval: 2000 }, (shot) => store.copyOf(shot));
}

describe('the Edit session', () => {
  const mask = () => ({ type: 'redact' as const, x: 7, y: 6, w: 5, h: 4, fill: '#123456' });

  it('scales a selected layout onto one Frame, preserving unrelated items and undoing the whole change', async () => {
    const store = setup();
    const source = marked(mask(), highlight(), step());
    source.crop = { x: 4, y: 6, w: 72, h: 78 };
    source.textAreas = [{ type: 'text', x: 12, y: 9, w: 40, h: 24 }];
    const size = { width: 80, height: 90 };
    const preset = layoutOf(source, size, ['crop', 'text', 'highlight']);
    const existing = marked(step(30), highlight(8));
    existing.crop = { x: 1, y: 2, w: 38, h: 25 };
    existing.textAreas = [{ type: 'text', x: 15, y: 10, w: 10, h: 10 }];
    const session = await sessionOf(store, 'first', await frame(store, 'next', structuredClone(existing)));
    session.show(1);
    const added = session.applyLayout(preset);
    expect(added).toEqual([
      { ...highlight(), x: 1, y: 0, w: 5, h: 4 },
      { type: 'text', x: 6, y: 3, w: 20, h: 8 },
    ]);
    expect(session.preview).toBeUndefined();
    expect(session.frame.state).toEqual({
      version: 1, crop: { x: 2, y: 2, w: 36, h: 26 },
      marks: [...existing.marks, added![0]], textAreas: [...existing.textAreas, added![1]],
    });
    expect(session.frames[0]!.state).toEqual(emptyAnnotations());
    expect(session.undo()).toBe(true);
    expect(session.frame.state).toEqual(existing);
    expect(session.canUndo).toBe(false);
    expect(session.redo()).toBe(true);
    expect(session.pastedItems).toEqual(added);
    session.applyLayout(layoutOf(source, size, ['crop']));
    expect(session.undo()).toBe(true);
    expect(session.frame.state).toEqual(existing);
    session.dispose();
  });

  it('requires a new check on every reuse, including thin masks, without changing the existing crop', async () => {
    const store = setup();
    const existing = marked(step());
    existing.crop = { x: 1, y: 1, w: 35, h: 28 };
    const session = await sessionOf(store, await frame(store, 'first', structuredClone(existing)), 'second');
    const source = marked({ ...mask(), w: 1, h: 1 });
    const preset = layoutOf(source, { width: 80, height: 60 }, ['redact']);
    const scaled = { ...mask(), x: 3, y: 3, w: 1, h: 1 };
    expect(session.applyLayout(preset)).toEqual([scaled]);
    expect(session.frame.state.crop).toEqual(existing.crop);
    expect(session.uncheckedFrame).toBe(0);
    session.preview!.confirm(session.frame.state, true);
    session.show(1);
    expect(session.applyLayout(preset)).toEqual([scaled]);
    expect(session.uncheckedFrame).toBe(1);
    expect(() => session.edited()).toThrow(/Redactions/);
    session.undo();
    expect(session.uncheckedFrame).toBe(-1);
    session.redo();
    expect(session.uncheckedFrame).toBe(1);
    session.preview!.confirm(session.frame.state, true);
    expect(session.edited().frames).toHaveLength(2);
    session.applyLayout(preset);
    expect(session.uncheckedFrame).toBe(1);
    expect(preset.state.marks).toEqual(source.marks);
    session.dispose();
  });

  it('refuses partial application when an item would disappear', async () => {
    const store = setup();
    const session = await sessionOf(store, 'only');
    const preset = layoutOf(marked(step(), { ...mask(), x: 70 }), { width: 40, height: 30 }, ['step', 'redact']);
    expect(session.applyLayout(preset)).toBeNull();
    expect(session.canUndo).toBe(false);
    expect(session.frame.state).toEqual(emptyAnnotations());
    session.dispose();
  });

  it('undoes pasted marks together in the destination and restores review on redo, including after reordering', async () => {
    const store = setup();
    const source = marked(mask(), step());
    const destination = marked(highlight());
    const session = await sessionOf(store, await frame(store, 'source', structuredClone(source)),
      await frame(store, 'destination', structuredClone(destination)), 'last');
    session.show(1);
    session.paste(structuredClone(source.marks));
    session.show(2);
    expect(session.uncheckedFrame).toBe(1);
    expect(() => session.edited()).toThrow(/Redactions/);
    expect(session.undo()).toBe(true);
    expect(session.current).toBe(1);
    expect(session.dirty).toBe(false);
    expect(session.canUndo).toBe(false);
    expect(session.edited().frames.map(({ state }) => state)).toEqual([source, destination, emptyAnnotations()]);
    expect(session.redo()).toBe(true);
    expect(session.pastedItems).toEqual(source.marks);
    expect(session.uncheckedFrame).toBe(1);
    session.moveFrame(1, 2);
    expect(session.uncheckedFrame).toBe(2);
    session.preview!.confirm(session.frame.state, true);
    expect(session.edited().replacement).toBeUndefined();
    expect(session.edited().frames[2]!.state).toEqual(marked(highlight(), mask(), step()));
    session.change(() => { moveMark(session.frame.state.marks[1]!, 3, 5); });
    expect(session.uncheckedFrame).toBe(2);
    expect(session.frames[0]!.state).toEqual(source);
    session.undo();
    expect(session.uncheckedFrame).toBe(-1);
    session.change(() => { session.frame.state.crop = { x: 0, y: 0, w: 10, h: 20 }; });
    expect(() => session.edited()).toThrow(/Redactions/);
    session.dispose();
  });

  it('keeps pasted masks distinct from existing masks even when identical, duplicated or removed', async () => {
    const store = setup();
    const session = await sessionOf(store, await frame(store, 'still', marked(mask())));
    const original = session.frame.state.marks[0]!;
    session.paste([step()]);
    expect(session.preview).toBeUndefined();
    const pasted = mask();
    session.paste([pasted]);
    session.duplicate([pasted, original], { x: 0, y: 0, w: 100, h: 100 });
    session.change(() => { session.frame.state.marks.splice(2, 1); });
    expect(session.uncheckedFrame).toBe(0);
    session.change(() => { session.frame.state.marks.pop(); });
    expect(session.uncheckedFrame).toBe(-1);
    session.undo();
    expect(() => session.edited()).toThrow(/Redactions/);
    session.preview!.confirm(session.frame.state, true);
    session.duplicateFrame(0);
    expect(session.uncheckedFrame).toBe(1);
    session.deleteFrame(1);
    expect(session.uncheckedFrame).toBe(-1);
    session.dispose();
  });

  it('requires a new check on a fresh paste at previously confirmed positions', async () => {
    const session = await sessionOf(setup(), 'still');
    session.paste([mask()]);
    session.preview!.confirm(session.frame.state, true);
    session.undo();
    expect(session.preview).toBeUndefined();
    session.paste([mask()]);
    expect(() => session.edited()).toThrow(/Redactions/);
    session.dispose();
  });

  it('brings a deleted Frame back on Undo, with its image and marks', async () => {
    const store = setup();
    const session = await sessionOf(store, 'one', await frame(store, 'two', marked(highlight())), 'three');

    expect(session.deleteFrame(1)).toBe(true);
    expect(tags(session)).toEqual(['one', 'three']);
    expect(session.undo()).toBe(true);

    expect(tags(session)).toEqual(['one', 'two', 'three']);
    expect(session.frames[1]!.state).toEqual(marked(highlight()));
    // The last Frame stays: a Screenshot has at least one.
    session.deleteFrame(0);
    session.deleteFrame(0);
    expect(session.deleteFrame(0)).toBe(false);
    expect(tags(session)).toEqual(['three']);
  });

  it('has no unsaved changes once every change is undone', async () => {
    const session = await sessionOf(setup(), 'one');
    expect(session.dirty).toBe(false);

    session.change(() => session.frame.state.marks.push(highlight()));
    session.setInterval(3000);
    expect(session.dirty).toBe(true);

    session.undo();
    expect(session.dirty).toBe(true);
    session.undo();
    expect(session.dirty).toBe(false);
    session.redo();
    expect(session.dirty).toBe(true);
  });

  it('shows the Frame a change was made on when it is undone or redone', async () => {
    const session = await sessionOf(setup(), 'one', 'two', 'three');
    session.show(2);
    session.change(() => session.frame.state.marks.push(highlight()));
    session.show(0);

    expect(session.undo()).toBe(true);
    expect(session.current).toBe(2);
    expect(session.frame.state.marks).toEqual([]);

    session.show(1);
    expect(session.redo()).toBe(true);
    expect(session.current).toBe(2);
    expect(session.frame.state.marks).toEqual([highlight()]);
    expect(session.redo()).toBe(false);
  });

  it('forgets what Redo could bring back once a new change is made', async () => {
    const session = await sessionOf(setup(), 'one');
    session.change(() => session.frame.state.marks.push(highlight(1)));
    session.undo();
    expect(session.canRedo).toBe(true);

    session.change(() => session.frame.state.marks.push(highlight(7)));

    expect(session.canRedo).toBe(false);
    expect(session.redo()).toBe(false);
    expect(session.frame.state.marks).toEqual([highlight(7)]);
  });

  it('undoes a whole drag or run of arrow keys in one step', async () => {
    const session = await sessionOf(setup(), await frame(setup(), 'one', marked(highlight(2))));
    const gesture = session.begin();
    const mark = session.frame.state.marks[0]!;
    for (let i = 0; i < 5; i++) moveMark(mark, 1, 0);
    expect(gesture.end()).toBe(true);

    expect(session.frame.state.marks).toEqual([highlight(7)]);
    expect(session.undo()).toBe(true);
    expect(session.frame.state.marks).toEqual([highlight(2)]);
    expect(session.canUndo).toBe(false);
  });

  it('puts a cancelled drag back without leaving anything to undo', async () => {
    const session = await sessionOf(setup(), await frame(setup(), 'one', marked(highlight(2))));
    session.change(() => session.frame.state.marks.push(step()));
    session.undo();

    const gesture = session.begin();
    moveMark(session.frame.state.marks[0]!, 9, 9);
    gesture.cancel();

    expect(session.frame.state.marks).toEqual([highlight(2)]);
    expect(session.dirty).toBe(false);
    expect(session.canUndo).toBe(false);
    // Redo is still there: nothing was changed.
    expect(session.redo()).toBe(true);
    expect(session.frame.state.marks).toEqual([highlight(2), step()]);
  });

  it('makes no Undo step for a drag that ends where it began', async () => {
    const session = await sessionOf(setup(), await frame(setup(), 'one', marked(highlight(2))));
    session.change(() => session.frame.state.marks.push(step()));
    session.undo();

    const still = session.begin();
    expect(still.end()).toBe(false);
    const back = session.begin();
    moveMark(session.frame.state.marks[0]!, 4, 0);
    moveMark(session.frame.state.marks[0]!, -4, 0);
    expect(back.end()).toBe(false);

    expect(session.canUndo).toBe(false);
    expect(session.canRedo).toBe(true);
  });

  it('duplicates a Frame with its own copy of the marks and the Note image it came from', async () => {
    const store = setup();
    const session = await sessionOf(store, await frame(store, 'one', marked(highlight()), 'a'.repeat(64)), 'two');

    session.duplicateFrame(0);

    expect(tags(session)).toEqual(['one', 'one', 'two']);
    expect(session.current).toBe(1);
    const [original, copy] = session.frames;
    expect(copy!.shot).not.toBe(original!.shot);
    expect(copy!.shot.source).toBe('a'.repeat(64));
    // Saving gives the copy an Original of its own.
    expect(copy!.shot.stored).not.toBe(original!.shot.stored);
    expect(copy!.state).toEqual(original!.state);
    copy!.state.marks.push(step());
    expect(original!.state.marks).toEqual([highlight()]);
  });

  it('knows which Note images are already Frames, and picks each image once', async () => {
    const store = setup();
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    const c = 'c'.repeat(64);
    const session = await sessionOf(store, 'one', await frame(store, 'two', emptyAnnotations(), a));

    expect([...session.takenFingerprints()]).toEqual([a]);
    const picked = session.newImages([{ fingerprint: b }, { fingerprint: a }, { fingerprint: c }, { fingerprint: b }]);
    expect(picked).toEqual([{ fingerprint: b }, { fingerprint: c }]);

    session.show(0);
    session.insertFrames([await frame(store, 'three', emptyAnnotations(), b)]);
    expect(tags(session)).toEqual(['one', 'three', 'two']);
    expect(session.current).toBe(1);
    expect(session.takenFingerprints()).toEqual(new Set([a, b]));
  });

  it('numbers Step markers across Frames in their new order after a move', async () => {
    const store = setup();
    const session = await sessionOf(store,
      await frame(store, 'one', marked(step(1), step(2))), await frame(store, 'two', marked(step(3))), 'three');
    expect([0, 1, 2].map((index) => session.firstStep(index))).toEqual([1, 3, 4]);

    expect(session.moveFrame(0, 2)).toBe(true);

    expect(tags(session)).toEqual(['two', 'three', 'one']);
    expect(session.current).toBe(2);
    expect([0, 1, 2].map((index) => session.firstStep(index))).toEqual([1, 2, 2]);
    expect(session.firstStep()).toBe(2);
    expect(session.moveFrame(0, 3)).toBe(false);
  });

  it('closes every image it held once, deleted and duplicated Frames included', async () => {
    const store = setup();
    const session = await sessionOf(store, 'one', 'two');
    session.duplicateFrame(0);
    session.insertFrames([await frame(store, 'three')]);
    const images = new Set(session.frames.map(({ shot }) => shot.image));
    session.deleteFrame(3);
    expect(tags(session)).toEqual(['one', 'one', 'three']);
    const closes = [...images].map((image) => vi.spyOn(image, 'close'));
    expect(closes).toHaveLength(3);

    session.dispose();
    session.dispose();

    for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
  });
});
