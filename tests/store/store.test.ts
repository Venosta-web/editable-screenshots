import { describe, expect, it, vi } from 'vitest';
import { fingerprintOf } from '../../src/fingerprint';
import { defaultLineStyle } from '../../src/lineStyle';
import { emptyAnnotations, serializeAnnotations, type Annotations, type Mark } from '../../src/marks';
import { readSequence } from '../../src/sequence';
import { defaultStepStyle } from '../../src/stepStyle';
import type { StoreSettings } from '../../src/store/ports';
import { deferScreenshots, deferPreviousFolders, ScreenshotStore, type Shot } from '../../src/store/store';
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

  it('previews the exact names and original frame positions and burns only the displayed targets', async () => {
    const { store, storage } = setup();
    storage.put('Notes/Setup.v2.WEBP', fakeImage('shown'));
    const prefix = 'Notes/_originals/Setup.v2.frames/';
    const frames = ['zz', 'q', 'aa', 'r'].map((id, i) => ({
      id, original: id + '.png', marks: i === 1 ? [highlight()] : [pixelate()], burned: i === 3,
    }));
    for (const { id, original } of frames) storage.put(prefix + original, fakeImage(id));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames, interval: 1200 }));
    for (const folder of ['Notes/_originals', 'Archive/_earlier']) {
      storage.put(folder + '/Server.v2.PNG', fakeImage('still'));
      storage.put(folder + '/Server.v2.json', serializeAnnotations(marked(pixelate(), pixelate(8))));
    }
    storage.put('Notes/_originals/unknown.json', '{"version":99,"marks":[]}');
    storage.put('Notes/_originals/unknown.png', fakeImage('unknown'));
    storage.put('Archive/_earlier/broken.frames/sequence.json', '{"frames":[]}');
    const clear = await store.clearOriginals(['Archive/_earlier', 'Notes/_originals']);
    const review = await store.reviewBurnIn(clear);
    expect(review.count).toBe(4);
    expect(review.unchecked).toEqual(['Archive/_earlier/broken.frames/sequence.json', 'Notes/_originals/unknown.json']);
    const still = { name: 'Server.v2.PNG', frames: [], totalFrames: 0 };
    expect(review.folders).toEqual([
      { folder: 'Notes/_originals', previous: false, count: 3, screenshots: [
        still,
        { name: 'Setup.v2.WEBP', totalFrames: 4, frames: [
          { number: 1, file: 'Setup.v2.frames/zz.png' }, { number: 3, file: 'Setup.v2.frames/aa.png' },
        ] },
      ] },
      { folder: 'Archive/_earlier', previous: true, count: 1, screenshots: [still] },
    ]);
    storage.put('Notes/_originals/late.png', fakeImage('late'));
    storage.put('Notes/_originals/late.json', serializeAnnotations(marked(pixelate())));
    const before = storage.snapshot();
    expect(await store.burnIn(review)).toMatchObject({ burned: 4, failed: 0, skipped: 2 });
    const after = storage.snapshot();
    expect(Object.keys(after).filter((file) => after[file] !== before[file])).toEqual([
      'Archive/_earlier/Server.v2.PNG', 'Archive/_earlier/Server.v2.json',
      'Notes/_originals/Server.v2.PNG', 'Notes/_originals/Server.v2.json',
      prefix + 'aa.png', prefix + 'sequence.json', prefix + 'zz.png',
    ]);
  });

  it('defers exact previous folders, keeping shared records and their frames out of the write set', async () => {
    const { store, storage } = setup();
    const previous = ['A/_old', 'B/_old'];
    for (const folder of ['A/_originals', ...previous]) {
      storage.put(folder + '/Same.png', fakeImage(folder));
      storage.put(folder + '/Same.json', serializeAnnotations(marked(pixelate())));
    }
    const prefix = 'A/_old/Clip.frames/';
    const frames = ['z', 'a'].map((id) => ({ id, original: id + '.png', marks: [pixelate()] }));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames }));
    for (const frame of frames) storage.put(prefix + frame.original, fakeImage(frame.id));
    const full = await store.reviewBurnIn(await store.clearOriginals(previous));
    const review = deferPreviousFolders(full, new Set(['A/_old', 'A/_originals', 'unrelated']));
    expect(review.count).toBe(2);
    expect(review.folders.map((f) => f.folder)).toEqual(['A/_originals', 'B/_old']);
    expect(review.deferred).toEqual([prefix + 'z.png', prefix + 'a.png', 'A/_old/Same.png']);
    expect(deferPreviousFolders(full, new Set(previous)).count).toBe(1);
    expect(deferPreviousFolders(full, new Set())).toBe(full);
    expect(full.count).toBe(5);
    const before = storage.snapshot();
    const progress: number[][] = [];
    const result = await store.burnIn(review, (...step) => progress.push(step));
    expect(progress).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect(result).toMatchObject({ confirmed: 2, burned: 2, skipped: 0, failed: 0, deferred: review.deferred });
    const after = storage.snapshot();
    expect(Object.keys(after).filter((file) => after[file] !== before[file])).toEqual([
      'A/_originals/Same.json', 'A/_originals/Same.png', 'B/_old/Same.json', 'B/_old/Same.png',
    ]);
    const next = await store.reviewBurnIn(await store.clearOriginals(previous));
    expect(next.count).toBe(3);
    expect(deferPreviousFolders(next, new Set(previous)).count).toBe(0);
    expect((await store.burnIn(next)).burned).toBe(3);
  });

  it('keeps the original checks when narrowing a batch after a file changes', async () => {
    const { store, storage } = setup();
    for (const folder of ['_originals', '_old']) {
      storage.put(folder + '/A.png', fakeImage(folder));
      storage.put(folder + '/A.json', serializeAnnotations(marked(pixelate())));
    }
    const full = await store.reviewBurnIn(await store.clearOriginals(['_old']));
    storage.put('_originals/A.png', fakeImage('replacement'));
    const before = storage.snapshot();
    const result = await store.burnIn(deferPreviousFolders(full, new Set(['_old'])));
    expect(result).toMatchObject({ confirmed: 1, burned: 0, failed: 1, deferred: ['_old/A.png'] });
    expect(storage.snapshot()).toEqual(before);
  });

  it('opens the exact pending still or frame read-only and refuses stale, unrelated and previous files', async () => {
    const { store, storage } = setup();
    const folder = 'A/_originals/';
    const prefix = folder + 'Clip.frames/';
    const frames = ['z', 'a', 'c'].map((id) => ({ id, original: id + '.png', marks: id === 'c' ? [highlight()] : [pixelate()] }));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames }));
    for (const frame of frames) storage.put(prefix + frame.original, fakeImage(frame.id));
    for (const path of [folder, 'B/_old/']) {
      storage.put(path + 'Still.png', fakeImage(path));
      storage.put(path + 'Still.json', serializeAnnotations(marked(pixelate())));
    }
    const clear = await store.clearOriginals(['B/_old']);
    const before = storage.snapshot();
    for (const [file, tag] of [[prefix + 'a.png', 'a'], [folder + 'Still.png', folder]] as const) {
      const { image, state } = await store.loadPixelationPreview(clear, file);
      expect((image as FakeBitmap).tag).toBe(tag);
      expect(state.marks).toMatchObject([{ type: 'pixelate' }]);
      image.close();
    }
    for (const path of ['B/_old/Still.png', prefix + 'c.png', 'A/Still.png']) {
      await expect(store.loadPixelationPreview(clear, path)).rejects.toThrow('changed');
    }
    expect(storage.snapshot()).toEqual(before);
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames: frames.reverse() }));
    await expect(store.loadPixelationPreview(clear, prefix + 'a.png')).rejects.toThrow('changed');
    await storage.remove(folder + 'Still.png');
    await expect(store.loadPixelationPreview(clear, folder + 'Still.png')).rejects.toThrow('missingImage');
  });

  it('protects images replaced during review, including a frame with unchanged metadata', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    storage.put('_originals/flow.frames/a.png', fakeImage('frame'));
    storage.put('_originals/flow.frames/sequence.json', JSON.stringify({
      frames: [{ id: 'a', original: 'a.png', marks: [pixelate()] }],
    }));
    const review = await store.reviewBurnIn(await store.clearOriginals());
    storage.put('_originals/a.png', fakeImage('replacement'));
    storage.put('_originals/flow.frames/a.png', fakeImage('replacement frame'));
    const before = storage.snapshot();
    expect(await store.burnIn(review)).toMatchObject({ burned: 0, failed: 2 });
    expect(storage.snapshot()).toEqual(before);
  });

  it('keeps the first preview read-only and refuses previous-folder marks even while included', async () => {
    const { store, storage } = setup();
    for (const folder of ['_old', '_originals']) {
      storage.put(folder + '/Still.png', fakeImage(folder));
      storage.put(folder + '/Still.json', serializeAnnotations(marked(pixelate())));
    }
    const before = storage.snapshot();
    const review = await store.reviewBurnIn(await store.clearOriginals(['_old']));
    expect(review.count).toBe(2);
    await expect(store.loadPixelationPreview(review, '_old/Still.png')).rejects.toThrow('changed');
    const preview = await store.loadPixelationPreview(review, '_originals/Still.png');
    expect(preview.state.marks).toMatchObject([{ type: 'pixelate' }]);
    preview.image.close();
    expect(storage.snapshot()).toEqual(before);
  });

  it('previews from the narrowed confirmation without adding back an excluded folder or a skipped frame', async () => {
    const { store, storage } = setup();
    const folder = '_originals/Clip.frames/';
    const frames = ['b', 'a', 'c'].map((id) => ({ id, original: id + '.png', marks: id === 'c' ? [highlight()] : [pixelate()] }));
    storage.put(folder + 'sequence.json', JSON.stringify({ frames }));
    for (const frame of frames) storage.put(folder + frame.original, fakeImage(frame.id));
    for (const root of ['_old', '_originals']) {
      storage.put(root + '/Still.png', fakeImage(root));
      storage.put(root + '/Still.json', serializeAnnotations(marked(pixelate())));
    }
    const review = deferPreviousFolders(await store.reviewBurnIn(await store.clearOriginals(['_old'])), new Set(['_old']));
    const before = storage.snapshot();
    for (const [file, tag] of [[folder + 'a.png', 'a'], ['_originals/Still.png', '_originals']] as const) {
      const { image } = await store.loadPixelationPreview(review, file);
      expect((image as FakeBitmap).tag).toBe(tag);
      image.close();
    }
    for (const path of ['_old/Still.png', folder + 'c.png', '_originals/Other.png']) {
      await expect(store.loadPixelationPreview(review, path)).rejects.toThrow('changed');
    }
    expect(storage.snapshot()).toEqual(before);
    expect(await store.burnIn(review)).toMatchObject({ confirmed: 3, burned: 3, deferred: ['_old/Still.png'] });
    expect((await store.clearOriginals(['_old'])).pendingPaths).toEqual(['_old/Still.png']);
  });

  it('defers a previewed sequence and still without touching matching names or previous selections', async () => {
    const { store, storage } = setup();
    const prefix = 'A/_originals/Clip.frames/';
    const frames = ['z', 'a', 'c'].map((id) => ({ id, original: id + '.png', marks: id === 'c' ? [highlight()] : [pixelate()] }));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames }));
    for (const frame of frames) storage.put(prefix + frame.original, fakeImage(frame.id));
    for (const root of ['A/_old', 'A/_originals', 'B/_originals']) {
      storage.put(root + '/Still.png', fakeImage(root));
      storage.put(root + '/Still.json', serializeAnnotations(marked(pixelate())));
    }
    const all = await store.reviewBurnIn(await store.clearOriginals(['A/_old']));
    expect(deferScreenshots(all, new Set(['A/_old/Still.png', prefix + 'c.png', 'Still.png']))).toBe(all);
    const full = deferPreviousFolders(all, new Set(['A/_old']));
    for (const path of [prefix + 'a.png', 'A/_originals/Still.png']) {
      const { image } = await store.loadPixelationPreview(full, path);
      image.close();
    }
    const deferred = new Set([prefix + 'a.png']);
    const narrowed = deferScreenshots(full, deferred);
    expect(narrowed.folders.map((folder) => folder.count)).toEqual([1, 1]);
    expect(narrowed.folders[0]?.screenshots.map((shot) => shot.name)).toEqual(['Still.png']);
    await expect(store.loadPixelationPreview(narrowed, prefix + 'z.png')).rejects.toThrow('changed');
    expect(deferScreenshots(full, new Set())).toBe(full);
    deferred.add('A/_originals/Still.png');
    const review = deferScreenshots(full, deferred);
    expect(review.count).toBe(1);
    expect(review.folders.map((folder) => folder.folder)).toEqual(['B/_originals']);
    expect(deferScreenshots(review, new Set(['B/_originals/Still.png'])).count).toBe(0);
    const before = storage.snapshot();
    const result = await store.burnIn(review);
    expect(result).toMatchObject({ confirmed: 1, burned: 1, failed: 0 });
    expect(new Set(result.deferred)).toEqual(new Set(['A/_old/Still.png', 'A/_originals/Still.png', prefix + 'z.png', prefix + 'a.png']));
    const after = storage.snapshot();
    expect(Object.keys(after).filter((file) => after[file] !== before[file])).toEqual(['B/_originals/Still.json', 'B/_originals/Still.png']);
    expect(all.count).toBe(5);
  });

  it('refuses replaced frame bytes or a changed record while previewing and rechecks before writing', async () => {
    const { store, storage } = setup();
    const folder = '_originals/Clip.frames/';
    const frames = [{ id: 'a', original: 'a.png', marks: [pixelate()] }];
    const path = folder + 'a.png';
    const record = JSON.stringify({ frames });
    storage.put(folder + 'sequence.json', record);
    storage.put(path, fakeImage('before'));
    const review = await store.reviewBurnIn(await store.clearOriginals());
    storage.put(folder + 'sequence.json', record + ' ');
    await expect(store.loadPixelationPreview(review, path)).rejects.toMatchObject({ issue: { reason: 'changed', file: folder + 'sequence.json' } });
    storage.put(folder + 'sequence.json', record);
    (await store.loadPixelationPreview(review, path)).image.close();
    storage.put(path, fakeImage('after'));
    const before = storage.snapshot();
    await expect(store.loadPixelationPreview(review, path)).rejects.toMatchObject({ issue: { reason: 'changed', file: path } });
    expect(await store.burnIn(review)).toMatchObject({ burned: 0, failed: 1 });
    expect(storage.snapshot()).toEqual(before);
  });

  it('excludes a missing Original from the confirmation without hiding the other files', async () => {
    const { store, storage } = setup();
    for (const name of ['a.png', 'b.png']) {
      storage.put(name, fakeImage(name));
      await saveStates(store, name, [marked(pixelate())]);
    }
    const clear = await store.clearOriginals();
    await storage.remove('_originals/a.png');
    const review = await store.reviewBurnIn(clear);
    expect(review.count).toBe(1);
    expect(review.unchecked).toEqual(['_originals/a.json']);
    expect(review.issues.get('_originals/a.json')).toMatchObject({ reason: 'missingImage', file: '_originals/a.png' });
    expect(review.folders[0]?.screenshots.map((shot) => shot.name)).toEqual(['b.png']);
    expect(await store.burnIn(review)).toMatchObject({ burned: 1, failed: 0, skipped: 1 });
  });

  it('offers no changes if the only record was replaced before confirmation', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    const clear = await store.clearOriginals();
    storage.put('_originals/a.json', serializeAnnotations(marked(pixelate(10))));
    const before = storage.snapshot();
    const review = await store.reviewBurnIn(clear);
    expect(review).toMatchObject({ count: 0, folders: [], unchecked: ['_originals/a.json'] });
    expect(review.issues.get('_originals/a.json')?.reason).toBe('changed');
    expect(await store.burnIn(review)).toMatchObject({ burned: 0, failed: 0, skipped: 1 });
    expect(storage.snapshot()).toEqual(before);
  });

  it('names an unreadable record without losing other paths or offering it for burn-in', async () => {
    const { store, storage } = setup();
    storage.put('_originals/flow.frames/a.png', fakeImage('frame'));
    storage.put('_originals/flow.frames/sequence.json', JSON.stringify({
      frames: [{ id: 'a', original: 'a.png', marks: [pixelate()] }],
    }));
    storage.put('_originals/shot.png', fakeImage('still'));
    storage.put('_originals/shot.json', serializeAnnotations(marked(pixelate())));
    for (const record of ['_originals/flow.frames/sequence.json', '_originals/shot.json']) {
      storage.failOnce((op, path) => op === 'read' && path === record);
      const clear = await store.clearOriginals();
      expect(clear).toMatchObject({ count: 1, skipped: 1, unverifiedPaths: [record] });
      expect(clear.issues.get(record)?.reason).toBe('access');
      expect(await store.reviewBurnIn(clear)).toMatchObject({ count: 1, unchecked: [record] });
    }
    expect(await store.clearOriginals()).toMatchObject({ count: 2, skipped: 0 });
  });

  it('keeps actionable, conservative reasons for each skipped file through review, burn-in and rescan', async () => {
    const { store, storage } = setup();
    const folder = 'Archive/_earlier/';
    const frames = [{ id: 'a', original: 'a.png', marks: [pixelate()] }, { id: 'b', original: 'b.png', marks: [] }];
    const put = (file: string, value: string) => storage.put(folder + file, value);
    for (const name of ['New', 'Unknown mark', 'Broken', 'Ambiguous']) storage.put(folder + name + '.png', fakeImage(name));
    storage.put(folder + 'Ambiguous.jpg', fakeImage('other'));
    put('Ambiguous.json', serializeAnnotations(marked(pixelate())));
    put('New.json', '{"version":999,"marks":[]}');
    put('Unknown mark.json', '{"marks":[{"type":"future"}]}');
    put('Broken.json', '{');
    put('Missing.json', serializeAnnotations(marked(pixelate())));
    put('Other.json', '{"project":"unrelated"}');
    put('Future.frames/sequence.json', JSON.stringify({ frames: [{ ...frames[0], version: 999 }] }));
    put('Incomplete.frames/sequence.json', JSON.stringify({ frames }));
    storage.put(folder + 'Incomplete.frames/a.png', fakeImage('a'));
    storage.put(folder + 'Orphan.frames/a.png', fakeImage('a'));
    const before = storage.snapshot();
    const scan = () => store.clearOriginals(['Archive/_earlier']);
    const clear = await scan();
    const review = await store.reviewBurnIn(clear);
    const result = await store.burnIn(review);
    expect(result).toMatchObject({ skipped: 9, burned: 0, failed: 0 });
    for (const step of [clear, review, result, await scan()]) {
      const reason = (file: string) => step.issues.get(folder + file)?.reason;
      expect(reason('New.json')).toBe('newer');
      expect(reason('Future.frames/sequence.json')).toBe('newer');
      expect(reason('Unknown mark.json')).toBe('unsupported');
      expect(reason('Broken.json')).toBe('invalid');
      expect(reason('Missing.json')).toBe('missingImage');
      expect(reason('Ambiguous.json')).toBe('ambiguous');
      expect(reason('Other.json')).toBe('invalid');
      expect(reason('Orphan.frames')).toBe('missingRecord');
      expect(step.issues.get(folder + 'Incomplete.frames/sequence.json')).toMatchObject({
        reason: 'missingFrames', missing: [{ number: 2, file: folder + 'Incomplete.frames/b.png' }],
      });
    }
    expect(storage.snapshot()).toEqual(before);
  });

  it('preserves sequence order, screenshot case and original positions even on failed writes and retry', async () => {
    const { store, storage } = setup();
    const prefix = 'Notes/_originals/Setup.v2.frames/';
    const frames = ['z', 'x', 'a', 'b'].map((id, i) => ({
      id, original: id + '.png', marks: i === 1 ? [] : [pixelate()], burned: i === 3,
    }));
    storage.put('Notes/Setup.v2.WEBP', fakeImage('visible'));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames }));
    for (const { id, original } of frames) storage.put(prefix + original, fakeImage(id));
    const clear = await store.clearOriginals();
    const review = await store.reviewBurnIn(clear);
    storage.failOnce((op, path) => op === 'writeBinary' && path === prefix + 'a.png');
    const result = await store.burnIn(review);
    const after = await store.clearOriginals();
    const retry = await store.reviewBurnIn(after);
    expect(clear.pendingPaths).toEqual([prefix + 'z.png', prefix + 'a.png']);
    expect(result.paths.failed).toEqual([prefix + 'a.png']);
    expect(result.issues.get(prefix + 'a.png')?.reason).toBe('write');
    expect(result.frames.get(prefix + 'z.png')).toEqual({ name: 'Setup.v2.WEBP', number: 1, total: 4 });
    expect(retry.folders[0]?.screenshots[0]?.frames).toEqual([{ number: 3, file: 'Setup.v2.frames/a.png' }]);
    for (const step of [clear, review, result, after, retry, await store.burnIn(retry)]) {
      expect(step.frames.get(prefix + 'a.png')).toEqual({ name: 'Setup.v2.WEBP', number: 3, total: 4 });
    }
  });

  it('keeps exact per-file results for a partial sequence, a failed still and an unverified edit', async () => {
    const { store, storage, renderer, settings } = setup();
    const prefix = 'Guides/_originals/Setup.frames/';
    const frames = ['first', 'second', 'last'].map((id) => ({ id, original: id + '.png', marks: [pixelate()] }));
    for (const { id, original } of frames) storage.put(prefix + original, fakeImage(id));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames }));
    storage.put('Guides/_originals/Newer.json', '{"version":99,"marks":[]}');
    storage.put('Guides/_originals/Newer.png', fakeImage('newer'));
    for (const folder of ['Archive/_old', 'Guides/_originals']) {
      storage.put(folder + '/Sign in.png', fakeImage(folder));
      storage.put(folder + '/Sign in.json', serializeAnnotations(marked(pixelate())));
    }
    const previous = ['Archive/_old'];
    const checked: number[][] = [];
    const processed: [number, number][] = [];
    const review = await store.reviewBurnIn(await store.clearOriginals(previous), (...step) => checked.push(step));
    storage.put('Archive/_old/Sign in.png', fakeImage('replacement'));
    storage.failOnce((op, path) => op === 'writeBinary' && path === prefix + 'second.png');
    const result = await store.burnIn(review, (...step) => processed.push(step));
    expect(checked).toEqual([[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
    expect(processed).toEqual(checked);
    expect(result).toMatchObject({ confirmed: 5, burned: 3, failed: 2, skipped: 1 });
    expect(result.changedEdits.size).toBe(0);
    expect(result.paths.failed).toEqual(['Archive/_old/Sign in.png', prefix + 'second.png']);
    expect(result.paths.burned).toEqual([prefix + 'first.png', prefix + 'last.png', 'Guides/_originals/Sign in.png']);
    expect(result.paths.skipped).toEqual(['Guides/_originals/Newer.json']);
    const restart = new ScreenshotStore(storage, renderer, () => settings);
    const check = await restart.clearOriginals(previous);
    expect(check.pendingPaths).toEqual(result.paths.failed);
    expect(check.unverifiedPaths).toEqual(result.paths.skipped);
    processed.length = 0;
    const retry = await restart.burnIn(await restart.reviewBurnIn(check), (...step) => processed.push(step));
    expect(processed).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect(retry).toMatchObject({ confirmed: 2, burned: 2, skipped: 1 });
    expect(retry.paths.burned).toEqual(result.paths.failed);
    const onlySkipped = await restart.clearOriginals(previous);
    expect(onlySkipped).toMatchObject({ count: 0, pendingPaths: [], unverifiedPaths: ['Guides/_originals/Newer.json'] });
    storage.put('Guides/_originals/Newer.json', serializeAnnotations(marked(highlight())));
    expect(await restart.clearOriginals(previous)).toMatchObject({ count: 0, skipped: 0, unverifiedPaths: [] });
  });

  it('counts only the confirmed Originals when a skipped edit and a changed sequence coexist', async () => {
    const { store, storage } = setup();
    const prefix = 'Notes/_originals/Setup.frames/';
    const frames = ['z', 'other', 'a'].map((id, i) => ({
      id, original: id + '.png', marks: i === 1 ? [] : [pixelate()],
    }));
    for (const { id, original } of frames) storage.put(prefix + original, fakeImage(id));
    storage.put(prefix + 'sequence.json', JSON.stringify({ frames }));
    storage.put('Notes/_originals/Skipped.json', '{"version":99,"marks":[]}');
    storage.put('Notes/_originals/Other.png', fakeImage('still'));
    storage.put('Notes/_originals/Other.json', serializeAnnotations(marked(pixelate())));
    const review = await store.reviewBurnIn(await store.clearOriginals());
    expect(review.count).toBe(3);
    storage.put(prefix + 'sequence.json', JSON.stringify({ version: 99, frames }));
    const before = storage.snapshot();
    const processed: [number, number][] = [];
    const result = await store.burnIn(review, (...step) => processed.push(step));
    expect(processed.at(-1)).toEqual([3, 3]);
    expect(processed.every(([done, total]) => total === 3 && done <= total)).toBe(true);
    expect(result).toMatchObject({ confirmed: 3, burned: 1, failed: 0, skipped: 2 });
    expect(result.changedEdits.get(prefix + 'sequence.json')).toEqual([prefix + 'z.png', prefix + 'a.png']);
    expect(result.changedEdits.has('Notes/_originals/Skipped.json')).toBe(false);
    expect(result.paths.burned).toEqual(['Notes/_originals/Other.png']);
    const after = storage.snapshot();
    expect(Object.keys(after).filter((file) => after[file] !== before[file])).toEqual([
      'Notes/_originals/Other.json', 'Notes/_originals/Other.png',
    ]);
  });

  it('keeps the path when an unsupported edit arrives after the batch opens', async () => {
    const { store, storage } = setup();
    storage.put('test.png', fakeImage('test'));
    await saveStates(store, 'test.png', [marked(pixelate())]);
    const review = await store.reviewBurnIn(await store.clearOriginals());
    storage.put('_originals/test.json', '{"version":999,"marks":[]}');
    const result = await store.burnIn(review);
    expect(result.paths).toEqual({ burned: [], failed: [], skipped: ['_originals/test.json'] });
    expect(result.issues.get('_originals/test.json')).toEqual({ reason: 'newer' });
    expect((await store.clearOriginals()).unverifiedPaths).toEqual(result.paths.skipped);
  });

  it('keeps a still pending when sync replaces the written image before its record is saved', async () => {
    const { store, storage } = setup();
    const original = '_originals/test.png';
    storage.put('test.png', fakeImage('test'));
    await saveStates(store, 'test.png', [marked(pixelate())]);
    const review = await store.reviewBurnIn(await store.clearOriginals());
    const record = storage.text('_originals/test.json');
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, 'writeBinary').mockImplementation(async (path, bytes) => {
      await write(path, bytes);
      storage.put(original, fakeImage('sync'));
    });
    const result = await store.burnIn(review);
    expect(result.paths.failed).toEqual([original]);
    expect(result.issues.get(original)).toEqual({ reason: 'changed', file: original });
    expect(storage.text('_originals/test.json')).toBe(record);
    expect(readFake(storage.bytes(original)).tag).toBe('sync');
    expect((await store.clearOriginals()).pendingPaths).toEqual([original]);
  });

  it('only certifies verified Frames if sync restores a clear Frame during a later write', async () => {
    const { store, storage } = setup();
    const frames = ['a', 'b'].map(id => ({ id, original: id + '.png', marks: [pixelate()] }));
    for (const { id, original } of frames) storage.put(framesFolder + '/' + original, fakeImage(id));
    storage.put(framesFolder + '/sequence.json', JSON.stringify({ frames }));
    const review = await store.reviewBurnIn(await store.clearOriginals());
    const first = framesFolder + '/a.png', second = framesFolder + '/b.png';
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, 'writeBinary').mockImplementation(async (path, bytes) => {
      if (path === second) storage.put(first, fakeImage('a'));
      await write(path, bytes);
    });
    const result = await store.burnIn(review);
    expect(readFake(storage.bytes(first)).tag).toBe('a');
    expect(readFake(storage.bytes(second)).tag).toBe('burned(b)');
    expect(result.paths).toEqual({ burned: [second], failed: [first], skipped: [] });
    expect(result.issues.get(first)).toEqual({ reason: 'changed', file: first });
    expect((await store.clearOriginals()).pendingPaths).toEqual([first]);
  });

  it('does not claim a successful burn-in when the editing record fails to save', async () => {
    const { store, storage } = setup();
    storage.put('test.png', fakeImage('test'));
    await saveStates(store, 'test.png', [marked(pixelate())]);
    const review = await store.reviewBurnIn(await store.clearOriginals());
    storage.failOnce((op, path) => op === 'write' && path === '_originals/test.json');
    const processed: number[][] = [];
    const result = await store.burnIn(review, (...step) => processed.push(step));
    expect(processed).toEqual([[0, 1], [1, 1]]);
    expect(result.paths).toEqual({ burned: [], failed: ['_originals/test.png'], skipped: [] });
    expect(result.issues.get('_originals/test.png')).toEqual({ reason: 'unconfirmed', file: '_originals/test.json' });
    expect((await store.clearOriginals()).pendingPaths).toEqual(result.paths.failed);
  });

  it('switches from the scan total to the approved count when a whole sequence drops out during review', async () => {
    const { store, storage } = setup();
    const frames = ['first', 'second', 'last'].map((id) => ({ id, original: id + '.png', marks: [pixelate()] }));
    for (const { id, original } of frames) storage.put(framesFolder + '/' + original, fakeImage(id));
    storage.put(framesFolder + '/sequence.json', JSON.stringify({ frames }));
    storage.put('_originals/Still.png', fakeImage('still'));
    storage.put('_originals/Still.json', serializeAnnotations(marked(pixelate())));
    const clear = await store.clearOriginals();
    storage.failOnce((op, path) => op === 'readBinary' && path === framesFolder + '/second.png');
    const checks: number[][] = [];
    const writes: number[][] = [];
    const review = await store.reviewBurnIn(clear, (...step) => checks.push(step));
    expect(checks.at(-1)).toEqual([4, 4]);
    expect(review.count).toBe(1);
    const result = await store.burnIn(review, (...step) => writes.push(step));
    expect(writes).toEqual([[0, 1], [1, 1]]);
    expect(result.paths.burned).toEqual(['_originals/Still.png']);
    expect(result.paths.skipped).toEqual([framesFolder + '/sequence.json']);
  });

  it('distinguishes an inaccessible image from one removed between scan and review', async () => {
    const { store, storage } = setup();
    storage.put('test.png', fakeImage('test'));
    await saveStates(store, 'test.png', [marked(pixelate())]);
    const scan = await store.clearOriginals();
    const before = storage.snapshot();
    storage.failOnce((op, path) => op === 'readBinary' && path === '_originals/test.png');
    const unavailable = await store.reviewBurnIn(scan);
    expect(unavailable.count).toBe(0);
    expect(unavailable.issues.get('_originals/test.json')).toEqual({ reason: 'access', file: '_originals/test.png' });
    expect((await store.reviewBurnIn(scan)).count).toBe(1);
    expect(storage.snapshot()).toEqual(before);
  });

  it('burns pixelation into clear Originals without making their Screenshots look changed outside', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    storage.put('shot.webp', fakeImage('one'));
    const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');
    await saveStates(store, 'shot.webp', [marked(pixelate()), emptyAnnotations()], [two]);
    const sequenceBefore = readSequence(storage.text(`${framesFolder}/sequence.json`));

    expect(await store.burnIn(await store.reviewBurnIn(await store.clearOriginals()))).toMatchObject({ burned: 2, failed: 0 });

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
    expect(await store.burnIn(await store.reviewBurnIn(await store.clearOriginals()))).toMatchObject({ burned: 1, failed: 1 });
    expect((await store.clearOriginals()).count).toBe(1);
  });

  it('rejects a name already used elsewhere in the vault, including case variants, files and reserved folders', async () => {
    const { store, storage } = setup();
    storage.put('Archive/Screenshots/ordinary.png', fakeImage('other'));
    storage.put('Archive/Screenshots/inventory.md', 'other');
    storage.put('Guides/Reserved', 'text');
    const before = storage.snapshot();
    expect(await store.originalsFolderConflict('Screenshots')).toBe('Archive/Screenshots');
    expect(await store.originalsFolderConflict('screenshots')).toBe('Archive/Screenshots');
    expect(await store.originalsFolderConflict('Reserved')).toBe('Guides/Reserved');
    expect(await store.originalsFolderConflict('.obsidian')).toBe('.obsidian');
    expect(await store.originalsFolderConflict('_new')).toBeNull();
    expect(store.isScreenshot('Archive/Screenshots/ordinary.png')).toBe(true);
    expect(storage.snapshot()).toEqual(before);
  });

  it('only moves verified pairs and the listed frames, even from a legacy mixed folder', async () => {
    const { store, storage, settings } = setup();
    await sequence(store, storage);
    storage.put('b.png', fakeImage('b'));
    await saveStates(store, 'b.png', [marked(pixelate())]);
    const unrelated = {
      '_originals/ordinary.png': fakeImage('untouched'), '_originals/inventory.md': 'stock',
      '_originals/photo.png': fakeImage('unrelated'), '_originals/photo.json': '{}',
      '_originals/shot.frames/extra.jpg': fakeImage('extra'), '_originals/shot.frames/notes.md': 'keep',
      '_originals/data.frames/sequence.json': '{"frames":[]}', '_originals/data.frames/invoice.png': fakeImage('invoice'),
    };
    for (const [path, data] of Object.entries(unrelated)) storage.put(path, data);
    settings.originalsFolder = '_new';
    expect(await store.moveOriginalsFolders('_originals', '_new')).toMatchObject({ moved: 3, failed: 0 });
    for (const [path, data] of Object.entries(unrelated)) expect(storage.files.get(path)).toEqual(data);
    expect((await store.load('shot.webp')).frames.map(tagOf)).toEqual(['one', 'two']);
    expect((await store.load('b.png')).frames[0]!.state.marks).toHaveLength(1);
    expect(await store.originalsFolderConflict('_new')).toBeNull();
    expect(await store.originalsFolderConflict('_originals')).toBe('_originals');
    expect(store.isScreenshot('_originals/ordinary.png')).toBe(true);
  });

  it('leaves ambiguous images and unsupported edits in place and out of irreversible burn-in', async () => {
    const { store, storage } = setup();
    storage.put('_originals/a.png', fakeImage('a'));
    storage.put('_originals/a.jpg', fakeImage('other'));
    storage.put('_originals/a.json', serializeAnnotations(marked(pixelate())));
    storage.put('_originals/b.png', fakeImage('b'));
    storage.put('_originals/b.json', '{"version":999,"marks":[]}');
    const before = storage.snapshot();
    const clear = await store.clearOriginals();
    expect(clear).toMatchObject({ count: 0, skipped: 2 });
    await store.burnIn(await store.reviewBurnIn(clear));
    expect(await store.moveOriginalsFolders('_originals', '_new')).toMatchObject({ moved: 0 });
    expect(storage.snapshot()).toEqual(before);
  });

  it('rolls back a failed pair, reports the path, and still moves other Originals', async () => {
    const { store, storage } = setup();
    for (const name of ['a', 'b']) {
      storage.put(name + '.png', fakeImage(name));
      await saveStates(store, name + '.png', [marked(pixelate())]);
    }
    storage.failOnce((op, path) => op === 'rename' && path === '_originals/a.json');
    const result = await store.moveOriginalsFolders('_originals', '_new');
    expect(result).toMatchObject({ moved: 1, failed: 1, unresolved: ['_originals/a.json'] });
    expect(await storage.exists('_originals/a.png')).toBe(true);
    expect(await storage.exists('_originals/a.json')).toBe(true);
    expect(await storage.exists('_new/a.png')).toBe(false);
    expect(await storage.exists('_new/b.json')).toBe(true);
  });

  it('finds clear pixels in remembered locations and current frames once after restart, then clears only those', async () => {
    const { store, storage, settings, renderer } = setup();
    storage.put('Guides/a.png', fakeImage('a'));
    await saveStates(store, 'Guides/a.png', [marked(pixelate())]);
    settings.originalsFolder = '_new';
    storage.put('shot.webp', fakeImage('one'));
    const two = await store.frameFromBytes(fakeImage('two').buffer, 'image/png');
    await saveStates(store, 'shot.webp', [marked(pixelate()), emptyAnnotations()], [two]);
    storage.put('Other/_originals/a.png', fakeImage('untracked'));
    storage.put('Other/_originals/a.json', serializeAnnotations(marked(pixelate())));
    const restart = new ScreenshotStore(storage, renderer, () => settings);
    const previous = ['Guides/_originals', 'Guides/_originals', '_new'];
    const clear = await restart.clearOriginals(previous);
    expect(clear.count).toBe(2);
    expect(clear.locations).toEqual(expect.arrayContaining([
      { folder: 'Guides/_originals', count: 1, skipped: 0 }, { folder: '_new', count: 1, skipped: 0 },
    ]));
    expect(await restart.burnIn(await restart.reviewBurnIn(clear))).toMatchObject({ burned: 2, failed: 0 });
    expect((await restart.clearOriginals(previous)).count).toBe(0);
    expect(readFake(storage.bytes('Other/_originals/a.png')).tag).toBe('untracked');
  });

  it('does not burn in a different image or a replaced record after review', async () => {
    const { store, storage } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    const clear = await store.clearOriginals();
    const review = await store.reviewBurnIn(clear);
    storage.put('_originals/a.json', serializeAnnotations(marked(pixelate(10))));
    const before = storage.snapshot();
    expect(await store.burnIn(review)).toMatchObject({ burned: 0, failed: 1 });
    expect(storage.snapshot()).toEqual(before);
    expect((await store.clearOriginals()).count).toBe(1);
  });

  it('does not strand frames when the sequence record cannot move, and permits a retry', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    const before = storage.snapshot();
    storage.failOnce((op, path) => op === 'rename' && path.endsWith('sequence.json'));
    expect(await store.moveOriginalsFolders('_originals', '_new')).toMatchObject({
      moved: 0, failed: 1, unresolved: ['_originals/shot.frames/sequence.json'],
    });
    expect(storage.snapshot()).toEqual(before);
    expect(await store.originalsFolderConflict('_new')).toBeNull();
    expect(await store.moveOriginalsFolders('_originals', '_new')).toMatchObject({ moved: 2, failed: 0 });
  });

  it('retains the warning for a conflicted old edit after a partial move and a second folder change', async () => {
    const { store, storage, settings } = setup();
    storage.put('a.png', fakeImage('a'));
    await saveStates(store, 'a.png', [marked(pixelate())]);
    storage.put('Guides/b.png', fakeImage('b'));
    await saveStates(store, 'Guides/b.png', [marked(pixelate())]);
    const old = (await store.clearOriginals()).locations.map(({ folder }) => folder);
    storage.put('_new/a.jpg', fakeImage('other'));
    settings.originalsFolder = '_new';
    const result = await store.moveOriginalsFolders('_originals', '_new', old);
    expect(result).toMatchObject({ moved: 1, conflicts: 1, unresolved: ['_originals/a.json'] });
    const previous = [...old, ...await store.originalsFolders('_new')];
    settings.originalsFolder = '_third';
    expect((await store.clearOriginals(previous)).count).toBe(2);
    storage.failOnce((op, path) => op === 'writeBinary' && path === '_originals/a.png');
    expect(await store.burnIn(await store.reviewBurnIn(await store.clearOriginals(previous)))).toMatchObject({ burned: 1, failed: 1 });
    const remaining = await store.clearOriginals(previous);
    expect(remaining.locations.filter(({ count }) => count)).toEqual([{ folder: '_originals', count: 1, skipped: 0 }]);
    expect(readFake(storage.bytes('_new/a.jpg')).tag).toBe('other');
    expect(await store.burnIn(await store.reviewBurnIn(remaining))).toMatchObject({ burned: 1, failed: 0 });
  });

  it('keeps current Originals reviewable when a previous path is now a file or cannot be listed', async () => {
    const { store, storage } = setup();
    storage.put('Guides/a.png', fakeImage('a'));
    await saveStates(store, 'Guides/a.png', [marked(pixelate())]);
    storage.put('Notes/Legacy', 'Now an ordinary file');
    storage.put('Notes/Locked/a.png', fakeImage('private'));
    const list = storage.list.bind(storage);
    vi.spyOn(storage, 'list').mockImplementation(async path => {
      if (path === 'Notes/Locked') throw new Error('Access denied');
      return list(path);
    });
    const previous = ['Notes/Legacy', 'Notes/Locked'];
    const clear = await store.clearOriginals(previous);
    expect(clear.pendingPaths).toEqual(['Guides/_originals/a.png']);
    expect(clear.unverifiedPaths).toEqual(previous);
    for (const path of previous) expect(clear.issues.get(path)).toEqual({ reason: 'access', file: path });
    expect((await store.reviewBurnIn(clear)).count).toBe(1);
    expect(storage.text('Notes/Legacy')).toBe('Now an ordinary file');
  });

  it('never scans the config directory or unreviewed siblings through a saved path', async () => {
    const { store, storage } = setup();
    storage.put('.obsidian/settings/x.png', fakeImage('x'));
    storage.put('.obsidian/settings/x.json', serializeAnnotations(marked(pixelate())));
    storage.put('Archive/_other/x.png', fakeImage('x'));
    storage.put('Archive/_other/x.json', serializeAnnotations(marked(pixelate())));
    expect((await store.clearOriginals(['../Archive/_other', '/Archive/_other', '.obsidian/settings'])).count).toBe(0);
  });

  it('moves a PNG and a WebP sequence with the same stem without confusing their records', async () => {
    const { store, storage, settings } = setup();
    await sequence(store, storage);
    storage.put('shot.png', fakeImage('still'));
    await saveStates(store, 'shot.png', [marked(pixelate())]);
    settings.originalsFolder = '_new';
    expect(await store.moveOriginalsFolders('_originals', '_new')).toEqual({ moved: 3, conflicts: 0, failed: 0, unresolved: [] });
    expect((await store.load('shot.png')).frames.map(tagOf)).toEqual(['still']);
    expect((await store.load('shot.webp')).frames.map(tagOf)).toEqual(['one', 'two']);
    expect((await store.clearOriginals()).pendingPaths).toEqual(['_new/shot.png']);
  });

  it('still protects a same-name WebP still from a conflicting sequence across case variants', async () => {
    const { store, storage } = setup();
    await sequence(store, storage);
    storage.put('_new/SHOT.WEBP', fakeImage('still'));
    const before = storage.snapshot();
    expect(await store.moveOriginalsFolders('_originals', '_new')).toMatchObject({ moved: 0, conflicts: 1 });
    expect(storage.snapshot()).toEqual(before);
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
    expect(await store.moveOriginalsFolders('_originals', '_marks')).toEqual({ moved: 4, conflicts: 0, failed: 0, unresolved: [] });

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
    expect(await store.moveOriginalsFolders('_originals', '_marks')).toEqual({ moved: 0, conflicts: 1, failed: 0, unresolved: ['_originals/a.json'] });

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
