import type { App, Command, Editor, MarkdownFileInfo, PluginManifest } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { ExportModal } from '../src/exportModal';
import EditableScreenshots from '../src/main';

// Register the actual command callbacks without starting the OCR worker or watching a window.
vi.mock('../src/ocr/indexer', () => ({ ImageTextIndexer: class {} }));
vi.mock('../src/editButton', () => ({ EditButton: class {} }));
vi.mock('../src/exportModal', () => ({ ExportModal: vi.fn(class { open() {} }) }));
vi.mock('obsidian', () => ({
  getLanguage: () => 'en',
  getLinkpath: (path: string) => path,
  MarkdownView: class {},
  ItemView: class {},
  Modal: class {},
  FuzzySuggestModal: class {},
  PluginSettingTab: class {},
  Plugin: class {
    constructor(readonly app: App) {}
    async loadData() { return {}; }
    addSettingTab() {}
    registerView() {}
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
  const active = vi.fn<() => object | null>(() => null);
  const readBinary = vi.fn(async () => new ArrayBuffer(0));
  const app = {
    loadLocalStorage: () => null,
    vault: { on() {}, getFileByPath: file, readBinary },
    metadataCache: { on() {}, getFirstLinkpathDest: file },
    workspace: { on() {}, onLayoutReady() {}, containerEl: { doc }, getActiveViewOfType: active, setActiveLeaf() {} },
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
  return { registered, open, run, active, readBinary };
}

it('plans an export from the active editor and reads finished attachments only on demand', async () => {
  const { registered, active, readBinary } = await setup();
  const command = registered.get('export-documentation')!.checkCallback!;
  expect(command(true)).toBe(false);
  const getValue = vi.fn(() => 'Unsaved ![[a.png]] ![[_originals/a.png]] ![[gone.jpg]]');
  const editor = { getValue, setCursor: vi.fn(), scrollIntoView: vi.fn(), focus: vi.fn() };
  active.mockReturnValue({ file: { path: 'Guide.md' }, getMode: () => 'source', editor });
  expect(command(true)).toBe(true);
  expect(ExportModal).not.toHaveBeenCalled();
  expect(command(false)).toBe(true);
  expect(command(true)).toBe(false);
  const host = vi.mocked(ExportModal).mock.calls[0]![2];
  expect(host.mode).toBe('animated');
  const exportPlan = (await host.guide())();
  expect(exportPlan.markdown).toBe('Unsaved ![a.png](images/a.png) (Attachment excluded) (Missing attachment)');
  expect(exportPlan.images).toEqual([{ names: ['a.png'], source: 'a.png' }]);
  expect(readBinary).not.toHaveBeenCalled();
  await host.read(exportPlan.images[0]!.source);
  expect(readBinary).toHaveBeenCalledExactlyOnceWith({ path: 'a.png' });
  host.closed();
  const position = exportPlan.review.placeholders.get('gone.jpg')!;
  host.returnToGuide(position, { format: 'zip', layout: 'sheet' });
  expect(editor.setCursor).toHaveBeenCalledWith({ line: 0, ch: getValue().indexOf('![[gone.jpg]]') });
  expect(editor.focus).toHaveBeenCalledOnce();
  expect(command(true)).toBe(true);
  const print = registered.get('export-documentation-for-print')!.checkCallback!;
  expect(print(false)).toBe(true);
  expect(vi.mocked(ExportModal).mock.calls[1]![2].mode).toBe('stills');
});

it('resumes only a paused review of this note with the same command and reads live edits again', async () => {
  const { registered, active } = await setup();
  const file = { path: 'Guide.md' };
  const editor = { getValue: vi.fn(() => '![[gone.jpg]]') };
  const view = { file, editor, getMode: () => 'source' };
  active.mockReturnValue(view);
  const open = (id = 'export-documentation-for-print') => {
    const run = registered.get(id)!.checkCallback!;
    expect(run(true)).toBe(true);
    expect(run(false)).toBe(true);
    return vi.mocked(ExportModal).mock.lastCall![2];
  };
  const options = { format: 'zip', layout: 'sheet' } as const;
  const first = open();
  expect((await first.guide())().missing).toEqual(['gone.jpg']);
  first.closed();
  first.returnToGuide(undefined, options);
  for (const other of [{ path: 'Other.md' }, { path: file.path }]) {
    view.file = other;
    const separate = open();
    expect(separate.resume).toBeUndefined();
    separate.closed();
  }
  view.file = file;
  const regular = open('export-documentation');
  expect(regular.resume).toBeUndefined();
  regular.closed();
  editor.getValue.mockReturnValue('![[a.png]]');
  const resumed = open();
  expect(resumed.resume).toEqual(options);
  expect((await resumed.guide())().missing).toEqual([]);
  resumed.closed();
  expect(open().resume).toBeUndefined();
});

describe('Screenshot commands at the cursor', () => {
  it('can start a comparison at a blank line without opening or reading a source during command checks', async () => {
    const { run, open, readBinary } = await setup();
    expect(run('create-screenshot-comparison', '', true)).toBe(true);
    expect(readBinary).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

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
