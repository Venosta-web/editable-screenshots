import { describe, expect, it, vi } from 'vitest';
import {
  captionMarkdown, CaptionDestinationChanged, draftCaptionPrefix, locateCaption, prepareCaption, validCaption,
} from '../src/caption';
import { Embeds } from '../src/embeds';
import { extractedMarkdown, extractFormats } from '../src/extractedMarkdown';
import { imageTextSections, replaceImageTextSection, withImageText, withoutImageText, type ImageText } from '../src/imageText';
import { MemoryNotes } from './support/memoryNotes';

const note = 'Guide.md', path = 'screen.png', wiki = '![[screen.png|320]]';
const resolve = (link: string) => link === path ? path : null;
const ocr: ImageText = { fingerprint: 'abc', languages: 'eng', recognition: 7, areas: '', text: 'Original OCR' };
const body = '**Server** – München\nCheck the gateway.';

function setup(text: string, line = 0) {
  const notes = new MemoryNotes().file(path).note(note, text);
  const links = new Embeds(notes, () => true);
  const { target } = links.atCursor(note, text, { line, ch: 0 })!;
  const prepare = (prefix = '', caption = body) => prepareCaption(notes, target, path, { prefix, text: caption });
  return { notes, target, prepare };
}

describe('Caption insertion', () => {
  it.each([
    ['', '', ''], ['  - ', '    ', ''], ['> ', '> ', '>'], ['> 12. ', '>     ', '>'],
    ['> > * ', '> >   ', '> >'], ['- > ', '  > ', '  >'], ['\t', '\t', ''],
  ])('continues the container %j and places the cursor beneath multiline prose', async (start, prefix, blank) => {
    const text = start + wiki + '\nKeep me.';
    const { notes, target, prepare } = setup(text);
    expect(locateCaption(text, target, path, resolve).prefix).toBe(prefix);
    const caption = { prefix, text: 'First\n\nSecond' };
    const preview = [prefix + 'First', blank, prefix + 'Second'].join('\n');
    expect(captionMarkdown(caption)).toBe(preview);
    const insert = await prepare(prefix, caption.text);
    expect(notes.text(note)).toBe(text);
    await insert(path);
    expect(notes.text(note)).toBe([start + wiki, blank, preview, prefix, 'Keep me.'].join('\n'));
    expect(notes.cursor).toEqual({ line: 5, ch: prefix.length });
  });

  it.each(['\n', '\r\n'])('preserves authored prose across pending, reindexed, changed and removed OCR with %j', async (nl) => {
    const original = ['# Settings', '> 1. ' + wiki, '>     Existing instructions', 'Text below'].join(nl);
    for (const section of [ocr, { ...ocr, pending: true as const }, null]) {
      const before = withImageText(original, resolve, () => section);
      const { notes, prepare } = setup(before, 1);
      const insert = await prepare('>    ');
      await insert(path);
      const edited = notes.text(note).replace('München', 'Berlin');
      const plain = ['# Settings', '> 1. ' + wiki, '>', '>    **Server** – Berlin', '>    Check the gateway.',
        '>    ', '>     Existing instructions', 'Text below'].join(nl);
      expect(withoutImageText(edited)).toBe(plain);
      expect(edited.split(nl)[notes.cursor!.line - 1]).toBe('>    Check the gateway.');
      expect(imageTextSections(edited, resolve).get(path)?.text).toBe(section?.pending ? '' : section?.text);
      const indexed = withImageText(edited, resolve, () => ({ ...ocr, text: 'New OCR' }));
      expect(withoutImageText(indexed)).toBe(plain);
      const changed = replaceImageTextSection(indexed, resolve, path, (entry) => ({ ...entry, pending: true }));
      expect(withoutImageText(changed)).toBe(plain);
      expect(replaceImageTextSection(changed, resolve, path, () => null)).toBe(plain);
    }
  });

  it.each(extractFormats)('inserts reviewed %s inside a quoted list item and preserves edits across reindexing', async (format) => {
    const original = ['> 1. ' + wiki, '> 2. Next item'].join('\r\n');
    const { notes, prepare } = setup(withImageText(original, resolve, () => ocr));
    const reviewed = '  Get-Item ``München``\n  \n> [!image-text]- example\n```\n  Done  ';
    const text = extractedMarkdown(reviewed, format, 'powershell');
    const insert = await prepare('>    ', text);
    await insert(path);
    const edited = notes.text(note).replace('München', 'Berlin');
    const expected = ['> 1. ' + wiki, '>', ...text.replace('München', 'Berlin').split('\n').map((line) => '>    ' + line),
      '>    ', '> 2. Next item'].join('\r\n');
    expect(withoutImageText(edited)).toBe(expected);
    const indexed = withImageText(edited, resolve, () => ({ ...ocr, text: 'Updated OCR' }));
    expect(imageTextSections(indexed, resolve).get(path)?.text).toBe('Updated OCR');
    expect(withoutImageText(indexed)).toBe(expected);
  });

  it('uses the selected repeat only, even when the image already has a caption', async () => {
    const text = [wiki, 'One', wiki, 'Two'].join('\n');
    const { notes, prepare } = setup(text, 2);
    await (await prepare())(path);
    expect(notes.text(note)).toBe([wiki, 'One', wiki, '', body, '', 'Two'].join('\n'));
  });

  it('rejects ambiguous targets before writing and catches a change during the image save', async () => {
    const { notes, prepare } = setup(wiki);
    const process = vi.spyOn(notes, 'process');
    const insert = await prepare();
    for (const updated of [
      wiki + ' ' + wiki, wiki + '\n' + wiki, wiki + ' ![[other.png]]', '| ' + wiki + ' |', 'See | ' + wiki,
      '~~~\n' + wiki + '\n~~~', '%%\n' + wiki + '\n%%', 'Deleted', '> ' + wiki,
      '> [!image-text]- Image text\n> ' + wiki,
    ]) {
      notes.note(note, updated);
      await expect(prepare()).rejects.toThrow(CaptionDestinationChanged);
      expect(notes.text(note)).toBe(updated);
    }
    expect(process).not.toHaveBeenCalled();
    notes.note(note, wiki + '\n' + wiki);
    await expect(insert(path)).rejects.toThrow(CaptionDestinationChanged);
    expect(notes.text(note)).toBe(wiki + '\n' + wiki);
    expect(notes.cursor).toBeUndefined();
  });

  it('rechecks the destination after conversion to WebP and keeps unrelated typing', async () => {
    const { notes, prepare } = setup(wiki);
    const insert = await prepare();
    notes.file('screen.webp').note(note, '![Settings](screen.webp)\nOther changes');
    await insert('screen.webp');
    expect(notes.text(note)).toBe('![Settings](screen.webp)\n\n' + body + '\n\nOther changes');
  });

  it('keeps generated markers out of a caption, including inside a quote', () => {
    for (const text of ['', ' \t ', 'Line\n> [!image-text]- Image text', '<!-- image-text-pending: 7 screenshot: x -->']) {
      expect(validCaption({ prefix: '> ', text })).toBe(false);
    }
    expect(validCaption({ prefix: '> ', text: '[!image-text]- Image text' })).toBe(false);
    expect(validCaption({ prefix: '', text: 'Use `[!image-text]` to find callouts.' })).toBe(true);
  });

  it('checks a pasted draft at the actual selection and excludes fenced code and generated sections', () => {
    const at = { line: 1, ch: 5 };
    expect(draftCaptionPrefix('Intro\n> 1. old\nend', at, { line: 1, ch: 8 })).toBe('>    ');
    for (const text of ['~~~\n     \n~~~', '> [!image-text]\n>    \n', 'Intro\n|    |']) {
      expect(() => draftCaptionPrefix(text, at, at)).toThrow(CaptionDestinationChanged);
    }
  });
});
