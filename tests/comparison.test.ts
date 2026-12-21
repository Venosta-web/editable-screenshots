import { describe, expect, it, vi } from 'vitest';
import { comparisonLayout, originalLayout, readComparison, suggestedLayout, type Pair } from '../src/comparison';
import { ComparisonChanged, comparisonSource, loadComparison, verifySources } from '../src/comparisonSources';
import { EditSession } from '../src/editSession';
import { saveLocalEdit } from '../src/editScope';
import { Embeds } from '../src/embeds';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations } from '../src/marks';
import { supportsEditingFormat } from '../src/sequence';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { isAnimatedImage } from '../src/webp';
import { FakeRenderer, fakeImage, readFake } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const path = 'pair.png';
const marks = '_originals/pair.json';
const original = '_originals/pair.png';
const rect = { x: 10, y: 12, w: 60, h: 40 };
const titles: Pair<string> = ['Before', 'After'];

async function setup() {
  const storage = new MemoryStorage();
  const renderer = new FakeRenderer();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const source = 'dialog.png';
  storage.put(source, fakeImage('old', 320, 480));
  await store.details.capture(source, 'Old');
  const version = (await store.details.read(source)).versions[0]!.id;
  storage.put(source, fakeImage('current', 400, 520));
  // An editable Original cannot be used to recover the source image's hidden pixels.
  storage.put('_originals/dialog.png', fakeImage('hidden'));
  const sources = [await comparisonSource(store, source, version), await comparisonSource(store, source)] as const;
  const loaded = await loadComparison(store, [...sources], titles);
  const session = new EditSession(loaded, s => store.copyOf(s));
  const reopen = async () => new EditSession(await store.load(path), s => store.copyOf(s));
  const save = () => store.saveDraft(path, session.edited(), () => {}, () => verifySources(store, [...sources]));
  return { storage, renderer, store, session, source, version, reopen, save };
}

describe('Comparison layout', () => {
  it('keeps the input resolutions and wraps captions above both tall dialogs', () => {
    const sizes = [{ width: 440, height: 620 }, { width: 360, height: 520 }] as const;
    const layout = suggestedLayout([...sizes]);
    expect(layout).toBe('horizontal');
    const word = 'a'.repeat(90);
    const result = comparisonLayout([...sizes], { layout, captions: [word, 'Short'] }, (s, px) => s.length * px);
    const [a, b] = result.positions;
    expect(a.lines.length).toBeGreaterThan(1);
    expect(a.lines.join('')).toBe(word);
    expect(a.y).toBe(b.y);
    expect(a.x + a.width).toBeLessThan(b.x);
    expect(a).toMatchObject(sizes[0]);
    expect(b).toMatchObject(sizes[1]);
    expect(result.height).toBeGreaterThan(a.y + a.height);
  });

  it('stacks wide screens and packs the uncropped Original independently of captions', () => {
    const views = [{ width: 1900, height: 960 }, { width: 1440, height: 800 }] as const;
    const layout = suggestedLayout([...views]);
    expect(layout).toBe('vertical');
    const [a, b] = comparisonLayout([...views], { layout, captions: titles }, s => s.length).positions;
    expect(b.y).toBeGreaterThan(a.y + a.height);
    expect(b.x - a.x).toBe(230);
    expect(originalLayout([...views])).toMatchObject({ width: 3340, height: 960 });
  });
});

