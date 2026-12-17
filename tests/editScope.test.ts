import { describe, expect, it, vi } from 'vitest';
import { editScopes, EmbedChanged, saveLocalEdit } from '../src/editScope';
import { Embeds } from '../src/embeds';
import { guideCaption } from '../src/documentationTemplates';
import { imageTextSections, withImageText, withoutImageText } from '../src/imageText';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore, type EditedFrame } from '../src/store/store';
import { FakeRenderer, fakeImage, readFake } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const guide = 'Guide.md';
const reference = 'Other.md';
const wiki = '![[panel.png|240]]';
const markdown = '![Settings|120](panel.png "Details")';
const pair = wiki + ' and ' + markdown;
const prose = ['See [[panel.png]] or [panel](panel.png).', '`' + wiki + '`', '~~~', markdown, '~~~', '\\' + wiki].join('\r\n');
const rect = { x: 2, y: 1, w: 12, h: 12 };

async function setup(count = 1) {
  const storage = new MemoryStorage();
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const path = count === 1 ? 'panel.png' : 'panel.webp';
  const frames: EditedFrame[] = [];
  for (let i = 0; i < count; i++) {
    const shot = await store.frameFromBytes(fakeImage('source' + i).buffer, 'image/png');
    const state = emptyAnnotations();
    state.marks.push({ type: 'highlight', ...rect, ...defaultLineStyle });
    state.textAreas.push({ type: 'text', ...rect });
    frames.push({ shot, state });
  }
  await store.saveDraft(path, { frames, interval: 1200 }, () => {});
  const loaded = await store.load(path);
  const edited = { interval: loaded.interval, frames: loaded.frames.map((shot) => ({ shot, state: structuredClone(shot.state) })) };
  edited.frames[0]!.state.textAreas[0]!.x++;
  const note = (pair + '\r\n' + prose).replaceAll('panel.png', path);
  const notes = new MemoryNotes(storage.files).note(guide, note).note(reference, '![[Banner.jpg]] ![[' + path + ']]');
  const embeds = new Embeds(notes, (name) => store.isScreenshot(name));
  const target = embeds.atCursor(guide, note, { line: 0, ch: note.indexOf('Settings') })!.target;
  const save = (scope: 'occurrence' | 'note') => saveLocalEdit(store, notes, path, edited, target, scope);
  return { notes, note, storage, store, edited, path, embeds, target, save };
}

