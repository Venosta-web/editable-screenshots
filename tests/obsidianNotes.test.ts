import { MarkdownView, type App, type EditorTransaction } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { prepareCaption } from '../src/caption';
import { Embeds } from '../src/embeds';
import { ObsidianNotes } from '../src/obsidianNotes';

vi.mock('obsidian', () => ({ MarkdownView: class {}, getLinkpath: (path: string) => path }));

function setup(mode: 'source' | 'preview') {
  const file = { path: 'Guide.md' };
  const text = '- ![[screen.png]]\nExisting instructions';
  const editor = {
    getValue: () => text,
    transaction: vi.fn<(tx: EditorTransaction) => void>(),
    replaceRange: vi.fn(),
    offsetToPos: (offset: number) => {
      const lines = text.slice(0, offset).split('\n');
      return { line: lines.length - 1, ch: lines.at(-1)!.length };
    },
  };
  const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, { file, editor, getMode: () => mode });
  const vault = {
    getFileByPath: () => file,
    cachedRead: vi.fn(async () => text),
    process: vi.fn(async (_file: unknown, update: (value: string) => string) => update(text + '\nChanged on disk')),
  };
  const notes = new ObsidianNotes({
    workspace: { getActiveViewOfType: () => view, getLeavesOfType: () => [] }, vault,
    metadataCache: { getFirstLinkpathDest: (path: string) => ({ path }) },
  } as unknown as App);
  const { target } = new Embeds(notes, () => true).atCursor(file.path, text, { line: 0, ch: 3 })!;
  const save = async () => {
    const insert = await prepareCaption(notes, target, 'screen.png', { prefix: '  ', text: 'Use **DHCP**' });
    await insert('screen.png');
  };
  return { editor, vault, notes, save };
}

describe('Captions in Obsidian notes', () => {
  it('uses the live buffer and one undoable transaction for the insertion and cursor', async () => {
    const { editor, vault, save } = setup('source');
    await save();
    expect(vault.cachedRead).not.toHaveBeenCalled();
    expect(vault.process).not.toHaveBeenCalled();
    expect(editor.replaceRange).not.toHaveBeenCalled();
    expect(editor.transaction).toHaveBeenCalledExactlyOnceWith({
      changes: [{ from: { line: 1, ch: 0 }, to: { line: 1, ch: 0 }, text: '\n  Use **DHCP**\n  \n' }],
      selection: { from: { line: 3, ch: 2 } },
    });
  });

  it('uses the current vault contents in Reading view and never writes cursor data to Markdown', async () => {
    const { editor, vault, save } = setup('preview');
    await save();
    expect(vault.process).toHaveBeenCalledOnce();
    expect(await vault.process.mock.results[0]!.value).toBe('- ![[screen.png]]\n\n  Use **DHCP**\n  \nExisting instructions\nChanged on disk');
    expect(editor.transaction).not.toHaveBeenCalled();
  });

  it('leaves cursor placement to Obsidian for ordinary generated text updates', async () => {
    const { editor, notes } = setup('source');
    await notes.process('Guide.md', (value) => value.replace('Existing', 'New'));
    expect(editor.replaceRange).toHaveBeenCalledOnce();
    expect(editor.transaction).not.toHaveBeenCalled();
  });
});
