import type { App, Modal, TFile } from 'obsidian';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScreenshotEditor, type EditorHost } from '../src/editor';
import { Embeds } from '../src/embeds';
import { guideItems, type GuideEdit } from '../src/guide';
import { GuideReview } from '../src/guideReview';
import { stringsFor } from '../src/i18n';
import { defaultLineStyle } from '../src/lineStyle';
import { emptyAnnotations } from '../src/marks';
import { defaultStepStyle } from '../src/stepStyle';
import type { Shot } from '../src/store/store';
import { MemoryNotes } from './support/memoryNotes';

// Exercise the real preview, editor, keyboard handlers and prompt callbacks with a small Obsidian stand-in.
const choices = new Map<string, () => void>();
const images: Control[] = [];
const pickReplacement = vi.fn();
vi.mock('../src/replacementPicker', () => ({
  ReplacementPicker: class {
    show = pickReplacement;
    close() {}
  },
}));
class Control extends EventTarget {
  ownerDocument = { defaultView: { requestAnimationFrame: () => 1, cancelAnimationFrame() {} } };
  dataset = {};
  src?: string;
  inert = false;
  disabled = false;
  createEl(tag: string, options?: { attr?: { src?: string } }) {
    const child = new Control();
    if (tag === 'img') {
      child.src = options?.attr?.src;
      images.push(child);
    }
    return child;
  }
  createDiv() { return new Control(); }
  createSpan() { return new Control(); }
  removeAttribute(name: string) { if (name === 'src') this.src = undefined; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  getContext() { return null; }
  contains() { return false; }
  matches() { return false; }
  setAttribute() {}
  setCssProps() {}
  setCssStyles() {}
  setText() {}
  toggleClass() {}
  addClass() {}
  toggle() {}
  hide() {}
  empty() {}
  focus() {}
}

vi.mock('obsidian', () => ({
  Platform: { isMacOS: false },
  getLanguage: () => 'en',
  setIcon() {},
  setTooltip() {},
  FuzzySuggestModal: class {},
  Notice: class {},
  Modal: class {
    modalEl = new Control();
    contentEl = new Control();
    titleEl = new Control();
    constructor(readonly app: App) {}
    onOpen() {}
    onClose() {}
    open() { choices.clear(); this.onOpen(); }
    close() { this.onClose(); }
  },
  Setting: class {
    label = '';
    buttonEl = new Control();
    setButtonText(label: string) { this.label = label; return this; }
    onClick(handler: () => void) { choices.set(this.label, handler); return this; }
    setCta() { return this; }
    setDestructive() { return this; }
    addButton(build: (button: unknown) => void) { build(this); return this; }
  },
}));

const t = stringsFor('en');
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function key(view: Modal, key: string, extra = {}) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ...extra });
  view.modalEl.dispatchEvent(event);
  await tick();
  return event.defaultPrevented;
}

async function setup() {
  vi.stubGlobal('window', { setTimeout: (callback: () => void) => callback() });
  const paths = Array.from({ length: 20 }, (_, i) => i % 4 === 0 ? 'repeat.png' : `image-${i}.png`);
  const note = 'Guide.md';
  const notes = new MemoryNotes().file(...paths).note(note, paths.map((path) => `![[${path}]]`).join('\n'));
  const embeds = new Embeds(notes, () => true);
  const app = { vault: {
    getFileByPath: (path: string) => ({ name: path, path }),
    getResourcePath: (file: TFile) => file.path,
  } } as unknown as App;
  const save = vi.fn<EditorHost['save']>().mockResolvedValue(undefined);
  const release = vi.fn();
  const closed = vi.fn();
  let editor: ScreenshotEditor;
  let shot: Shot;
  const edit = vi.fn((file: TFile, guide: GuideEdit) => {
    shot = { image: { width: 40, height: 30, close: release }, state: emptyAnnotations() } as unknown as Shot;
    editor = new ScreenshotEditor(app, {
      guide, name: file.name, draft: false, save, load: async () => ({
        frames: [shot], interval: 1000, still: { path: file.path, fingerprint: 'source', original: null, marks: null },
      }),
      noteImages: async () => [], replacementImages: () => [], noteFrame: async () => shot,
      frameFromBytes: async () => shot, copyFrame: (frame) => ({ ...frame }),
      setStepStyle: async () => {}, setLineStyle: async () => {},
      stepStyle: () => defaultStepStyle, lineStyle: () => defaultLineStyle, style: () => ({ font: 'sans-serif' }),
      pixelation: () => 'secure', textAreas: () => false, textAreasOnly: () => false, onClosed() {},
    });
    editor.open();
  });
  const review = new GuideReview(app, t, {
    name: note, edit, closed, read: async () => guideItems(embeds, note, notes.text(note)), isSequence: async () => false,
  });
  review.open();
  await tick();
  return {
    paths, notes, note, review, edit, closed, save, release, editor: () => editor,
    change: () => shot.state.marks.push({ type: 'step', x: 10, y: 10, ...defaultStepStyle }),
  };
}

