import type { App, Command, Editor, MarkdownFileInfo, PluginManifest } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import EditableScreenshots from '../src/main';

// Register the actual command callbacks without starting the OCR worker or watching a window.
vi.mock('../src/ocr/indexer', () => ({ ImageTextIndexer: class {} }));
vi.mock('../src/editButton', () => ({ EditButton: class {} }));
vi.mock('obsidian', () => ({
  getLanguage: () => 'en',
  getLinkpath: (path: string) => path,
  Modal: class {},
  FuzzySuggestModal: class {},
  PluginSettingTab: class {},
  Plugin: class {
    constructor(readonly app: App) {}
    async loadData() { return {}; }
    addSettingTab() {}
    registerMarkdownPostProcessor() {}
    registerDomEvent() {}
    registerEvent() {}
    addCommand(command: Command) { return command; }
  },
}));

async function setup() {
  const files = new Set(['a.png', 'b.webp', '_originals/b.frames/sequence.json', '_originals/a.png']);
  const file = (path: string) => files.has(path) ? { path } : null;
  const doc = { body: { classList: { toggle() {} } }, defaultView: {} };
  const app = {
    loadLocalStorage: () => null,
    vault: { on() {}, getFileByPath: file },
    metadataCache: { on() {}, getFirstLinkpathDest: file },
    workspace: { on() {}, onLayoutReady() {}, containerEl: { doc } },
  } as unknown as App;
  const plugin = new EditableScreenshots(app, {} as PluginManifest);
  const commands = vi.spyOn(plugin, 'addCommand');
  const open = vi.spyOn(plugin, 'editScreenshot').mockImplementation(() => {});
  await plugin.onload();
  const registered = new Map(commands.mock.calls.map(([command]) => [command.id, command]));
  const run = (id: string, line: string, checking: boolean) => {
    const editor = {
      getCursor: () => ({ line: 0, ch: line.length }), getValue: () => line, getLine: () => line,
    } as unknown as Editor;
    return registered.get(id)!.editorCheckCallback!(checking, editor, { file: { path: 'Guide.md' } } as MarkdownFileInfo);
  };
  return { registered, open, run };
}

describe('Screenshot commands at the cursor', () => {
  it('offers the guide preview only for embedded screenshots and leaves the image editor closed when checking', async () => {
    const { open, run } = await setup();
    const id = 'use-documentation-template';
    expect(run(id, 'No image', true)).toBe(false);
    expect(run(id, '![[missing.png]]', true)).toBe(false);
    expect(run(id, '![[a.png|220]]', true)).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it('checks availability without opening the editor and passes the selected occurrence to each workflow', async () => {
    const { registered, open, run } = await setup();
    expect(registered.has('review-screenshots-in-note')).toBe(true);
    const line = '![[a.png]] ![[a.png]]';
    for (const [command, initialAction] of [
      ['edit-screenshot', undefined], ['replace-screenshot', 'replace'], ['add-frame-to-screenshot', 'frame'],
      ['write-screenshot-instructions', 'instructions'], ['write-screenshot-caption', 'caption'],
      ['extract-screenshot-text', 'extract'],
    ] as const) {
      expect(registered.get(command)?.hotkeys).toBeUndefined();
      expect(run(command, 'Just text', true)).toBe(false);
      expect(run(command, '![[missing.png]]', false)).toBe(false);
      expect(run(command, '![[_originals/a.png]]', true)).toBe(false);
      expect(run(command, line, true)).toBe(true);
      expect(open).not.toHaveBeenCalled();
      expect(run(command, line, false)).toBe(true);
      expect(open).toHaveBeenCalledOnce();
      expect(open.mock.calls[0]).toMatchObject([
        { path: 'a.png' }, { note: 'Guide.md', selected: { ch: 11 } }, { initialAction },
      ]);
      open.mockClear();
    }
  });

  it('offers editing and adding a Frame on a sequence while keeping replacement unavailable', async () => {
    const { open, run } = await setup();
    expect(run('replace-screenshot', '![[b.webp]]', true)).toBe(false);
    expect(run('replace-screenshot', '![[b.webp]]', false)).toBe(false);
    expect(run('edit-screenshot', '![[b.webp]]', true)).toBe(true);
    expect(run('add-frame-to-screenshot', '![[b.webp]]', true)).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });
});
