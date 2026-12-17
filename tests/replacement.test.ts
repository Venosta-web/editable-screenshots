import { describe, expect, it, vi } from 'vitest';
import { saveLocalEdit } from '../src/editScope';
import { EditSession } from '../src/editSession';
import { Embeds } from '../src/embeds';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations, type Rect } from '../src/marks';
import {
  clipboardImage, CurrentScreenshot, placementBounds, readReplacementFile, redactionOutsideCrop, suggestedPlacement, transferAnnotations,
  type ReplacementFile,
} from '../src/replacement';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore, type Shot } from '../src/store/store';
import { muxAnimated } from '../src/webp';
import { fakeImage, FakeRenderer, readFake } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const path = 'Pasted image 20261216110000.jpg';
const original = '_originals/' + path;
const marks = '_originals/Pasted image 20261216110000.json';
const note = 'Guide.md';
const first = '![Window|140](' + encodeURIComponent(path) + ')';
const second = '![[' + path + '|280]]';
const guide = first + ' and ' + second + '\nSee [[' + path + ']].';
const reference = '![[' + path + '|300]]';
const box = { x: 2, y: 3, w: 12, h: 8 };

function clipboard(...items: Blob[]) {
  return { read: async () => items.map((blob): ClipboardItem => ({
    types: [blob.type], presentationStyle: 'unspecified', getType: async () => blob,
  })) };
}

async function setup(kind: 'plain' | 'marked' | 'redacted' = 'marked') {
  const renderer = new FakeRenderer();
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const state = emptyAnnotations();
  if (kind === 'marked') {
    state.crop = { x: 1, y: 1, w: 35, h: 25 };
    state.marks.push({ type: 'highlight', ...box, ...defaultLineStyle },
      { type: 'arrow', x1: 2, y1: 3, x2: 12, y2: 14, ...defaultLineStyle });
    state.textAreas.push({ type: 'text', ...box });
  }
  if (kind === 'redacted') state.marks.push({ type: 'redact', ...box, fill: '#000000' });
  const shot = await store.frameFromBytes(fakeImage('previous').buffer, 'image/jpeg');
  await store.saveDraft(path, { frames: [{ shot, state }], interval: 1000 }, () => {});
  const notes = new MemoryNotes(storage.files).note(note, guide).note('Other.md', reference);
  const embeds = new Embeds(notes, (name) => store.isScreenshot(name));
  const { target } = embeds.atCursor(note, guide, { line: 0, ch: guide.indexOf(second) })!;
  const session = new EditSession(await store.load(path), (frame) => store.copyOf(frame));
  const paste = async (blob = new Blob([fakeImage('new')], { type: 'image/png' }), bounds?: Rect) => {
    const image = await clipboardImage(clipboard(blob));
    if (!image) return false;
    return session.replace(await store.frameFromBytes(await image.arrayBuffer(), image.type), bounds);
  };
  const choose = async (file: ReplacementFile, bounds?: Rect) => {
    const { bytes, type } = await readReplacementFile(file, session.still!);
    return session.replace(await store.frameFromBytes(bytes, type), bounds);
  };
  return { store, storage, renderer, notes, session, target, paste, choose };
}

