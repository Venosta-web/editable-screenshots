import { describe, expect, it, vi } from 'vitest';
import { EditSession } from '../src/editSession';
import { saveLocalEdit } from '../src/editScope';
import { Embeds } from '../src/embeds';
import { guideItems, stepSuggestion } from '../src/guide';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations, readRecord, serializeAnnotations, stepNumbers, type StepMark } from '../src/marks';
import { supportsEditingFormat } from '../src/sequence';
import { defaultStepStyle } from '../src/stepStyle';
import type { Renderer } from '../src/store/ports';
import { ScreenshotStore } from '../src/store/store';
import { demuxFrames } from '../src/webp';
import { fakeImage, FakeRenderer, readFake } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const note = 'Guide.md';
const step = (x: number): StepMark => ({ type: 'step', x, y: 10, ...defaultStepStyle });

function setup() {
  const storage = new MemoryStorage();
  const renderer: Renderer = new FakeRenderer();
  const store = new ScreenshotStore(storage, renderer, () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const notes = new MemoryNotes(storage.files);
  const links = new Embeds(notes, (path) => store.isScreenshot(path));
  const open = async (path: string) => new EditSession(await store.load(path), (shot) => store.copyOf(shot));
  return { storage, renderer, store, notes, links, open };
}

describe('Starting number', () => {
  it('resets at a new heading even when its title repeats, and ignores code, comments and non-image embeds', async () => {
    const { notes, links } = setup();
    notes.file('a.png', 'b.png', 'c.png', 'file.pdf');
    const store = { nextStepNumber: vi.fn(async () => 6) };
    const text = [
      '# Setup', '![[a.png]]', '## Setup', '![[b.png]]', '~~~', '# Example', '![[a.png]]', '~~~',
      '<!-- ![[a.png]] -->', '![[file.pdf]] `![[a.png]]` ![[c.png]]',
    ].join('\r\n');
    const items = guideItems(links, note, text);
    expect(await stepSuggestion(links, store, text, items[1]!)).toEqual({ previous: null, number: 1 });
    expect(store.nextStepNumber).not.toHaveBeenCalled();
    expect(await stepSuggestion(links, store, text, items[2]!)).toEqual({ previous: 'b.png', number: 6 });
    expect(store.nextStepNumber).toHaveBeenCalledExactlyOnceWith('b.png');
  });

  it('uses the exact occurrence or draft insertion column, and declines ambiguous or stale targets', async () => {
    const { notes, links } = setup();
    notes.file('a.png', 'b.png', 'c.png');
    const text = '![[a.png]] ![[b.png]] ![Next](c.png) ![[b.png]]';
    const items = guideItems(links, note, text);
    const store = { nextStepNumber: vi.fn(async () => 9) };
    expect(await stepSuggestion(links, store, text, items[1]!)).toEqual({ previous: 'a.png', number: 9 });
    expect(await stepSuggestion(links, store, text, items[3]!)).toEqual({ previous: 'c.png', number: 9 });
    const insertion = { note, line: 0, ch: text.indexOf('![Next]') };
    expect(await stepSuggestion(links, store, text, insertion)).toEqual({ previous: 'b.png', number: 9 });
    expect(await stepSuggestion(links, store, 'Shift ' + text, items[1]!)).toBeNull();
    expect(await stepSuggestion(links, store, text, { ...items[2]!, path: 'a.png' })).toBeNull();
    const target = links.rendered(note, text, 'b.png', null);
    expect(await stepSuggestion(links, store, text, { target, path: 'b.png' })).toBeNull();
    expect(store.nextStepNumber).toHaveBeenCalledTimes(3);
  });

  it('takes a one-time suggestion from a cropped still without linking the two images or changing prose', async () => {
    const { storage, store, renderer, notes, links, open } = setup();
    storage.put('a.png', fakeImage('a', 200, 80));
    storage.put('b.png', fakeImage('b'));
    const render = vi.spyOn(renderer, 'renderShot');
    const a = await open('a.png');
    a.frame.state.marks.push(step(20), step(180), step(70));
    a.frame.state.crop = { x: 0, y: 0, w: 100, h: 80 };
    a.setStartingNumber(4);
    await store.save('a.png', a.edited());
    expect(render).toHaveBeenLastCalledWith(a.frame.shot.image, a.frame.state, 'image/png', 4);
    expect(JSON.parse(storage.text('_originals/a.json'))).toMatchObject({ version: 3, startingNumber: 4 });
    a.dispose();

    const prose = '4. Open settings.\n6. Choose Next.';
    const text = ['# Setup', '![[a.png]]', prose, '![[b.png]]'].join('\n');
    notes.note(note, text);
    const target = guideItems(links, note, text)[1]!;
    const b = await open('b.png');
    const before = storage.snapshot();
    const decode = vi.spyOn(renderer, 'decode');
    const suggestion = await stepSuggestion(links, store, text, target);
    expect(suggestion).toEqual({ previous: 'a.png', number: 7 });
    expect(decode).not.toHaveBeenCalled();
    expect(storage.snapshot()).toEqual(before);
    expect(b.startingNumber).toBe(1);
    b.setStartingNumber(suggestion!.number);
    b.frame.state.marks.push(step(20));
    await store.save('b.png', b.edited());
    b.dispose();
    expect(storage.snapshot()).toMatchObject({ 'a.png': before['a.png'], '_originals/a.json': before['_originals/a.json'] });
    expect(notes.text(note)).toBe(text);

    const saved = storage.snapshot();
    const reordered = ['# Setup', '![[b.png]]', prose, '![[a.png]]'].join('\n');
    notes.note(note, reordered);
    const reopened = await open('b.png');
    expect(await stepSuggestion(links, store, reordered, target)).toEqual({ previous: null, number: 1 });
    expect(reopened.firstStep()).toBe(7);
    expect(reopened.dirty).toBe(false);
    expect(notes.text(note)).toBe(reordered);
    expect(storage.snapshot()).toEqual(saved);
    reopened.dispose();
  });

  it('keeps one start across Frames, Undo, Redo, a draft save, reordering and conversion to a still', async () => {
    const { storage, store, open } = setup();
    const first = await store.frameFromBytes(fakeImage('first', 150, 100).buffer, 'image/png');
    const second = await store.frameFromBytes(fakeImage('second').buffer, 'image/png');
    first.state.marks.push(step(10), step(120));
    first.state.crop = { x: 0, y: 0, w: 40, h: 30 };
    second.state.marks.push(step(12));
    const session = new EditSession({ frames: [first, second], interval: 1200 }, (shot) => store.copyOf(shot));
    session.show(1);
    for (const invalid of [-1, 0, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, 1]) session.setStartingNumber(invalid);
    expect(session.canUndo).toBe(false);
    session.setStartingNumber(98);
    expect(session.firstStep()).toBe(100);
    expect(session.dirty).toBe(true);
    session.undo();
    expect(session.firstStep()).toBe(3);
    expect(session.dirty).toBe(false);
    session.redo();
    expect(session.firstStep()).toBe(100);
    const path = 'wizard.webp';
    await store.saveDraft(path, session.edited(), () => {});
    session.dispose();
    const record = storage.text('_originals/wizard.frames/sequence.json');
    expect(JSON.parse(record)).toMatchObject({ version: 3, startingNumber: 98 });
    expect(record.match(/startingNumber/g)).toHaveLength(1);
    const rendered = () => demuxFrames(storage.bytes(path)).map(({ image }) => readFake(image).tag);
    expect(rendered()).toEqual([expect.stringContaining('first=98'), expect.stringContaining('first=100')]);
    expect(await store.nextStepNumber(path)).toBe(101);
    const reopened = await open(path);
    reopened.moveFrame(1, 0);
    expect(reopened.firstStep(1)).toBe(99);
    await store.save(path, reopened.edited());
    expect(rendered()).toEqual([expect.stringContaining('first=98'), expect.stringContaining('first=99')]);
    reopened.deleteFrame(0);
    await store.save(path, reopened.edited());
    reopened.dispose();
    const still = await open(path);
    expect([...stepNumbers(still.frame.state.marks, still.firstStep()).values()]).toEqual([98, 99]);
    expect(await store.nextStepNumber(path)).toBe(100);
    still.dispose();
  });

  it('preserves the start through burn-in, restore, replacement and saving a local copy', async () => {
    const { storage, store, notes, links, open } = setup();
    storage.put('a.png', fakeImage('source'));
    const a = await open('a.png');
    a.setStartingNumber(11);
    a.frame.state.marks.push(step(10), { type: 'pixelate', x: 5, y: 5, w: 10, h: 10 });
    await store.save('a.png', a.edited());
    a.dispose();
    const review = await store.reviewBurnIn(await store.clearOriginals());
    const preview = await store.loadPixelationPreview(review, '_originals/a.png');
    expect(preview.firstStep).toBe(11);
    preview.image.close();
    expect((await store.burnIn(review)).burned).toBe(1);
    expect(await store.nextStepNumber('a.png')).toBe(12);
    storage.put('a.png', fakeImage('outside'));
    expect(await store.nextStepNumber('a.png')).toBeNull();
    await store.restore('a.png');
    const b = await open('a.png');
    expect(b.startingNumber).toBe(11);
    expect(b.replace(await store.frameFromBytes(fakeImage('new').buffer, 'image/png'))).toBe(true);
    const text = '![[a.png]]\n11. Choose Next.';
    notes.note(note, text);
    const { target } = guideItems(links, note, text)[0]!;
    const path = await saveLocalEdit(store, notes, 'a.png', b.edited(), target, 'occurrence');
    expect(await store.nextStepNumber(path)).toBe(12);
    expect(notes.text(note)).toContain('11. Choose Next.');
    b.dispose();
  });

  it('saves an explicit start before drawing, resets to the legacy format and protects invalid records', async () => {
    const { storage, store, open } = setup();
    storage.put('a.png', fakeImage('source'));
    const a = await open('a.png');
    a.setStartingNumber(15);
    await store.save('a.png', a.edited());
    a.dispose();
    const reopened = await open('a.png');
    expect(reopened.firstStep()).toBe(15);
    reopened.setStartingNumber(1);
    reopened.frame.state.marks.push(step(10));
    await store.save('a.png', reopened.edited());
    reopened.dispose();
    expect(JSON.parse(storage.text('_originals/a.json'))).toMatchObject({ version: 1 });
    expect(readRecord(storage.text('_originals/a.json')).startingNumber).toBeUndefined();
    expect(await store.nextStepNumber('a.png')).toBe(2);
    for (const startingNumber of [0, -1, 2.5, '7', null]) {
      const bad = JSON.stringify({ version: 3, startingNumber, marks: [step(10)] });
      expect(supportsEditingFormat(bad)).toBe(false);
      storage.put('_originals/a.json', bad);
      expect(await store.nextStepNumber('a.png')).toBeNull();
    }
    expect(supportsEditingFormat(serializeAnnotations(emptyAnnotations()))).toBe(true);
  });
});