afterEach(() => {
  images.length = 0;
  pickReplacement.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Keyboard guide review', () => {
  it('walks 20 occurrences, including repeats, and releases every preview without opening the editor on Skip', async () => {
    const { review, paths, notes, note, edit, save, closed } = await setup();
    const original = notes.text(note);
    await key(review, 'PageUp');
    expect(images).toHaveLength(1);
    await key(review, 'PageDown');
    await key(review, 'PageUp');
    for (const [index, path] of paths.entries()) {
      expect(images.filter((image) => image.src).map((image) => image.src)).toEqual([path]);
      await key(review, index % 2 ? 's' : 'PageDown');
    }
    expect(closed).toHaveBeenCalledOnce();
    expect(edit).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(notes.text(note)).toBe(original);
    expect(images.every((image) => !image.src)).toBe(true);
  });

  it('keeps unsaved changes on a failed Save & next and releases the bitmap only after a successful retry', async () => {
    const { review, change, editor, edit, save, paths, release } = await setup();
    for (let i = 0; i < 4; i++) await key(review, 'PageDown');
    await key(review, 'e');
    expect(edit.mock.calls[0]![1].item.target.selected.line).toBe(4);
    expect(images.at(-1)?.src).toBeUndefined();
    change();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    save.mockRejectedValueOnce(new Error('Write failed'));
    await key(editor(), 'Enter', { ctrlKey: true });
    expect(save).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    expect(review.contentEl.inert).toBe(true);
    expect(editor().contentEl.inert).toBe(false);
    await key(editor(), 'Enter', { ctrlKey: true });
    expect(save.mock.calls[1]![0].frames[0]!.state.marks).toHaveLength(1);
    expect(release).toHaveBeenCalledOnce();
    expect(images.at(-1)?.src).toBe(paths[5]);
    review.close();
  });

  it('offers Keep editing on navigation, never saves on Skip and follows Previous after an explicit save', async () => {
    const { review, editor, change, paths, release, save } = await setup();
    await key(review, 'e');
    change();
    await key(editor(), 'PageDown');
    choices.get(t.unsavedKeep)!();
    expect(release).not.toHaveBeenCalled();
    await key(editor(), 's');
    expect(choices.has(t.save)).toBe(false);
    choices.get(t.unsavedDiscard)!();
    await tick();
    expect(release).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    expect(images.at(-1)?.src).toBe(paths[1]);
    await key(review, 'e');
    change();
    await key(editor(), 'PageUp');
    choices.get(t.save)!();
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledTimes(2);
    expect(images.at(-1)?.src).toBe(paths[0]);
    review.close();
  });

  it('returns to the same embed on Save and finishes on Save & Next at the last embed', async () => {
    const { review, editor, change, paths, closed, release, save } = await setup();
    for (let i = 1; i < paths.length; i++) await key(review, 'PageDown');
    await key(review, 'e');
    change();
    await key(editor(), 's', { code: 'KeyS', ctrlKey: true });
    expect(images.at(-1)?.src).toBe(paths.at(-1));
    expect(closed).not.toHaveBeenCalled();
    await key(review, 'e');
    change();
    await key(editor(), 'Enter', { ctrlKey: true });
    expect(save).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(2);
    expect(closed).toHaveBeenCalledOnce();
    expect(images.every((image) => !image.src)).toBe(true);
  });

  it('refreshes changed targets before replacement and ignores modified, repeating and composing keys', async () => {
    const { review, notes, note, edit, editor } = await setup();
    expect(await key(review, 's', { ctrlKey: true })).toBe(false);
    expect(await key(review, 'e', { isComposing: true })).toBe(false);
    await key(review, 'r', { repeat: true });
    notes.note(note, 'New text\n' + notes.text(note));
    await key(review, 'r');
    expect(edit).not.toHaveBeenCalled();
    await key(review, 'r');
    expect(edit.mock.calls[0]![1]).toMatchObject({ replace: true, item: { target: { selected: { line: 1 } } } });
    expect(pickReplacement).toHaveBeenCalledOnce();
    editor().close();
    await tick();
    review.close();
  });
});
