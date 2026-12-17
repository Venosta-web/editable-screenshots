import type { App, FuzzySuggestModal, TFile } from 'obsidian';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stringsFor } from '../src/i18n';
import { ReplacementPicker } from '../src/replacementPicker';
import type { ReplacementFile } from '../src/replacement';
import { fakeImage } from './support/fakeRenderer';

// Capture the plugin's menu actions and picker callbacks without a desktop, vault or system clipboard.
const ui = vi.hoisted(() => ({
  actions: new Map<string, () => void>(),
  picker: null as FuzzySuggestModal<TFile> | null,
}));
vi.mock('obsidian', () => ({
  Menu: class {
    addItem(build: (item: unknown) => void) {
      let title = '';
      build({
        setTitle(value: string) { title = value; return this; },
        setIcon() { return this; },
        onClick(action: () => void) { ui.actions.set(title, action); },
      });
    }
    showAtPosition() {}
    hide() {}
  },
  FuzzySuggestModal: class {
    constructor(readonly app: App) {}
    setPlaceholder() {}
    open() { ui.picker = this as unknown as FuzzySuggestModal<TFile>; }
    close() { ui.picker = null; }
  },
}));

const t = stringsFor('en');
function setup() {
  const files = ['A/Panel.png', 'B/Panel.png'].map((path) => ({ name: 'Panel.png', path } as TFile));
  const readBinary = vi.fn(async () => fakeImage('selected').buffer);
  const vault = { readBinary, getFileByPath: (path: string) => files.find((file) => file.path === path) };
  const input = Object.assign(new EventTarget(), { files: [] as File[], click: vi.fn() });
  const button = {
    ownerDocument: { createEl: () => input },
    getBoundingClientRect: () => ({ left: 10, bottom: 20 }),
  } as unknown as HTMLButtonElement;
  const choose = vi.fn<(source: 'clipboard' | ReplacementFile) => void>();
  const images = vi.fn(() => [...files]);
  const picker = new ReplacementPicker({ vault } as unknown as App, t, images, choose);
  picker.show(button);
  return { picker, input, choose, images, files, readBinary };
}

beforeEach(() => {
  ui.actions.clear();
  ui.picker = null;
});

describe('Replacement source picker', () => {
  it('only asks for the clipboard when that source is chosen', () => {
    const { images, input, choose } = setup();
    expect(choose).not.toHaveBeenCalled();
    ui.actions.get(t.fromClipboard)!();
    expect(choose).toHaveBeenCalledWith('clipboard');
    expect(images).not.toHaveBeenCalled();
    expect(input.click).not.toHaveBeenCalled();
  });

  it('does nothing on cancellation from either picker', () => {
    const { input, choose, picker, readBinary } = setup();
    ui.actions.get(t.fromFile)!();
    input.dispatchEvent(new Event('cancel'));
    ui.actions.get(t.fromVault)!();
    ui.picker!.close();
    picker.close();
    expect(choose).not.toHaveBeenCalled();
    expect(readBinary).not.toHaveBeenCalled();
  });

  it('forwards a local file once without looking at the vault', () => {
    const { input, choose, images } = setup();
    ui.actions.get(t.fromFile)!();
    const file = new File([fakeImage('local')], 'local.webp');
    input.files.push(file);
    input.dispatchEvent(new Event('change'));
    expect(choose).toHaveBeenCalledExactlyOnceWith(file);
    expect(images).not.toHaveBeenCalled();
  });

  it('distinguishes duplicate names by path and reads only the chosen vault file', async () => {
    const { choose, readBinary, files } = setup();
    ui.actions.get(t.fromVault)!();
    const picker = ui.picker!;
    expect(picker.getItems().map((file) => picker.getItemText(file))).toEqual(['A/Panel.png', 'B/Panel.png']);
    expect(readBinary).not.toHaveBeenCalled();
    picker.onChooseItem(files[1]!, new Event('click') as MouseEvent);
    const selected = choose.mock.calls[0]![0] as ReplacementFile;
    expect(selected.vaultPath).toBe('B/Panel.png');
    await selected.arrayBuffer();
    expect(readBinary).toHaveBeenCalledExactlyOnceWith(files[1]);
    files.pop();
    await expect(selected.arrayBuffer()).rejects.toThrow();
    expect(readBinary).toHaveBeenCalledTimes(1);
  });
});