describe('Aligning a Replacement', () => {
  const from = { width: 40, height: 30 };
  const to = { width: 80, height: 90 };

  it('suggests exact pixels for equal sizes and scales each axis when the aspect ratio changes', async () => {
    const { session } = await setup();
    const previous = session.frame.state;
    const before = structuredClone(previous);
    expect(suggestedPlacement(from, from)).toBe('pixels');
    expect(suggestedPlacement(from, to)).toBe('scale');
    const adjusted = placementBounds(from, to, 'scale', 50);
    expect(adjusted).toEqual({ x: 0, y: 0, w: 40, h: 45 });
    const preview = transferAnnotations(previous, from, to, { ...adjusted, x: 8, y: 10 });
    expect(preview.state).toMatchObject({
      crop: { x: 9, y: 11, w: 35, h: 38 },
      marks: [{ x: 10, y: 14, w: 12, h: 13 }, { x1: 10, y1: 15, x2: 20, y2: 31 }],
      textAreas: [{ x: 10, y: 14, w: 12, h: 13 }],
    });
    expect(preview.outside.size).toBe(0);
    const pixels = placementBounds(from, to, 'pixels', 100);
    expect(transferAnnotations(previous, from, to, pixels).state).toEqual(before);
    expect(previous).toEqual(before);
    expect(session.dirty).toBe(false);
  });

  it.each(['clipboard', 'file', 'vault'])('applies the same correction from %s in one undo step', async (source) => {
    const { store, storage, session, paste, choose } = await setup();
    const previous = structuredClone(session.frame.state);
    const before = storage.snapshot();
    const file = new File([fakeImage('larger', 80, 90)], 'capture.webp', { type: 'image/webp' });
    const bounds = { ...placementBounds(from, to, 'pixels', 100), x: 7, y: 9 };
    const placed = source === 'clipboard' ? await paste(file, bounds)
      : await choose(source === 'file' ? file : {
        name: file.name, vaultPath: 'images/capture.webp', arrayBuffer: () => file.arrayBuffer(),
      }, bounds);
    expect(placed).toBe(true);
    expect(storage.snapshot()).toEqual(before);
    const aligned = structuredClone(session.frame.state);
    expect(aligned).toMatchObject({
      crop: { x: 8, y: 10, w: 35, h: 25 },
      marks: [{ x: 9, y: 12, w: 12, h: 8 }, { x1: 9, y1: 12, x2: 19, y2: 23 }],
      textAreas: [{ x: 9, y: 12, w: 12, h: 8 }],
    });
    expect(session.undo()).toBe(true);
    expect(session.frame.state).toEqual(previous);
    expect(session.dirty).toBe(false);
    expect(session.redo()).toBe(true);
    expect(session.frame.state).toEqual(aligned);
    await store.save(path, session.edited());
    expect((await store.load(path)).frames[0]!.state).toEqual(aligned);
    session.dispose();
  });

  it('clips partial areas as previewed and reports each kind, including areas beyond the Crop', () => {
    const previous = emptyAnnotations();
    previous.crop = { x: 0, y: 0, w: 22, h: 12 };
    previous.marks.push({ type: 'pixelate', ...box }, { type: 'redact', ...box, fill: '#112233' });
    previous.textAreas.push({ type: 'text', ...box }, { type: 'text', ...box, y: 18 });
    const preview = transferAnnotations(previous, from, from, { x: -7, y: -4, w: 40, h: 30 });
    expect(Object.fromEntries(preview.outside)).toEqual({ crop: 1, text: 2, pixelate: 1, redact: 1 });
    expect(preview.missing).toBe(false);
    const clipped = { x: 0, y: 0, w: 7, h: 7 };
    expect(preview.state).toMatchObject({
      crop: { x: 0, y: 0, w: 15, h: 8 },
      marks: [clipped, { ...clipped, fill: '#112233' }],
      textAreas: [clipped, { x: 0, y: 14, w: 7, h: 8 }],
    });
  });

  it('keeps the previous edit until every area, step and arrow end has a position on the new capture', async () => {
    const { session, store } = await setup('redacted');
    const previous = session.frame;
    const capture = await store.frameFromBytes(fakeImage('small', 4, 3).buffer, 'image/png');
    const bounds = { x: -14, y: 0, w: 40, h: 30 };
    expect(session.replace(capture, bounds)).toBe(false);
    expect(session.frame).toBe(previous);
    expect(session.canUndo).toBe(false);
    previous.state.marks.push({ type: 'step', x: 9, y: 7, ...defaultStepStyle },
      { type: 'arrow', x1: 10, y1: 2, x2: 17, y2: 2, ...defaultLineStyle });
    const preview = transferAnnotations(previous.state, from, capture.image, bounds);
    expect(Object.fromEntries(preview.outside)).toEqual({ step: 1, arrow: 1, redact: 1 });
    expect(preview.missing).toBe(true);
    expect(session.replace(capture)).toBe(true);
    expect(session.frame.state.marks).toMatchObject([
      { type: 'redact', x: 0, y: 0, w: 2, h: 2 }, { x: 1, y: 1 }, { x1: 1, y1: 0, x2: 2, y2: 0 },
    ]);
    expect(session.uncheckedFrame).toBe(0);
    session.dispose();
  });

  it('protects the aligned mask through a failed write and a change of Crop before retry', async () => {
    const { session, paste, storage, store } = await setup('redacted');
    const before = storage.snapshot();
    await paste(undefined, { x: 9, y: 0, w: 40, h: 30 });
    expect(session.frame.state.marks[0]).toMatchObject({ ...box, x: 11 });
    expect(redactionOutsideCrop(session.frame.state)).toBe(false);
    expect(() => session.edited()).toThrow(/Redactions/);
    session.preview!.confirm(session.frame.state, true);
    storage.failOnce((operation) => operation === 'writeBinary');
    await expect(store.save(path, session.edited())).rejects.toThrow(/writeBinary/);
    expect(storage.snapshot()).toEqual(before);
    session.change(() => { session.frame.state.crop = { x: 25, y: 0, w: 15, h: 30 }; });
    expect(redactionOutsideCrop(session.frame.state)).toBe(true);
    expect(() => session.edited()).toThrow(/Redactions/);
    session.preview!.confirm(session.frame.state, true);
    await store.save(path, session.edited());
    expect(readFake(storage.bytes(original)).tag).toBe('shot(new;marks=1,pixelated=0)');
    expect((await store.load(path)).frames[0]!.state).toEqual(session.frame.state);
    session.dispose();
  });
});

