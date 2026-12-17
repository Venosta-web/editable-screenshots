import { describe, expect, it, vi } from 'vitest';
import { saveLocalEdit } from '../src/editScope';
import { EditSession } from '../src/editSession';
import { Embeds } from '../src/embeds';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations } from '../src/marks';
import { clipboardImage } from '../src/replacement';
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
  const paste = async (blob = new Blob([fakeImage('new')], { type: 'image/png' })) => {
    const image = await clipboardImage(clipboard(blob));
    if (!image) return false;
    return session.replace(await store.frameFromBytes(await image.arrayBuffer(), image.type));
  };
  return { store, storage, renderer, notes, session, target, paste };
}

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
