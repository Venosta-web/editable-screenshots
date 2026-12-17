import { describe, expect, it, vi } from 'vitest';
import type { EditorTransaction } from 'obsidian';
import { draftScreenshot, PasteDestinationChanged, takePastedImage } from '../src/draft';
import { CaptionDestinationChanged } from '../src/caption';
import { guideCaption } from '../src/documentationTemplates';
import { EditSession } from '../src/editSession';
import { defaultLineStyle } from '../src/lineStyle';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { fakeImage, FakeRenderer } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';

const original = '# Adapter\nreplace me\nKeep this text.';
const name = 'Server – Adapter';
const attachment = `Images/${name}.png`;

const paste = (...files: Blob[]) => ({
  defaultPrevented: false, clipboardData: { files }, preventDefault: vi.fn(), stopPropagation: vi.fn(),
});

describe('pasting into a note', () => {
  const png = new Blob([], { type: 'image/png' });
  const text = new Blob([], { type: 'text/plain' });

  it('only takes a single supported image when automatic editing is enabled', () => {
    const ordinary = paste(png);
    expect(takePastedImage(ordinary, 'ordinary')).toBeNull();
    expect(ordinary.preventDefault).not.toHaveBeenCalled();
    for (const event of [paste(), paste(text), paste(png, png), { ...paste(png), defaultPrevented: true }]) {
      expect(takePastedImage(event, 'draft')).toBeNull();
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    const event = paste(png);
    expect(takePastedImage(event, 'draft')).toEqual({ blob: png, extension: 'png' });
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });
});

async function setup(title: string | null = 'Server', prefix = '') {
  const storage = new MemoryStorage();
  const operations: string[] = [];
  storage.failOnce((op) => { operations.push(op); return false; });
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'secure', stepFallback: defaultStepStyle, legacyLineColour: defaultLineStyle.colour,
  }));
  const note = {
    current: true, text: original.replace('replace me', prefix + 'replace me'),
    from: { line: 1, ch: prefix.length }, to: { line: 1, ch: prefix.length + 10 },
  };
  const transaction = vi.fn((tx: EditorTransaction) => {
    const change = tx.changes![0]!;
    expect(change.from).toEqual({ line: 1, ch: prefix.length });
    expect(change.to).toEqual({ line: 1, ch: prefix.length + 10 });
    note.text = note.text.replace('replace me', change.text);
    note.from = note.to = tx.selection!.from;
  });
  const target = {
    editor: {
      getValue: () => note.text,
      getCursor: (side?: string) => side === 'to' ? note.to : note.from,
      transaction,
    },
    current: () => note.current,
    availablePath: vi.fn(async (file: string) => `Images/${file}`),
    ensureFolder: async (folder: string) => { if (!storage.folders.has(folder)) await storage.mkdir(folder); },
    link: vi.fn((path: string) => `[[${path}]]`),
  };
  const blob = new Blob([fakeImage('one')], { type: 'image/png' });
  const draft = draftScreenshot(blob, 'png', title, store, target);
  const session = new EditSession(await draft.load(), (shot) => store.copyOf(shot));
  const save = () => draft.save(session.edited());
  return { store, storage, operations, draft, session, save, target, note, transaction };
}

