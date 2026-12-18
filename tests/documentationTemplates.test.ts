import { describe, expect, it, vi } from 'vitest';
import { captionMarkdown, CaptionDestinationChanged, prepareCaption, validCaption } from '../src/caption';
import { expandTemplate, fieldsIn, guideCaption, readTemplates, templateFields } from '../src/documentationTemplates';
import { Embeds } from '../src/embeds';
import { stringsFor } from '../src/i18n';
import { imageTextSections, withImageText, withoutImageText } from '../src/imageText';
import { MemoryNotes } from './support/memoryNotes';

vi.mock('obsidian', () => ({}));

const image = '![[server.png|360]]';
const note = 'Install.md';
const path = 'server.png';
const layout = '## {{title}}\n\n{{screenshot}}\n\n### Steps\n{{instructions}}\n\n### Error\n{{recognized_text}}';
const fields = { title: 'München', screenshot: image, instructions: '- **4.** Save\n- **6.** Close' };

describe('Documentation templates', () => {
  it.each(['en', 'de'])('offers three distinct %s examples and skips empty sections including their headings', (language) => {
    const examples = stringsFor(language).templateExamples;
    expect(examples.map(({ name }) => name)).toEqual(language === 'en'
      ? ['Installation', 'Configuration', 'Troubleshooting'] : ['Installation', 'Konfiguration', 'Fehlerbehebung']);
    for (const { markdown } of examples) {
      expect(fieldsIn(markdown)).toEqual(new Set(templateFields));
      expect(expandTemplate(markdown, {})).toBe('');
      expect(expandTemplate(markdown, { ...fields, instructions: ' \t' })).toBe('## München\n\n' + image);
    }
    expect(new Set(examples.map(({ markdown }) => expandTemplate(markdown, fields))).size).toBe(3);
  });

  it('substitutes all occurrences exactly once without interpreting punctuation, line breaks or other placeholders', () => {
    const title = "$& $1 $$ $` $' {{instructions}}";
    const recognized_text = 'C:\\Apps\\Öl & <x> | `test`\r\n\r\n{{title}}';
    expect(expandTemplate('{{ title }} / {{title}} / {{verification}}end\r\n\r\n{{recognized_text}}\n\n{{custom}}', {
      ...fields, title, recognized_text,
    })).toBe(title + ' / ' + title + ' / end\n\n' + recognized_text.replaceAll('\r', '') + '\n\n{{custom}}');
    expect(expandTemplate('{{expected_result}}\n{{verification}}', { expected_result: 'A|B', verification: '[x]' }))
      .toBe('A|B\n[x]');
  });

  it('keeps only named layouts from the vault, without hidden preview values or duplicate names', () => {
    expect(readTemplates(undefined)).toEqual([]);
    expect(readTemplates([null, {}, 1, { name: ' ', markdown: 'x' }, { name: 'Blank', markdown: ' ' },
      { name: ' Team ', markdown: layout, recognized_text: 'private' }, { name: 'TEAM', markdown: 'other' },
      { name: 'Broken', markdown: 42 }])).toEqual([{ name: 'Team', markdown: layout }]);
  });

  it.each(['\n', '\r\n'])('wraps one embed and leaves the generated section attached through reindexing (%j)', async (nl) => {
    const resolve = (link: string) => link;
    const source = ['Before', '> 1. ' + image, 'After', image].join(nl);
    const ocr = { fingerprint: 'abc', languages: 'eng', recognition: 7, areas: '', text: 'Original OCR' };
    const before = withImageText(source, resolve, () => ocr);
    const notes = new MemoryNotes().file(path).note(note, before);
    const { target } = new Embeds(notes, () => true).atCursor(note, before, { line: 1, ch: 5 })!;
    const caption = guideCaption(layout, { ...fields, screenshot: '![[server.png|600]]', recognized_text: 'My correction' }, image, '>    ');
    const process = vi.spyOn(notes, 'process');
    const insert = await prepareCaption(notes, target, path, caption);
    expect(process).not.toHaveBeenCalled();
    await insert(path);
    expect(process).toHaveBeenCalledOnce();
    const result = notes.text(note);
    const expected = ['Before', '> 1. ## München', '>', '>    ![[server.png|600]]', '>', '>    ### Steps',
      '>    - **4.** Save', '>    - **6.** Close', '>', '>    ### Error', '>    My correction', '>    ', 'After', image].join(nl);
    expect(withoutImageText(result)).toBe(expected);
    expect(result.split(nl)[notes.cursor!.line]).toBe('>    ');
    expect(imageTextSections(result, resolve).get(path)).toEqual(ocr);
    const revised = result.replace('My correction', 'Edited by hand');
    const indexed = withImageText(revised, resolve, () => ({ ...ocr, text: 'New OCR' }));
    expect(withoutImageText(indexed)).toBe(expected.replace('My correction', 'Edited by hand'));
  });

  it('appends a guide without a screenshot under just the selected repeat and rejects moved targets', async () => {
    const source = [image, 'First', image, 'Last'].join('\n');
    const notes = new MemoryNotes().file(path).note(note, source);
    const { target } = new Embeds(notes, () => true).atCursor(note, source, { line: 2, ch: 0 })!;
    const caption = guideCaption('## {{title}}\n\n{{instructions}}', fields, image, '');
    const insert = await prepareCaption(notes, target, path, caption);
    notes.note(note, image);
    await expect(insert(path)).rejects.toThrow(CaptionDestinationChanged);
    expect(notes.text(note)).toBe(image);
    notes.note(note, source);
    await insert(path);
    expect(notes.text(note)).toBe([image, 'First', image, '', captionMarkdown(caption), '', 'Last'].join('\n'));
  });

  it('prevents expanded Markdown from becoming a removable Image text section', () => {
    expect(validCaption(guideCaption(layout, { ...fields, recognized_text: '> [!image-text]- Image text' }, image, ''))).toBe(false);
    expect(validCaption(guideCaption('{{instructions}}', { instructions: '[!image-text]' }, image, '> '))).toBe(false);
  });

  it('leaves surrounding words with the image while continuing the numbered list', async () => {
    const source = '1. Before ' + image + ' after.';
    const notes = new MemoryNotes().file(path).note(note, source);
    const { target } = new Embeds(notes, () => true).atCursor(note, source, { line: 0, ch: 12 })!;
    const caption = guideCaption('## {{title}}\n\n{{screenshot}}', fields, image, '   ');
    await (await prepareCaption(notes, target, path, caption))(path);
    expect(notes.text(note)).toBe(['1. ## München', '', '   Before ' + image + ' after.', '   '].join('\n'));
  });
});
