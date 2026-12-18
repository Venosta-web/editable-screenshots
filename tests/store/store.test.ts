import { describe, expect, it } from 'vitest';
import { fingerprintOf } from '../../src/fingerprint';
import { defaultLineStyle } from '../../src/lineStyle';
import { emptyAnnotations, serializeAnnotations, type Annotations, type Mark } from '../../src/marks';
import { readSequence } from '../../src/sequence';
import { defaultStepStyle } from '../../src/stepStyle';
import type { StoreSettings } from '../../src/store/ports';
import { ScreenshotStore, type Shot } from '../../src/store/store';
import { isAnimatedImage, muxAnimated } from '../../src/webp';
import { fakeImage, readFake, type FakeBitmap } from '../support/fakeRenderer';
import { FakeRenderer } from '../support/fakeRenderer';
import { MemoryStorage } from '../support/memoryStorage';

function setup(overrides: Partial<StoreSettings> = {}) {
  const settings: StoreSettings = {
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour, ...overrides,
  };
  const storage = new MemoryStorage();
  const renderer = new FakeRenderer();
  const store = new ScreenshotStore(storage, renderer, () => settings);
  return { storage, renderer, store, settings };
}

const highlight = (x = 2): Mark => ({ type: 'highlight', x, y: 2, w: 10, h: 8, ...defaultLineStyle });
const pixelate = (x = 4): Mark => ({ type: 'pixelate', x, y: 4, w: 12, h: 6 });
const marked = (...marks: Mark[]): Annotations => ({ ...emptyAnnotations(), marks });
const tagOf = (shot: Shot) => (shot.image as FakeBitmap).tag;

type Store = ReturnType<typeof setup>['store'];

/** Opens a Screenshot as the editor does and saves its Frames with these states, in this order. */
async function saveStates(store: Store, path: string, states: Annotations[], extra: Shot[] = []): Promise<string> {
  const { frames, interval } = await store.load(path);
  const shots = [...frames, ...extra];
  const edited = states.map((state, index) => ({ shot: shots[index]!, state }));
  return (await store.save(path, { frames: edited, interval })).path;
}

/** A Screenshot sequence `shot.webp` with the Frames tagged `one` and `two`, the first with a Highlight. */
async function sequence(store: Store, storage: MemoryStorage): Promise<void> {
  storage.put('shot.webp', fakeImage('one'));
  const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');
  await saveStates(store, 'shot.webp', [marked(highlight()), emptyAnnotations()], [two]);
}

const framesFolder = '_originals/shot.frames';
const framesIn = (storage: MemoryStorage) => Object.keys(storage.snapshot()).filter((path) => path.startsWith(`${framesFolder}/`));

