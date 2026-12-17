import { describe, expect, it, vi } from 'vitest';
import { defaultLineStyle } from '../../src/lineStyle';
import { emptyAnnotations } from '../../src/marks';
import { defaultStepStyle } from '../../src/stepStyle';
import { ScreenshotStore, type EditedFrame } from '../../src/store/store';
import { isAnimatedImage } from '../../src/webp';
import { FakeRenderer, fakeImage, readFake } from '../support/fakeRenderer';
import { MemoryStorage } from '../support/memoryStorage';

async function setup(count = 1) {
  const storage = new MemoryStorage();
  const renderer = new FakeRenderer();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const frames: EditedFrame[] = [];
  for (let i = 0; i < count; i++) {
    const shot = await store.frameFromBytes(fakeImage('capture' + i).buffer, 'image/png');
    const state = emptyAnnotations();
    state.marks.push({ type: 'pixelate', x: 1, y: 1, w: 12, h: 12 });
    frames.push({ shot, state });
  }
  return { store, storage, renderer, edited: { interval: 1000, frames } };
}

describe('the first Save of a pasted Screenshot', () => {
  it('does not write any Frame if applying a Redaction to Frame 2 fails', async () => {
    const { storage, store, renderer, edited } = await setup(2);
    edited.frames[1]!.state.marks.push({ type: 'redact', x: 1, y: 2, w: 6, h: 7, fill: '#ffffff' });
    renderer.failOnce((method) => method === 'renderShot');
    const insert = vi.fn();
    await expect(store.saveDraft('a.webp', edited, insert)).rejects.toThrow();
    expect(storage.files.size).toBe(0);
    expect([...storage.folders]).toEqual(['']);
    expect(insert).not.toHaveBeenCalled();
    await store.saveDraft('a.webp', edited, insert);
    expect(insert).toHaveBeenCalledOnce();
    const loaded = await store.load('a.webp');
    expect(loaded.frames.map((frame) => frame.state)).toEqual(edited.frames.map((frame) => frame.state));
  });

  it('keeps the protected source after an insertion failure even if Undo removes the rectangle', async () => {
    const { store, storage, edited } = await setup();
    const frame = edited.frames[0]!;
    const copy = store.copyOf(frame.shot);
    frame.state.marks = [{ type: 'redact', x: 1, y: 2, w: 6, h: 7, fill: '#ffffff' }];
    await expect(store.saveDraft('a.png', edited, () => { throw new Error('Insertion failed'); })).rejects.toThrow();
    expect(copy.image).not.toBe(frame.shot.image);
    frame.state = emptyAnnotations();
    await store.saveDraft('a.png', edited, vi.fn());
    expect(readFake(storage.bytes('a.png')).tag).toBe('shot(capture0;marks=1,pixelated=0)');
    expect(storage.files.size).toBe(1);
  });

  it('creates only the finished attachment for an unchanged still', async () => {
    const { storage, store, edited } = await setup();
    edited.frames[0]!.state = emptyAnnotations();
    const insert = vi.fn(() => expect(storage.bytes('a.png')).toEqual(fakeImage('capture0')));
    expect(storage.snapshot()).toEqual({});
    await store.saveDraft('a.png', edited, insert);
    expect(insert).toHaveBeenCalledOnce();
    expect([...storage.files.keys()]).toEqual(['a.png']);
  });

  it.each([1, 2])('has finished Originals and records before the new attachment is embedded (%i Frames)', async (count) => {
    const { storage, store, edited } = await setup(count);
    const path = count === 1 ? 'a.png' : 'a.webp';
    const create = vi.spyOn(storage, 'createScreenshot');
    const originals = vi.spyOn(storage, 'writeBinary');
    await store.saveDraft(path, edited, () => {
      expect(isAnimatedImage(storage.bytes(path))).toBe(count === 2);
      expect(storage.files.has(count === 1 ? '_originals/a.json' : '_originals/a.frames/sequence.json')).toBe(true);
    });
    expect(create).toHaveBeenCalledOnce();
    expect(originals.mock.calls.map(([, bytes]) => readFake(bytes).tag)).toEqual(
      edited.frames.map((_, i) => 'burned(capture' + i + ')'),
    );
    expect((await store.open(path)).kind).toBe('ready');
    expect((await store.load(path)).frames.map((shot) => shot.state)).toEqual(edited.frames.map((f) => f.state));
  });

  it.each([1, 2])('removes its own files after an insertion failure and safely retries (%i Frames)', async (count) => {
    const { storage, store, edited } = await setup(count);
    const path = count === 1 ? 'a.png' : 'a.webp';
    storage.put('_originals/another.png', fakeImage('unrelated'));
    const before = storage.snapshot();
    await expect(store.saveDraft(path, edited, () => { throw new Error('Note changed'); })).rejects.toThrow('Note changed');
    expect(storage.snapshot()).toEqual(before);
    expect(await store.canCreateDraft(path)).toBe(true);
    const insert = vi.fn();
    await store.saveDraft(path, edited, insert);
    expect(insert).toHaveBeenCalledOnce();
  });

  it.each(['writeBinary', 'write', 'createScreenshot'])('cleans up a failed %s without inserting an embed', async (op) => {
    const { storage, store, edited } = await setup(2);
    const insert = vi.fn();
    storage.failOnce((operation) => operation === op);
    await expect(store.saveDraft('a.webp', edited, insert)).rejects.toThrow();
    expect(insert).not.toHaveBeenCalled();
    expect(storage.snapshot()).toEqual({});
    expect([...storage.folders]).toEqual(['']);
    await store.saveDraft('a.webp', edited, insert);
    expect(insert).toHaveBeenCalledOnce();
  });

  it.each(['a.webp', '_originals/a.json', '_originals/a.webp', '_originals/a.frames/sequence.json'])(
    'does not overwrite an existing %s', async (existing) => {
      const { storage, store, edited } = await setup(2);
      storage.put(existing, 'another image');
      const before = storage.snapshot();
      expect(await store.canCreateDraft('a.webp')).toBe(false);
      await expect(store.saveDraft('a.webp', edited, vi.fn())).rejects.toThrow();
      expect(storage.snapshot()).toEqual(before);
    },
  );
});