describe('Replace from a file or the vault', () => {
  for (const source of ['file', 'vault'] as const) {
    it.each(['occurrence', 'note', 'everywhere'] as const)('uses the ' + source + ' preview for %s without modifying its source', async (scope) => {
      const { storage, notes, session, store, target, choose } = await setup();
      const name = 'Window.webp';
      const vaultPath = 'Example images/' + name;
      const bytes = fakeImage('visible');
      const file = new File([bytes], name, { type: 'image/webp' });
      storage.put(vaultPath, bytes);
      storage.put('Example images/_originals/Window.webp', fakeImage('private Original'));
      storage.put('Example images/_originals/Window.json', JSON.stringify(emptyAnnotations()));
      const before = storage.snapshot();
      const annotations = structuredClone(session.frame.state);
      expect(await choose(source === 'file' ? file : {
        name, vaultPath, arrayBuffer: () => storage.readScreenshot(vaultPath),
      })).toBe(true);
      expect(session.preview).toBeDefined();
      expect(session.frame.state).toEqual(annotations);
      expect(storage.snapshot()).toEqual(before);
      expect(notes.text(note)).toBe(guide);
      expect(session.undo()).toBe(true);
      expect(session.dirty).toBe(false);
      expect(session.redo()).toBe(true);

      const edited = session.edited();
      const dest = scope === 'everywhere' ? (await store.save(path, edited)).path
        : await saveLocalEdit(store, notes, path, edited, target, scope);
      const expectedFirst = scope === 'note' ? '![Window|140](' + encodeURIComponent(dest) + ')' : first;
      expect(notes.text(note)).toBe(expectedFirst + ' and ![[' + dest + '|280]]\nSee [[' + path + ']].');
      expect(notes.text('Other.md')).toBe(reference);
      if (scope === 'everywhere') expect(dest).toBe(path);
      else expect(storage.snapshot()).toMatchObject(before);
      expect(readFake(storage.bytes('_originals/' + dest)).tag).toBe('visible');
      expect((await store.load(dest)).frames[0]!.state).toEqual(annotations);
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
      for (const [key, value] of Object.entries(before)) {
        if (key.startsWith('Example images/')) expect(storage.snapshot()[key]).toBe(value);
      }
      session.dispose();
    });
  }

  it('refuses the current vault path before reading it and recognises the same local file or Original', async () => {
    const { choose, session, storage, notes } = await setup();
    const before = storage.snapshot();
    const read = vi.fn(() => storage.readScreenshot(path));
    await expect(choose({ name: path, vaultPath: path, arrayBuffer: read })).rejects.toThrow(CurrentScreenshot);
    expect(read).not.toHaveBeenCalled();
    for (const file of [path, original]) {
      await expect(choose(new File([await storage.readBinary(file)], path))).rejects.toThrow(CurrentScreenshot);
    }
    expect(session.dirty).toBe(false);
    expect(session.canUndo).toBe(false);
    expect(storage.snapshot()).toEqual(before);
    expect(notes.text(note)).toBe(guide);
  });

  it('keeps the active preview and undo history when another selection cannot be read', async () => {
    const { paste, choose, session, storage, notes } = await setup();
    await paste();
    const before = storage.snapshot();
    const preview = session.frame;
    await expect(choose({ name: 'missing.png', vaultPath: 'images/missing.png',
      arrayBuffer: () => storage.readScreenshot('images/missing.png') })).rejects.toThrow();
    await expect(choose(new File(['GIF89a'], 'fake.png'))).rejects.toThrow();
    await expect(choose(new File([fakeImage('unsupported')], 'file.pdf'))).rejects.toThrow();
    const animated = muxAnimated([fakeImage('one'), fakeImage('two')], { width: 40, height: 30 }, 1000);
    await expect(choose(new File([animated], 'animated.webp'))).rejects.toMatchObject({ kind: 'animated' });
    expect(session.frame).toBe(preview);
    expect(session.undo()).toBe(true);
    expect(session.dirty).toBe(false);
    expect(notes.text(note)).toBe(guide);
    expect(storage.snapshot()).toEqual(before);
  });

  it('allows different contents with the same filename and requires a fresh Redaction check', async () => {
    const { choose, session } = await setup('redacted');
    await choose(new File([fakeImage('new')], path));
    expect(session.uncheckedFrame).toBe(0);
    session.preview!.confirm(session.frame.state, true);
    await choose({ name: path, vaultPath: 'archive/' + path, arrayBuffer: async () => fakeImage('other').buffer });
    expect(session.uncheckedFrame).toBe(0);
    expect(() => session.edited()).toThrow(/Redactions/);
  });

  it('preserves the source marks when the target has the same stem and a different extension', async () => {
    const { storage, store, session } = await setup('plain');
    const sibling = path.replace('.jpg', '.webp');
    const source = await store.frameFromBytes(fakeImage('source').buffer, 'image/webp');
    const state = emptyAnnotations();
    state.marks.push({ type: 'highlight', ...box, ...defaultLineStyle });
    await store.saveDraft(sibling, { frames: [{ shot: source, state }], interval: 1000 }, () => {});
    const siblingRecord = storage.text(marks);
    const replacement = new EditSession(await store.load(path), (frame) => store.copyOf(frame));
    const file = { name: sibling, vaultPath: sibling, arrayBuffer: () => storage.readScreenshot(sibling) };
    const image = await readReplacementFile(file, replacement.still!);
    replacement.replace(await store.frameFromBytes(image.bytes, image.type));
    const before = storage.snapshot();
    replacement.change(() => replacement.frame.state.marks.push({ type: 'step', x: 4, y: 5, ...defaultStepStyle }));
    await expect(store.save(path, replacement.edited())).rejects.toMatchObject({ kind: 'marks-conflict' });
    expect(storage.snapshot()).toEqual(before);
    replacement.undo();
    await store.save(path, replacement.edited());
    expect(storage.text(marks)).toBe(siblingRecord);
    expect((await store.load(sibling)).frames[0]!.state).toEqual(state);
    replacement.dispose();
    session.dispose();
  });
});