describe('Edit scope', () => {
  it('uses the redirected link inside the template without duplicating a shared embed', async () => {
    const { store, notes, embeds, edited, path } = await setup();
    const text = [markdown, 'Original', markdown].join('\n');
    notes.note(guide, text);
    const { target } = embeds.atCursor(guide, text, { line: 2, ch: 1 })!;
    const caption = guideCaption('## Local\n\n{{screenshot}}\n\nCheck it.', { screenshot: markdown.replace('120', '360') }, markdown, '');
    await saveLocalEdit(store, notes, path, edited, target, 'occurrence', caption);
    expect(notes.text(guide)).toBe([markdown, 'Original', '## Local', '',
      '![Settings|360](panel%201.png "Details")', '', 'Check it.', ''].join('\n'));
  });

  it('offers only scopes with distinct results and never assumes a selection in the file explorer', async () => {
    const { notes, embeds, path, target } = await setup();
    const scopes = () => editScopes(embeds.usage(path, target));
    expect(scopes()).toEqual(['occurrence', 'note', 'everywhere']);
    expect(editScopes(embeds.usage(path))).toEqual(['everywhere']);
    notes.note(reference, '[[panel.png]]');
    expect(scopes()).toEqual(['occurrence', 'everywhere']);
    notes.note(guide, markdown);
    expect(scopes()).toEqual(['everywhere']);
    notes.note(reference, wiki);
    expect(scopes()).toEqual(['occurrence', 'everywhere']);
    notes.note(guide, markdown + markdown);
    expect(scopes()).toEqual(['everywhere']);
  });

  it.each(['occurrence', 'note'] as const)('changes just the chosen links with one independent copy for %s', async (scope) => {
    const { notes, storage, store, save, path } = await setup();
    const other = notes.text(reference);
    const before = storage.snapshot();
    expect(await save(scope)).toBe('panel 1.png');
    const first = scope === 'note' ? '![[panel 1.png|240]]' : wiki;
    expect(notes.text(guide)).toBe(first + ' and ![Settings|120](panel%201.png "Details")\r\n' + prose);
    expect(notes.text(reference)).toBe(other);
    expect(storage.snapshot()).toMatchObject(before);
    const copy = await store.load('panel 1.png');
    const shared = await store.load(path);
    expect(copy.frames[0]!.state.marks).toEqual(shared.frames[0]!.state.marks);
    expect(copy.frames[0]!.state.textAreas[0]!.x).toBe(3);
    expect(shared.frames[0]!.state.textAreas[0]!.x).toBe(2);
    expect(storage.bytes('_originals/panel 1.png')).toEqual(fakeImage('source0'));
    expect(storage.files.size).toBe(6);
  });

  it.each(['occurrence', 'note'] as const)('inserts one caption after redirecting %s and splitting OCR', async (scope) => {
    const { store, notes, embeds, edited, path } = await setup();
    const resolve = (link: string) => notes.resolve(link, guide);
    const original = [wiki, 'Existing prose', wiki, 'Next'].join('\n');
    const before = withImageText(original, resolve, () => ({
      fingerprint: 'abc', languages: 'eng', recognition: 7, text: 'Previous OCR', areas: '',
    }));
    notes.note(guide, before);
    const other = notes.text(reference);
    const line = before.split('\n').lastIndexOf(wiki);
    const { target } = embeds.atCursor(guide, before, { line, ch: 1 })!;
    const process = vi.spyOn(notes, 'process');
    const copy = await saveLocalEdit(store, notes, path, edited, target, scope, { prefix: '', text: 'Only here' });
    const updated = notes.text(guide);
    const rewritten = wiki.replace(path, copy);
    expect(withoutImageText(updated)).toBe([scope === 'note' ? rewritten : wiki, 'Existing prose', rewritten, '', 'Only here', '', 'Next'].join('\n'));
    expect(imageTextSections(updated, resolve).get(copy)?.pending).toBe(true);
    expect(updated.split('\n')[notes.cursor!.line - 1]).toBe('Only here');
    expect(process).toHaveBeenCalledOnce();
    expect(notes.text(reference)).toBe(other);
  });

  it('uses a fresh stem when another file owns the marks and keeps angle brackets and fragments', async () => {
    const { store, storage, notes, embeds, path, edited } = await setup();
    storage.put('_originals/panel 1.json', 'unrelated');
    const text = '![panel.png|150](<panel.png#panel.png>) ' + wiki;
    notes.note(guide, text);
    const target = embeds.atCursor(guide, text, { line: 0, ch: 1 })!.target;
    await saveLocalEdit(store, notes, path, edited, target, 'occurrence');
    expect(notes.text(guide)).toBe('![panel.png|150](<panel%202.png#panel.png>) ' + wiki);
    expect(storage.files.get('_originals/panel 1.json')).toBe('unrelated');
  });

  it('keeps the escaped size separator in a wiki table cell', async () => {
    const { notes, save } = await setup();
    notes.note(guide, markdown + '\n| Image |\n| --- |\n| ![[panel.png\\|240]] |');
    await save('note');
    expect(notes.text(guide)).toBe('![Settings|120](panel%201.png "Details")\n| Image |\n| --- |\n| ![[panel 1.png\\|240]] |');
  });

  it('can isolate the second of two identical embeds on one line', async () => {
    const { notes, embeds, store, path, edited } = await setup();
    const text = wiki + ' ' + wiki;
    notes.note(guide, text);
    const target = embeds.atCursor(guide, text, { line: 0, ch: wiki.length + 2 })!.target;
    await saveLocalEdit(store, notes, path, edited, target, 'occurrence');
    expect(notes.text(guide)).toBe(wiki + ' ![[panel 1.png|240]]');
  });

  it('leaves examples in properties and comments intact, even beside a real embed', async () => {
    const { notes, save } = await setup();
    const before = ['---', 'example: "' + wiki + '"', '---', '%%', wiki, '%%', '<!-- ' + wiki + ' --> '].join('\n');
    notes.note(guide, before + markdown + ' %% ' + wiki + ' %%');
    await save('note');
    expect(notes.text(guide)).toBe(before + markdown.replace('panel.png', 'panel%201.png') + ' %% ' + wiki + ' %%');
  });

  it('removes every new Frame when the note write rejects after the copy was created', async () => {
    const { notes, storage, note, save } = await setup(2);
    const before = storage.snapshot();
    vi.spyOn(notes, 'process').mockRejectedValueOnce(new Error('Note is read-only'));
    await expect(save('note')).rejects.toThrow('Note is read-only');
    expect(storage.snapshot()).toEqual(before);
    expect(storage.folders.has('_originals/panel 1.frames')).toBe(false);
    expect(notes.text(guide)).toBe(note);
    expect(await save('note')).toBe('panel 1.webp');
  });

  it('keeps independent Frame originals, marks, text areas and timing, even with a Redaction', async () => {
    const { storage, store, edited, save, path } = await setup(2);
    const before = storage.snapshot();
    edited.frames[1]!.state.marks.push({ type: 'redact', fill: '#000000', ...rect });
    const copy = await save('note');
    expect(storage.snapshot()).toMatchObject(before);
    expect(copy).toBe('panel 1.webp');
    const local = await store.load(copy);
    expect(local.interval).toBe(1200);
    expect(local.frames).toHaveLength(2);
    expect(local.frames[0]!.state.textAreas[0]!.x).toBe(3);
    expect(local.frames[1]!.state.marks[1]?.type).toBe('redact');
    expect((await store.load(path)).frames[1]!.state.marks).toHaveLength(1);
    const originals = [...storage.files.keys()].filter((name) => name.startsWith('_originals/panel 1.frames/') && name.endsWith('.png'));
    expect(originals.map((name) => readFake(storage.bytes(name)).tag)).toEqual(['source0', 'shot(source1;marks=1,pixelated=0)']);
  });

  it('can turn just one embed into a sequence without renaming the shared still', async () => {
    const { edited, save, store, notes, storage } = await setup();
    edited.frames.push({ shot: store.copyOf(edited.frames[0]!.shot), state: emptyAnnotations() });
    const copy = await save('occurrence');
    expect(copy).toBe('panel 1.webp');
    expect((await store.load(copy)).frames).toHaveLength(2);
    expect(notes.text(guide)).toContain(wiki + ' and ![Settings|120](panel%201.webp "Details")');
    expect(storage.files.has('panel.png')).toBe(true);
  });

  it('rolls back a failed write and retries without extra copies or note changes', async () => {
    const { storage, notes, note, save } = await setup();
    const before = storage.snapshot();
    storage.failOnce((operation) => operation === 'createScreenshot');
    await expect(save('note')).rejects.toThrow();
    expect(storage.snapshot()).toEqual(before);
    expect(notes.text(guide)).toBe(note);
    expect(await save('note')).toBe('panel 1.png');
  });

  it('rechecks the selection inside the note transaction and rolls back an ambiguous edit', async () => {
    const { notes, note, storage, save, edited } = await setup();
    const before = storage.snapshot();
    const image = edited.frames[0]!.shot.image;
    edited.frames[0]!.state.marks.push({ type: 'redact', fill: '#000000', ...rect });
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementationOnce((path, change) => {
      notes.note(path, note + '\r\n' + markdown);
      return process(path, change);
    });
    await expect(save('occurrence')).rejects.toThrow(EmbedChanged);
    expect(storage.snapshot()).toEqual(before);
    expect(notes.text(guide)).toBe(note + '\r\n' + markdown);
    expect(edited.frames[0]!.shot.image).toBe(image);
    notes.note(guide, note);
    expect(await save('occurrence')).toBe('panel 1.png');
  });

  it.each(['occurrence', 'note'] as const)('keeps Image text with its own image after a %s split', async (scope) => {
    const { notes, save } = await setup();
    notes.file('other.png');
    const resolve = (link: string) => notes.resolve(link, guide);
    const text = [markdown, 'Prose', wiki + ' ![[other.png]]', 'End.'].join('\n');
    const before = withImageText(text, resolve, (path) => ({
      fingerprint: 'ab12', recognition: 8, languages: 'eng', areas: '', text: 'OCR ' + path,
    }));
    notes.note(guide, before.replaceAll('\n', '\r\n'));
    const copy = await save(scope);
    const after = notes.text(guide);
    expect(after).not.toMatch(/(?<!\r)\n/);
    const normalized = after.replaceAll('\r\n', '\n');
    const sections = imageTextSections(normalized, resolve);
    expect(sections.get(copy)).toMatchObject({ pending: true, recognition: 8, text: '' });
    expect(sections.get('other.png')?.text).toBe('OCR other.png');
    expect(sections.get('panel.png')?.text).toBe(scope === 'note' ? undefined : 'OCR panel.png');
    expect(withoutImageText(normalized)).toBe(text.replace('panel.png', 'panel%201.png')
      .replace(wiki, scope === 'note' ? '![[panel 1.png|240]]' : wiki));
  });
});