describe('a pasted Draft screenshot', () => {
  it('uses the final attachment link exactly once in a guide, including after a name collision', async () => {
    const { draft, session, storage, note, transaction } = await setup('Server', '> 1. ');
    storage.put(attachment, fakeImage('existing'));
    const screenshot = `![[${draft.name}]]`;
    const caption = guideCaption('## {{title}}\n\n{{screenshot}}\n\n{{instructions}}',
      { screenshot, title: 'Network', instructions: 'Save' }, screenshot, draft.captionPrefix());
    await draft.save(session.edited(), caption);
    expect(note.text).toBe(`# Adapter\n> 1. ## Network\n>\n>    ![[Images/${name} 1.png]]\n>\n>    Save\n>    \nKeep this text.`);
    expect(note.from).toEqual({ line: 6, ch: 5 });
    expect(transaction).toHaveBeenCalledOnce();
  });

  it('can be edited and discarded without even looking up an attachment path or writing to the vault', async () => {
    const { operations, session, target, note, transaction } = await setup();
    session.frame.state.crop = { x: 2, y: 1, w: 12, h: 8 };
    session.dispose();
    expect(target.availablePath).not.toHaveBeenCalled();
    expect(operations).toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
    expect(note.text).toBe(original);
  });

  it('saves an unmarked capture once, replacing only the original selection and leaving the cursor below', async () => {
    const { storage, draft, session, save, note, transaction } = await setup();
    expect(draft.draft).toBe(true);
    expect(session.dirty).toBe(false);
    await save();
    expect([...storage.files.keys()]).toEqual([attachment]);
    expect(storage.bytes(attachment)).toEqual(fakeImage('one'));
    expect(note.text).toBe(`# Adapter\n![[${attachment}]]\n\nKeep this text.`);
    expect(note.from).toEqual({ line: 2, ch: 0 });
    expect(note.to).toEqual(note.from);
    await expect(save()).rejects.toThrow(PasteDestinationChanged);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(storage.files.size).toBe(1);
  });

  it('inserts the embed and requested caption in a single transaction with an indented cursor', async () => {
    const { draft, session, note, transaction } = await setup('Server', '> 1. ');
    await draft.save(session.edited(), { prefix: draft.captionPrefix(), text: 'First\nSecond' });
    expect(note.text).toBe(`# Adapter\n> 1. ![[${attachment}]]\n>\n>    First\n>    Second\n>    \nKeep this text.`);
    expect(note.from).toEqual({ line: 5, ch: 5 });
    expect(transaction).toHaveBeenCalledOnce();
  });

  it('uses Obsidian’s Markdown link format even when the preview guessed the final filename', async () => {
    const { draft, session, target, note } = await setup();
    const screenshot = `![[${draft.name}]]`;
    const link = `![Adapter](${encodeURIComponent(draft.name)})`;
    target.link.mockReturnValue(link);
    await draft.save(session.edited(), guideCaption('{{screenshot}}\n\nCheck', { screenshot }, screenshot, ''));
    expect(note.text).toBe(`# Adapter\n${link}\n\nCheck\n\nKeep this text.`);
  });

  it('rejects a caption in a table before creating the attachment', async () => {
    const { draft, session, operations, transaction } = await setup('Server', '| ');
    await expect(draft.save(session.edited(), { prefix: '', text: 'Caption' })).rejects.toThrow(CaptionDestinationChanged);
    expect(operations).toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('honours the timestamp name, attachment folder and a link that already begins with !', async () => {
    const { save, target, draft, note } = await setup(null);
    target.link.mockImplementation(() => '![image](relative.png)');
    await save();
    expect(draft.name).toMatch(/^Pasted image \d{14}\.png$/);
    expect(target.availablePath).toHaveBeenCalledWith(draft.name);
    expect(target.link).toHaveBeenCalledWith(`Images/${draft.name}`);
    expect(note.text).toContain('\n![image](relative.png)\n');
  });

  it('resolves a name collision with a different extension’s marks and leaves the existing files intact', async () => {
    const { storage, save, note } = await setup();
    const marks = `Images/_originals/${name}.json`;
    storage.put(marks, 'existing');
    await save();
    expect(note.text).toContain(`![[Images/${name} 1.png]]`);
    expect(storage.text(marks)).toBe('existing');
  });

  it('takes a Canvas paste as a Frame and creates only the final WebP attachment on save', async () => {
    const { operations, session, store, storage, save, note } = await setup();
    const event = paste(new Blob([fakeImage('two')], { type: 'image/png' }));
    const { blob } = takePastedImage(event, 'frame')!;
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    session.insertFrames([await store.frameFromBytes(await blob.arrayBuffer(), blob.type)]);
    expect(operations).toEqual([]);
    await save();
    const path = `Images/${name}.webp`;
    expect(note.text).toContain(`![[${path}]]`);
    expect(storage.files.has(attachment)).toBe(false);
    expect((await store.load(path)).frames).toHaveLength(2);
  });

  it('rejects a changed note, changed selection or different editor before writing', async () => {
    const { operations, note, save, transaction } = await setup();
    note.text = 'Another user edited the note.';
    await expect(save()).rejects.toThrow(PasteDestinationChanged);
    note.text = original;
    note.to = { line: 1, ch: 4 };
    await expect(save()).rejects.toThrow(PasteDestinationChanged);
    note.to = { line: 1, ch: 10 };
    note.current = false;
    await expect(save()).rejects.toThrow(PasteDestinationChanged);
    expect(transaction).not.toHaveBeenCalled();
    expect(operations).toEqual([]);
  });

  it('rolls back a destination change during save and accepts later edits on retry', async () => {
    const { storage, store, note, save, session, transaction } = await setup();
    session.frame.state.crop = { x: 1, y: 1, w: 8, h: 9 };
    storage.failOnce((op) => {
      if (op === 'createScreenshot') note.text = 'A different note';
      return false;
    });
    await expect(save()).rejects.toThrow(PasteDestinationChanged);
    expect(storage.files.size).toBe(0);
    expect(note.text).toBe('A different note');
    storage.failOnce(() => false);
    note.text = original;
    session.frame.state.crop.w = 12;
    await save();
    expect((await store.load(attachment)).frames[0]!.state.crop?.w).toBe(12);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('retries a failed attachment creation without inserting a broken or duplicate embed', async () => {
    const { storage, note, transaction, save } = await setup();
    storage.failOnce((op) => op === 'createScreenshot');
    await expect(save()).rejects.toThrow('createScreenshot');
    expect(note.text).toBe(original);
    await save();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect([...storage.files.keys()]).toEqual([attachment]);
  });
});