describe('Replace from clipboard', () => {
  it('ignores empty or unsupported items and reads a supported image on request', async () => {
    const text = new Blob(['text'], { type: 'text/plain' });
    const png = new Blob([fakeImage('new')], { type: 'image/png' });
    expect(await clipboardImage(clipboard())).toBeNull();
    expect(await clipboardImage(clipboard(text, new Blob([], { type: 'image/png' })))).toBeNull();
    expect(await clipboardImage(clipboard(text, png))).toBe(png);
    await expect(clipboardImage({ read: async () => { throw new Error('Denied'); } })).rejects.toThrow('Denied');
  });

  it('leaves the session, attachment and note alone for unreadable or animated input', async () => {
    const { paste, session, storage, notes } = await setup();
    const before = storage.snapshot();
    const animated = muxAnimated([fakeImage('one'), fakeImage('two')], { width: 40, height: 30 }, 1000);
    await expect(paste(new Blob(['bad'], { type: 'image/png' }))).rejects.toMatchObject({ kind: 'unreadable' });
    await expect(paste(new Blob([animated], { type: 'image/webp' }))).rejects.toMatchObject({ kind: 'animated' });
    expect(session.dirty).toBe(false);
    expect(session.canUndo).toBe(false);
    expect(storage.snapshot()).toEqual(before);
    expect(notes.text(note)).toBe(guide);
  });

  it('previews without a write, restores unsaved marks on Undo and releases both images on Discard', async () => {
    const { paste, session, storage, notes } = await setup();
    const before = storage.snapshot();
    const previous = session.frame.shot;
    const oldClose = vi.spyOn(previous.image, 'close');
    session.change(() => session.frame.state.marks.push({ type: 'step', x: 4, y: 5, ...defaultStepStyle }));
    const state = structuredClone(session.frame.state);
    expect(await paste()).toBe(true);
    const newClose = vi.spyOn(session.frame.shot.image, 'close');
    expect(session.frame.state).toEqual(state);
    expect(session.frames).toHaveLength(1);
    expect(session.edited().replacement?.path).toBe(path);
    session.undo();
    expect(session.frame.shot).toBe(previous);
    expect(session.frame.state).toEqual(state);
    expect(session.edited().replacement).toBeUndefined();
    session.redo();
    expect(session.preview).toBeDefined();
    session.dispose();
    expect(oldClose).toHaveBeenCalledOnce();
    expect(newClose).toHaveBeenCalledOnce();
    expect(storage.snapshot()).toEqual(before);
    expect(notes.text(note)).toBe(guide);
  });

  it('keeps new drafts and sequences out of the still replacement workflow', async () => {
    const { store, session } = await setup();
    const frame = await store.frameFromBytes(fakeImage('draft').buffer, 'image/png');
    const copy = (shot: Shot) => store.copyOf(shot);
    const draft = new EditSession({ frames: [frame], interval: 1000 }, copy);
    expect(draft.canReplace).toBe(false);
    session.duplicateFrame(0);
    expect(session.replace(frame)).toBe(false);
    expect(session.frames).toHaveLength(2);
    session.undo();
    expect(session.canReplace).toBe(true);
    draft.dispose();
    session.dispose();
  });

  it.each(['plain', 'marked'] as const)('uses the existing JPEG name and encoding everywhere for a %s still', async (kind) => {
    const { store, renderer, session, notes, storage, paste } = await setup(kind);
    const reencode = vi.spyOn(renderer, 'reencode');
    const state = structuredClone(session.frame.state);
    await paste();
    expect(session.dirty).toBe(true);
    const result = await store.save(path, session.edited());
    expect(result.path).toBe(path);
    expect(reencode).toHaveBeenCalledWith(session.frame.shot.image, 'image/jpeg');
    expect(readFake(storage.bytes(path)).tag).toContain('new');
    if (kind === 'marked') expect(readFake(storage.bytes(original)).tag).toBe('new');
    expect((await store.load(path)).frames[0]!.state).toEqual(state);
    expect(notes.text(note)).toBe(guide);
    expect(notes.text('Other.md')).toBe(reference);
  });

  it.each(['occurrence', 'note'] as const)('redirects just the chosen links when replacing one %s', async (scope) => {
    const { store, storage, session, notes, target, paste } = await setup();
    const before = storage.snapshot();
    await paste();
    const copy = await saveLocalEdit(store, notes, path, session.edited(), target, scope);
    const expectedFirst = scope === 'note' ? '![Window|140](' + encodeURIComponent(copy) + ')' : first;
    expect(notes.text(note)).toBe(expectedFirst + ' and ![[' + copy + '|280]]\nSee [[' + path + ']].');
    expect(notes.text('Other.md')).toBe(reference);
    expect(storage.snapshot()).toMatchObject(before);
    expect(readFake(storage.bytes('_originals/' + copy)).tag).toBe('new');
    expect((await store.load(copy)).frames[0]!.state).toEqual(session.frame.state);
  });

  it('transfers annotations relative to the full Original when the new capture has a different size', async () => {
    const { paste, session } = await setup();
    session.change(() => session.frame.state.marks.push({ type: 'step', x: 4, y: 5, ...defaultStepStyle }));
    await paste(new Blob([fakeImage('larger', 80, 90)], { type: 'image/png' }));
    expect(session.frame.state).toMatchObject({
      crop: { x: 2, y: 3, w: 70, h: 75 },
      marks: [{ x: 4, y: 9, w: 24, h: 24 }, { x1: 4, y1: 9, x2: 24, y2: 42 }, { x: 8, y: 15 }],
      textAreas: [{ x: 4, y: 9, w: 24, h: 24 }],
    });
  });

  it('requires a separate visual check for each capture and invalidates it when a mask moves', async () => {
    const { paste, session, store, storage } = await setup('redacted');
    await paste();
    expect(session.uncheckedFrame).toBe(0);
    expect(() => session.edited()).toThrow(/Redactions/);
    session.preview!.confirm(session.frame.state, true);
    expect(session.uncheckedFrame).toBe(-1);
    session.change(() => {
      const mask = session.frame.state.marks[0]!;
      if (mask.type === 'redact') mask.x++;
    });
    expect(session.uncheckedFrame).toBe(0);
    session.preview!.confirm(session.frame.state, true);
    await paste();
    expect(session.uncheckedFrame).toBe(0);
    session.preview!.confirm(session.frame.state, true);
    await store.save(path, session.edited());
    expect(readFake(storage.bytes(original)).tag).toBe('shot(new;marks=1,pixelated=0)');
  });

  it.each([path, original, marks])('refuses to overwrite a synced change to %s', async (file) => {
    const { storage, session, store, paste } = await setup();
    storage.put(file, file === marks ? storage.text(file) + '\n' : fakeImage('synced'));
    await paste();
    const before = storage.snapshot();
    await expect(store.save(path, session.edited())).rejects.toMatchObject({ kind: 'changed' });
    expect(storage.snapshot()).toEqual(before);
  });

  it('detects an outside edit during rendering, before writing either image', async () => {
    const { storage, session, store, paste, renderer } = await setup();
    await paste();
    const before = storage.bytes(original);
    const draw = renderer.renderShot.bind(renderer);
    vi.spyOn(renderer, 'renderShot').mockImplementationOnce(async (...args) => {
      storage.put(path, fakeImage('synced'));
      return draw(...args);
    });
    await expect(store.save(path, session.edited())).rejects.toMatchObject({ kind: 'changed' });
    expect(storage.bytes(path)).toEqual(fakeImage('synced'));
    expect(storage.bytes(original)).toEqual(before);
  });

  it('refuses a renamed or deleted plain target even when its bytes survive elsewhere', async () => {
    const { storage, session, store, paste } = await setup('plain');
    await paste();
    await storage.rename(path, 'renamed.jpg');
    const before = storage.snapshot();
    await expect(store.save(path, session.edited())).rejects.toMatchObject({ kind: 'changed' });
    await expect(store.save('renamed.jpg', session.edited())).rejects.toMatchObject({ kind: 'changed' });
    expect(storage.snapshot()).toEqual(before);
  });

  it('requires review for a mask pasted onto a replacement without losing the replacement target', async () => {
    const { paste, session } = await setup('plain');
    await paste();
    expect(session.uncheckedFrame).toBe(-1);
    session.paste([{ type: 'redact', x: 2, y: 2, w: 3, h: 4, fill: '#000000' }]);
    expect(() => session.edited()).toThrow(/Redactions/);
    session.preview!.confirm(session.frame.state, true);
    expect(session.edited().replacement).toEqual(session.still);
    session.undo();
    expect(session.preview!.confirmed(session.frame.state)).toBeNull();
    expect(session.edited().replacement).toEqual(session.still);
    session.dispose();
  });

  it('checks a Replacement even when another Frame was added or the new capture duplicated', async () => {
    const { storage, session, store, paste } = await setup('redacted');
    await paste();
    session.duplicateFrame(0);
    session.preview!.confirm(session.frame.state, true);
    expect(session.uncheckedFrame).toBe(0);
    session.show(0);
    session.preview!.confirm(session.frame.state, true);
    storage.put(path, fakeImage('synced'));
    const before = storage.snapshot();
    await expect(store.save(path, session.edited())).rejects.toMatchObject({ kind: 'changed' });
    expect(storage.snapshot()).toEqual(before);
  });

  it('rolls back a local copy if the target changes before linking it', async () => {
    const { store, storage, session, notes, target, paste } = await setup('plain');
    await paste();
    const create = storage.createScreenshot.bind(storage);
    vi.spyOn(storage, 'createScreenshot').mockImplementationOnce((copy, bytes, insert) => {
      storage.put(path, fakeImage('synced'));
      return create(copy, bytes, insert);
    });
    await expect(saveLocalEdit(store, notes, path, session.edited(), target, 'note')).rejects.toMatchObject({ kind: 'changed' });
    expect([...storage.files.keys()]).toEqual([path]);
    expect(storage.bytes(path)).toEqual(fakeImage('synced'));
    expect(notes.text(note)).toBe(guide);
  });
});