describe('the Screenshot store', () => {
  it('distinguishes unedited images and missing Originals without pairing or reading image bytes', async () => {
    const { store, storage } = setup({ originalsFolder: '.private' });
    storage.put('Docs/a.png', fakeImage('finished'));
    storage.put('Docs/b.png', fakeImage('finished'));
    storage.put('Docs/.private/b.json', serializeAnnotations(marked(highlight())));
    storage.put('Docs/c.png', fakeImage('finished'));
    storage.put('Docs/.private/c.png', fakeImage('clear'));
    const before = storage.snapshot();
    storage.failOnce(operation => operation === 'readBinary');
    expect(await store.inspectForCollection('Docs/a.png')).toMatchObject({ status: 'unedited', unchecked: false });
    expect(await store.inspectForCollection('Docs/b.png')).toMatchObject({ status: 'missing', unchecked: false });
    expect(await store.inspectForCollection('Docs/c.png')).toMatchObject({ status: 'saved', unchecked: false });
    expect(storage.snapshot()).toEqual(before);
  });

  it('checks saved Fingerprints and reversible marks independently, without reading the clear Original', async () => {
    const { store, storage } = setup({ pixelation: 'secure' });
    const image = fakeImage('finished');
    const fingerprint = await fingerprintOf(image.buffer);
    const record = (burned: boolean) => serializeAnnotations(marked(pixelate()), { fingerprint, burned });
    storage.put('a.png', image);
    storage.put('_originals/a.png', fakeImage('clear'));
    storage.put('_originals/a.json', record(false));
    storage.failOnce((operation, path) => operation === 'readBinary' && path.includes('_originals'));
    expect(await store.inspectForCollection('a.png')).toEqual({
      status: 'saved', outside: false, reversible: true, unchecked: false,
    });
    storage.put('a.png', fakeImage('outside'));
    const before = storage.snapshot();
    expect(await store.inspectForCollection('a.png')).toMatchObject({ outside: true, reversible: true });
    expect(storage.snapshot()).toEqual(before);
    storage.put('_originals/a.json', record(true));
    expect(await store.inspectForCollection('a.png')).toMatchObject({ outside: true, reversible: false });
    storage.files.delete('_originals/a.png');
    storage.put('_originals/a.json', record(false));
    storage.failOnce(operation => operation === 'readBinary');
    expect(await store.inspectForCollection('a.png')).toEqual({
      status: 'missing', outside: false, reversible: true, unchecked: true,
    });
    storage.put('_originals/a.json', '{"version":9999}');
    expect(await store.inspectForCollection('a.png')).toMatchObject({ unchecked: true, outside: false });
  });

  it('reviews only the selected attachment and checks saved pixelation independently of current settings', async () => {
    const { store, storage } = setup({ originalsFolder: 'Private', pixelation: 'secure' });
    const mark = marked(pixelate());
    storage.put('Docs/settings.png', fakeImage('finished'));
    storage.put('Docs/Private/settings.png', fakeImage('clear'));
    storage.put('Docs/Private/settings.json', serializeAnnotations(mark, { fingerprint: null, burned: false }));
    storage.put('Other/Private/unrelated.json', serializeAnnotations(mark));
    const before = storage.snapshot();
    storage.failOnce(operation => operation === 'readBinary');
    expect(await store.inspectForExport('Docs/settings.png')).toEqual({
      reversible: true, excluded: ['Docs/Private/settings.png', 'Docs/Private/settings.json'],
    });
    expect(storage.snapshot()).toEqual(before);
    storage.put('Docs/Private/settings.json', serializeAnnotations(mark, { fingerprint: null, burned: true }));
    expect((await store.inspectForExport('Docs/settings.png')).reversible).toBeUndefined();
    storage.files.delete('Docs/Private/settings.png');
    expect((await store.inspectForExport('Docs/settings.png')).missingOriginal).toBe(true);
    storage.put('Docs/Private/settings.json', '{"version":9999}');
    expect((await store.inspectForExport('Docs/settings.png')).unchecked).toBe(true);
    storage.failOnce(operation => operation === 'read');
    expect(await store.inspectForExport('Docs/settings.png')).toEqual({
      missingOriginal: true, unchecked: true, excluded: ['Docs/Private/settings.json'],
    });
    expect((await store.inspectForExport('gone.png')).missing).toBe(true);
  });

  it('checks individual Frames without opening, pairing or changing the sequence', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    const record = framesFolder + '/sequence.json';
    const saved = readSequence(storage.text(record))!;
    storage.put(record, JSON.stringify({
      frames: saved.frames.map(({ id, original }, i) => ({ id, original, marks: [pixelate()], burned: i === 0 })),
    }));
    const before = storage.snapshot();
    storage.failOnce(operation => operation === 'readBinary');
    expect(await store.inspectForExport('shot.webp')).toEqual({
      reversible: [2], excluded: [record, ...saved.frames.map(frame => framesFolder + '/' + frame.original)],
    });
    expect((await store.inspectForExport('shot.webp', [1])).excluded).toEqual([
      record, framesFolder + '/' + saved.frames[1]!.original,
    ]);
    expect(await store.inspectForCollection('shot.webp')).toMatchObject({ reversible: true, outside: false });
    expect(storage.snapshot()).toEqual(before);
  });

  it('reports the position of missing editable Frames without loading any Original pixels for export', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    const record = framesFolder + '/sequence.json';
    const saved = readSequence(storage.text(record))!;
    expect(await store.inspectForCollection('shot.webp')).toMatchObject({ status: 'saved', outside: false });
    storage.files.delete(framesFolder + '/' + saved.frames[1]!.original);
    storage.put('shot.webp', fakeImage('outside'));
    const before = storage.snapshot();
    storage.failOnce((operation, path) => operation === 'readBinary' && path.includes('_originals'));
    expect(await store.sequenceInventory('shot.webp')).toEqual({ count: 2, missing: [2] });
    expect(await store.inspectForCollection('shot.webp')).toMatchObject({ status: 'missing', outside: true, unchecked: false });
    await expect(store.inspectForCollection('shot.webp', AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    expect(await store.sequenceInventory('shot.png')).toBeNull();
    expect(storage.snapshot()).toEqual(before);
    storage.put(record, JSON.stringify({ frames: [saved.frames[0], { original: '../private.png' }] }));
    await expect(store.sequenceInventory('shot.webp')).rejects.toThrow('Incomplete sequence');
  });

  it('never gives a PNG the Frames of the Screenshot sequence beside it', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    const frames = framesIn(storage).map((path) => [path, storage.snapshot()[path]]);
    storage.put('shot.png', fakeImage('png'));

    expect(await store.open('shot.png')).toEqual({ kind: 'ready' });
    const loaded = await store.load('shot.png');
    expect(loaded.frames.map(tagOf)).toEqual(['png']);
    await saveStates(store, 'shot.png', [marked(highlight())]);

    expect(framesIn(storage).map((path) => [path, storage.snapshot()[path]])).toEqual(frames);
    expect((await store.load('shot.webp')).frames.map(tagOf)).toEqual(['one', 'two']);
  });

  it('refuses a Screenshot sequence changed into another animated image before trashing its Frames', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    storage.put('shot.webp', muxAnimated([fakeImage('x'), fakeImage('y')], { width: 40, height: 30 }, 500));

    expect(await store.open('shot.webp')).toEqual({ kind: 'outside-edit', restoreFrom: 'frames' });
    expect(await store.keep('shot.webp', 'frames')).toEqual({ kind: 'animated' });
    expect(framesIn(storage)).toHaveLength(3);
    expect(storage.trashed).toEqual([]);

    // Changed into a still image, keeping it lets the Frames go.
    storage.put('shot.webp', fakeImage('still'));
    expect(await store.keep('shot.webp', 'frames')).toEqual({ kind: 'ready' });
    expect(storage.trashed).toEqual([framesFolder]);
  });

  it('writes nothing when a Frame fails to render', async () => {
    const { store, storage, renderer } = setup();
    await sequence(store, storage);
    const before = storage.snapshot();

    renderer.failOnce((method) => method === 'renderFrame');
    await expect(saveStates(store, 'shot.webp', [marked(highlight(1), highlight(3)), marked(highlight())])).rejects.toThrow();
    expect(storage.snapshot()).toEqual(before);

    storage.put('plain.png', fakeImage('plain'));
    const plain = storage.snapshot();
    renderer.failOnce((method) => method === 'renderShot');
    await expect(saveStates(store, 'plain.png', [marked(highlight())])).rejects.toThrow();
    expect(storage.snapshot()).toEqual(plain);
  });

  it('leaves the marks as they were when a save fails after rendering, so the next open sees an Outside edit', async () => {
    const { store, storage } = setup();
    storage.put('shot.png', fakeImage('shot'));
    await saveStates(store, 'shot.png', [marked(highlight())]);
    const marks = storage.text('_originals/shot.json');

    storage.failOnce((operation, path) => operation === 'write' && path.endsWith('.json'));
    await expect(saveStates(store, 'shot.png', [marked(highlight(1), highlight(5))])).rejects.toThrow();

    expect(storage.text('_originals/shot.json')).toBe(marks);
    expect(await store.open('shot.png')).toEqual({ kind: 'outside-edit', restoreFrom: 'original' });
  });

  it('turns a Screenshot sequence down to one Frame into a plain Screenshot', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    const { frames, interval } = await store.load('shot.webp');

    const path = (await store.save('shot.webp', { frames: [{ shot: frames[1]!, state: marked(highlight()) }], interval })).path;

    expect(path).toBe('shot.webp');
    expect(storage.trashed).toEqual([framesFolder]);
    expect(readFake(storage.bytes('_originals/shot.webp')).tag).toBe('two');
    expect(await store.open('shot.webp')).toEqual({ kind: 'ready' });
    const plain = await store.load('shot.webp');
    expect(plain.frames.map(tagOf)).toEqual(['two']);
    expect(plain.frames[0]!.state.marks).toHaveLength(1);
  });

  it('makes the Original the Screenshot again when no crop, mark or Text area is left', async () => {
    const { store, storage } = setup();
    storage.put('shot.png', fakeImage('shot'));
    await saveStates(store, 'shot.png', [marked(highlight())]);

    await saveStates(store, 'shot.png', [emptyAnnotations()]);

    expect(readFake(storage.bytes('shot.png')).tag).toBe('shot');
    expect(await storage.exists('_originals')).toBe(false);
  });

  it('renames a Screenshot that gets a second Frame to .webp, with its own Original as Frame 1', async () => {
    const { store, storage } = setup();
    storage.put('shot.png', fakeImage('one'));
    await saveStates(store, 'shot.png', [marked(highlight())]);
    const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');

    const path = await saveStates(store, 'shot.png', [marked(highlight()), emptyAnnotations()], [two]);

    expect(path).toBe('shot.webp');
    expect(await storage.exists('shot.png')).toBe(false);
    expect(isAnimatedImage(storage.bytes('shot.webp'))).toBe(true);
    expect(await storage.exists('_originals/shot.png')).toBe(false);
    expect(await storage.exists('_originals/shot.json')).toBe(false);
    const record = readSequence(storage.text(`${framesFolder}/sequence.json`));
    expect(record?.fingerprint).toBe(await fingerprintOf(storage.bytes('shot.webp').slice().buffer));
    const loaded = await store.load('shot.webp');
    expect(loaded.frames.map(tagOf)).toEqual(['one', 'two']);
    expect(loaded.frames.map((frame) => frame.state.marks.length)).toEqual([1, 0]);
  });

  it('never leaves a clear Original with Secure pixelation, also when a failed save is repeated', async () => {
    const { store, storage } = setup({ pixelation: 'secure' });
    storage.put('shot.png', fakeImage('clear'));
    const { frames, interval } = await store.load('shot.png');
    const edited = { frames: [{ shot: frames[0]!, state: marked(pixelate()) }], interval };

    storage.failOnce((operation) => operation === 'modifyScreenshot');
    await expect(store.save('shot.png', edited)).rejects.toThrow();
    await store.save('shot.png', edited);

    const images = Object.keys(storage.snapshot()).filter((path) => path.startsWith('_originals/') && !path.endsWith('.json'));
    expect(images).toEqual(['_originals/shot.png']);
    expect(readFake(storage.bytes('_originals/shot.png')).tag).toBe('burned(clear)');
    expect((await store.load('shot.png')).frames[0]!.burnedAreas).toBe('4,4,12,6');
  });

  it('trusts marks saved before Fingerprints existed to match their Screenshot', async () => {
    const { store, storage } = setup();
    storage.put('shot.png', fakeImage('shot'));
    await saveStates(store, 'shot.png', [marked(highlight())]);
    storage.put('shot.png', fakeImage('changed outside'));
    expect(await store.open('shot.png')).toEqual({ kind: 'outside-edit', restoreFrom: 'original' });

    storage.put('_originals/shot.json', serializeAnnotations(marked(highlight())));
    expect(await store.open('shot.png')).toEqual({ kind: 'ready' });
  });

  it('makes a Frame from a Note image with its marks and the Note image\'s Fingerprint', async () => {
    const { store, storage } = setup();
    storage.put('other.png', fakeImage('other'));
    await saveStates(store, 'other.png', [marked(highlight())]);
    const fingerprint = await fingerprintOf(storage.bytes('other.png').slice().buffer);

    const frame = await store.frameFromNoteImage('other.png', fingerprint);
    expect(tagOf(frame)).toBe('other');
    expect(frame.state.marks).toHaveLength(1);
    expect(frame.source).toBe(fingerprint);

    // After an Outside edit the marks no longer describe the image, so the Frame starts from what the note shows.
    storage.put('other.png', fakeImage('edited outside'));
    const changed = await fingerprintOf(storage.bytes('other.png').slice().buffer);
    const fresh = await store.frameFromNoteImage('other.png', changed);
    expect(tagOf(fresh)).toBe('edited outside');
    expect(fresh.state.marks).toEqual([]);
    expect(fresh.source).toBe(changed);
  });

  it('gives a Screenshot copy a copy of the Original when it opens, unless it was just pasted', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(highlight())]);
    storage.put('b.png', storage.bytes('a.png'));
    storage.put('c.png', storage.bytes('a.png'));

    expect(await store.open('b.png')).toEqual({ kind: 'ready' });
    expect(await store.open('c.png', { pasted: true })).toEqual({ kind: 'ready' });

    expect(readFake(storage.bytes('_originals/b.png')).tag).toBe('a');
    expect(await storage.exists('_originals/a.png')).toBe(true);
    expect(await storage.exists('_originals/c.png')).toBe(false);
    expect((await store.load('b.png')).frames[0]!.state.marks).toHaveLength(1);
  });

  it('lists the Originals whose pixelation is not burned in, a Frame\'s included', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    storage.put('b.png', fakeImage('b'));
    await saveStates(store, 'b.png', [marked(highlight())]);
    storage.put('shot.webp', fakeImage('one'));
    const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');
    await saveStates(store, 'shot.webp', [marked(pixelate()), marked(highlight())], [two]);

    expect((await store.clearOriginals()).count).toBe(2);
  });

  it('burns pixelation into clear Originals without making their Screenshots look changed outside', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    storage.put('shot.webp', fakeImage('one'));
    const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');
    await saveStates(store, 'shot.webp', [marked(pixelate()), emptyAnnotations()], [two]);
    const sequenceBefore = readSequence(storage.text(`${framesFolder}/sequence.json`));

    expect(await store.burnIn(await store.clearOriginals())).toEqual({ burned: 2, failed: 0 });

    expect(readFake(storage.bytes('_originals/a.png')).tag).toBe('burned(a)');
    const frames = (await store.load('shot.webp')).frames;
    expect(frames.map(tagOf)).toEqual(['burned(one)', 'two']);
    expect(frames[0]!.burnedAreas).toBe('4,4,12,6');
    expect(readSequence(storage.text(`${framesFolder}/sequence.json`))?.fingerprint).toBe(sequenceBefore?.fingerprint);
    expect(await store.open('a.png')).toEqual({ kind: 'ready' });
    expect(await store.open('shot.webp')).toEqual({ kind: 'ready' });
    expect((await store.clearOriginals()).count).toBe(0);
  });

  it('burns in the other Originals when one fails', async () => {
    const { store, storage, renderer } = setup();
    for (const name of ['a', 'b']) {
      storage.put(`${name}.png`, fakeImage(name));
      await saveStates(store, `${name}.png`, [marked(pixelate())]);
    }

    renderer.failOnce((method) => method === 'burnPixelation');
    expect(await store.burnIn(await store.clearOriginals())).toEqual({ burned: 1, failed: 1 });
    expect((await store.clearOriginals()).count).toBe(1);
  });

  it('moves every Originals folder to a new name, a Screenshot sequence\'s Frames whole', async () => {
    const { store, storage, settings } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(highlight())]);
    storage.put('notes/b.png', fakeImage('b'));
    await saveStates(store, 'notes/b.png', [marked(highlight())]);
    await sequence(store, storage);
    expect((await store.originalsFolders('_originals')).sort()).toEqual(['_originals', 'notes/_originals']);

    settings.originalsFolder = '_marks';
    expect(await store.moveOriginalsFolders('_originals', '_marks')).toEqual({ moved: 4, conflicts: 0, failed: 0 });

    expect(await store.originalsFolders('_originals')).toEqual([]);
    expect((await store.originalsFolders('_marks')).sort()).toEqual(['_marks', 'notes/_marks']);
    expect((await store.load('notes/b.png')).frames.map(tagOf)).toEqual(['b']);
    expect((await store.load('shot.webp')).frames.map(tagOf)).toEqual(['one', 'two']);
  });

  it('leaves an Original where it is when the new folder already has one of that name', async () => {
    const { store, storage, settings } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(highlight())]);
    storage.put('_marks/a.png', fakeImage('someone else\'s'));

    settings.originalsFolder = '_marks';
    expect(await store.moveOriginalsFolders('_originals', '_marks')).toEqual({ moved: 0, conflicts: 1, failed: 0 });

    // Its marks stay with it, rather than describing the other image.
    expect(readFake(storage.bytes('_originals/a.png')).tag).toBe('a');
    expect(await storage.exists('_originals/a.json')).toBe(true);
    expect(await storage.exists('_marks/a.json')).toBe(false);
    expect(readFake(storage.bytes('_marks/a.png')).tag).toBe('someone else\'s');
  });

  it('still pairs a Screenshot copy by Fingerprint after the Originals moved', async () => {
    const { store, storage, settings } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(highlight())]);
    storage.put('b.png', storage.bytes('a.png'));
    // Builds the index of Fingerprints while the Originals are still in the old folder.
    storage.put('unrelated.png', fakeImage('unrelated'));
    await store.open('unrelated.png');

    settings.originalsFolder = '_marks';
    await store.moveOriginalsFolders('_originals', '_marks');

    expect(await store.open('b.png')).toEqual({ kind: 'ready' });
    expect(readFake(storage.bytes('_marks/b.png')).tag).toBe('a');
  });

  it('counts any PNG, JPEG or WebP image as a Screenshot, except an Original or a Frame', () => {
    const { store, settings } = setup();
    expect(store.isScreenshot('notes/shot.PNG')).toBe(true);
    expect(store.isScreenshot('notes/shot.jpeg')).toBe(true);
    expect(store.isScreenshot('notes/shot.gif')).toBe(false);
    expect(store.isScreenshot('notes/_originals/shot.png')).toBe(false);
    expect(store.isScreenshot('notes/_originals/shot.frames/k3f9.png')).toBe(false);

    settings.originalsFolder = '_marks';
    expect(store.isScreenshot('notes/_originals/shot.png')).toBe(true);
    expect(store.isScreenshot('notes/_marks/shot.png')).toBe(false);
  });
});