describe('Static comparisons', () => {
  it('saves independent crops, marks and captions across edits without an animation or source changes', async () => {
    const { storage, store, session, save, reopen } = await setup();
    const before = storage.snapshot();
    session.setCaption('Left');
    session.change(() => {
      session.frame.state.crop = rect;
      session.frame.state.marks.push({ type: 'highlight', ...rect, ...defaultLineStyle });
    });
    session.show(1);
    session.setCaption('Right');
    session.setLayout('vertical');
    expect(session.undo()).toBe(true);
    expect(session.comparison?.layout).toBe('horizontal');
    expect(session.redo()).toBe(true);
    await save();
    expect(storage.snapshot()).toMatchObject(before);
    expect(isAnimatedImage(storage.bytes(path))).toBe(false);
    expect(await store.isSequence(path)).toBe(false);
    expect(readFake(storage.bytes(original)).tag).toBe('["old","current"]');
    expect(await store.open(path)).toEqual({ kind: 'ready' });
    const edit = await reopen();
    expect(edit.comparison).toEqual({ layout: 'vertical', captions: ['Left', 'Right'] });
    expect(edit.frames[0]!.state).toMatchObject({ crop: rect, marks: [{ type: 'highlight' }] });
    expect(edit.frames[1]!.state).toEqual(emptyAnnotations());
    edit.show(1);
    edit.setCaption('Changed');
    edit.change(() => edit.frame.state.marks.push({ type: 'redact', ...rect, fill: '#000000' }));
    await store.save(path, edit.edited());
    const again = await reopen();
    expect(again.comparison?.captions).toEqual(['Left', 'Changed']);
    expect(again.frames[0]!.state).toEqual(edit.frames[0]!.state);
    expect(again.frames[1]!.state.marks[0]?.type).toBe('redact');
    expect(storage.snapshot()).toMatchObject(before);
    expect(again.canReplace).toBe(false);
    expect(again.deleteFrame(0)).toBe(false);
    again.duplicateFrame(1);
    expect(again.frames).toHaveLength(2);
    expect(again.dirty).toBe(false);
  });

  it('maps Text areas into the print image and uses only that finished image when adding a Frame', async () => {
    const { session, save, storage, store } = await setup();
    session.frame.state.crop = rect;
    session.frame.state.textAreas.push({ type: 'text', ...rect });
    await save();
    const record = readComparison(storage.text(marks))!;
    const read = await store.screenshotToRead(path);
    expect(read?.textAreas).toEqual([[{ ...rect, ...record.offsets[0] }]]);
    const frame = await store.frameFromNoteImage(path, read!.fingerprint);
    expect(frame.state).toEqual(emptyAnnotations());
    expect(frame.image.width).toBe(readFake(storage.bytes(path)).width);
  });

  it('rejects unknown side marks, unknown formats and truncated records without rewriting either view', async () => {
    const { storage, store, session, save } = await setup();
    await save();
    const text = storage.text(marks);
    expect(supportsEditingFormat(text)).toBe(true);
    for (const damaged of [text.replace('"version": 8', '"version": 9'),
      text.replace('"marks": []', '"marks": [{"type":"future"}]'), text.replace('"sides":', '"missing":')]) {
      storage.put(marks, damaged);
      const before = storage.snapshot();
      expect(await store.open(path)).toEqual({ kind: 'unsupported' });
      await expect(store.save(path, session.edited())).rejects.toMatchObject({ kind: 'unsupported' });
      expect(storage.snapshot()).toEqual(before);
    }
  });

  it('rechecks Named versions after rendering and rejects changed or private inputs', async () => {
    const { storage, store, source, version, save } = await setup();
    await expect(comparisonSource(store, '_originals/dialog.png')).rejects.toThrow();
    storage.put(source, fakeImage('changed'));
    await expect(save()).rejects.toThrow(ComparisonChanged);
    storage.put(source, fakeImage('current', 400, 520));
    await store.details.flagEarlier(source);
    await expect(comparisonSource(store, source, version)).rejects.toThrow();
    await expect(save()).rejects.toThrow(ComparisonChanged);
    for (const name of [path, original, marks]) expect(await storage.exists(name)).toBe(false);
  });

  it('rolls back a failed insertion and refuses oversized or incomplete comparisons', async () => {
    const { storage, store, session } = await setup();
    const before = storage.snapshot();
    const insert = vi.fn(() => { throw new Error('Insertion failed'); });
    await expect(store.saveDraft(path, session.edited(), insert)).rejects.toThrow('Insertion failed');
    const single = session.edited();
    single.frames.pop();
    await expect(store.saveDraft(path, single, insert)).rejects.toThrow();
    const oversized = session.edited();
    Object.assign(oversized.frames[0]!.shot.image, { width: 32000, height: 31000 });
    await expect(store.saveDraft(path, oversized, insert)).rejects.toMatchObject({ kind: 'canvas-size' });
    expect(insert).toHaveBeenCalledOnce();
    expect(storage.snapshot()).toEqual(before);
  });

  it('burns reversible pixels only on the affected side and preserves both records and the finished image', async () => {
    const { storage, store, session, save } = await setup();
    session.frames[1]!.state.marks.push({ type: 'pixelate', ...rect });
    await save();
    const before = await store.screenshotFingerprint(path);
    expect((await store.inspectForExport(path)).reversible).toBe(true);
    const clear = await store.clearOriginals();
    expect(clear.count).toBe(1);
    const review = await store.reviewBurnIn(clear);
    const preview = await store.loadPixelationPreview(review, original);
    expect(preview.comparison?.captions).toEqual(titles);
    expect(preview.second?.state.marks).toContainEqual({ type: 'pixelate', ...rect });
    preview.image.close();
    preview.second?.image.close();
    expect(await store.burnIn(review)).toMatchObject({ burned: 1, failed: 0 });
    expect((await store.clearOriginals()).count).toBe(0);
    expect(readFake(storage.bytes(original)).tag).toBe('["old","burned(current)"]');
    expect(await store.screenshotFingerprint(path)).toBe(before);
    expect((await store.load(path)).comparison?.captions).toEqual(titles);
  });

  it('leaves a comparison pending if the rewritten Original cannot be verified', async () => {
    const { storage, store, session, save } = await setup();
    session.frames[1]!.state.marks.push({ type: 'pixelate', ...rect });
    await save();
    const before = storage.text(marks);
    const review = await store.reviewBurnIn(await store.clearOriginals());
    const write = storage.writeBinary.bind(storage);
    vi.spyOn(storage, 'writeBinary').mockImplementation(async (file, bytes) => {
      await write(file, bytes);
      storage.failOnce((operation, target) => operation === 'readBinary' && target === original);
    });
    const result = await store.burnIn(review);
    expect(result.paths.failed).toEqual([original]);
    expect(result.issues.get(original)).toEqual({ reason: 'unconfirmed', file: original });
    expect(storage.text(marks)).toBe(before);
    expect((await store.clearOriginals()).pendingPaths).toEqual([original]);
  });

  it('preserves the PNG format and independent editing data for a local copy', async () => {
    const { storage, store, save, reopen } = await setup();
    await save();
    const text = '![[pair.png]] ![[pair.png]]';
    const notes = new MemoryNotes(storage.files).note('Guide.md', text);
    const embeds = new Embeds(notes, p => store.isScreenshot(p));
    const { target } = embeds.atCursor('Guide.md', text, { line: 0, ch: 1 })!;
    const editor = await reopen();
    editor.setCaption('Local');
    const copy = await saveLocalEdit(store, notes, path, editor.edited(), target, 'occurrence');
    expect(copy).toBe('pair 1.png');
    expect((await store.load(copy)).comparison?.captions).toEqual(['Local', 'After']);
    expect((await store.load(path)).comparison?.captions).toEqual(titles);
  });
});
