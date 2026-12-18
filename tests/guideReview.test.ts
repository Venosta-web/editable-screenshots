import type { App, Modal, TFile } from 'obsidian';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScreenshotEditor, type EditorHost } from '../src/editor';
import { CaptionInsertFailed } from '../src/caption';
import type { AnnotationPreset } from '../src/annotationPresets';
import { EditorPreferences } from '../src/editorPreferences';
import { Embeds } from '../src/embeds';
import { guideItems, type GuideEdit } from '../src/guide';
import { GuideReview } from '../src/guideReview';
import { stringsFor } from '../src/i18n';
import { tools } from '../src/keys';
import { defaultLineStyle } from '../src/lineStyle';
import { MarkClipboard } from '../src/markClipboard';
import { emptyAnnotations, readAnnotations, serializeAnnotations, type Annotations, type Mark } from '../src/marks';
import { LanguageDataError } from '../src/ocr/languageStore';
import * as render from '../src/render';
import { defaultStepStyle } from '../src/stepStyle';
import type { Shot } from '../src/store/store';
import { MemoryNotes } from './support/memoryNotes';

// Exercise the real preview, editor, keyboard handlers and prompt callbacks with a small Obsidian stand-in.
const choices = new Map<string, () => void>();
const buttons = new Map<string, Control>();
let language = 'en';
let stage: Control;
let hint: Control;
let canvas: Control;
let reviewed: Control;
let presetName: Control;
let labelText: Control;
let caption: Control;
let captionPreview: Control;
let extracted: Control;
let extractStatus: Control;
let extractFormat: Control;
let extractLanguage: Control;
let extractPreview: Control;
let instructionFormat: Control;
let templatePicker: Control;
const stepFields = new Map<string, Control>();
let zoom: Control;
let dimming: Control;
let border: Control;
const presetChecks = new Map<string, Control>();
const images: Control[] = [];
const pickReplacement = vi.fn();
vi.mock('../src/drawLabel', () => ({
  labelSize: () => ({ width: 184, height: 54 }),
  drawLabel() {},
}));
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
  checked = false;
  value = '';
  selectedIndex = 0;
  tagName = '';
  isContentEditable = false;
  createEl(tag: string, options?: { text?: string; type?: string; value?: string; attr?: { src?: string; 'aria-label'?: string; role?: string; type?: string } }) {
    const child = new Control();
    const label = options?.attr?.['aria-label'] ?? options?.text;
    if (tag === 'button' && label) buttons.set(label, child);
    if (tag === 'input' && options?.attr?.type === 'checkbox') reviewed = child;
    if (tag === 'input' && options?.type === 'text') presetName = child;
    if (tag === 'select' && label === stringsFor(language).template) templatePicker = child;
    if (tag === 'input' && options?.type === 'range') {
      if (label === stringsFor(language).spotlightDimming) dimming = child;
      else zoom = child;
    }
    if (tag === 'input' && options?.type === 'color') border = child;
    if (tag === 'input' && options?.type === 'checkbox' && options.value) presetChecks.set(options.value, child);
    if (tag === 'select') {
      child.tagName = 'SELECT';
      if (label === stringsFor(language).instructionFormat) instructionFormat = child;
      if (label === stringsFor(language).extractInsertAs) extractFormat = child;
      if (label === stringsFor(language).extractLanguage) extractLanguage = child;
    }
    if (tag === 'textarea') {
      child.tagName = 'TEXTAREA';
      if (label === stringsFor(language).caption) caption = child;
      else if (label === stringsFor(language).extractResult) extracted = child;
      else if (label) stepFields.set(label, child);
      else labelText = child;
    }
    if (tag === 'canvas' && options?.attr?.role === 'img') {
      if (label === stringsFor(language).labelPreview) child.getContext = () => ({ scale() {} });
      else if (label !== stringsFor(language).magnifierPreview && label !== stringsFor(language).extractSelection) canvas = child;
    }
    if (tag === 'img') {
      child.src = options?.attr?.src;
      images.push(child);
    }
    return child;
  }
  createDiv(options?: { cls?: string }) {
    const child = new Control();
    if (options?.cls === 'editable-screenshots-stage') stage = child;
    if (options?.cls === 'editable-screenshots-status') hint = child;
    if (options?.cls === 'editable-screenshots-extract-status') extractStatus = child;
    if (options?.cls?.includes('editable-screenshots-extract-markdown')) extractPreview = child;
    if (options?.cls === 'editable-screenshots-caption-preview') captionPreview = child;
    if (options?.cls === 'editable-screenshots-instruction-steps') child.empty = () => stepFields.clear();
    if (options?.cls === 'editable-screenshots-preset-options') presetChecks.clear();
    return child;
  }
  appendChild() {}
  createSpan() { return new Control(); }
  removeAttribute(name: string) { if (name === 'src') this.src = undefined; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  getContext(): { scale(): void } | null { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, bottom: 480, width: 640, height: 480 }; }
  setPointerCapture() {}
  setSelectionRange() {}
  hasPointerCapture() { return false; }
  contains() { return false; }
  matches(selector: string) { return selector.split(', ').includes(this.tagName.toLowerCase()); }
  setAttribute() {}
  setCssProps() {}
  setCssStyles() {}
  setText(value: string) { this.value = value; }
  toggleClass() {}
  addClass() {}
  toggle() {}
  hide() {}
  empty() {}
  focus() {}
  scrollIntoView() {}
}

vi.mock('obsidian', () => ({
  Platform: { isMacOS: false },
  getLanguage: () => language,
  setIcon() {},
  setTooltip() {},
  FuzzySuggestModal: class {},
  Notice: class {},
  Menu: class {
    label = '';
    constructor() { choices.clear(); }
    addItem(build: (item: unknown) => void) { build(this); }
    addSeparator() {}
    setTitle(label: string) { this.label = label; return this; }
    setIcon() { return this; }
    setChecked() { return this; }
    setWarning() { return this; }
    onClick(handler: () => void) { choices.set(this.label, handler); return this; }
    showAtPosition() {}
    showAtMouseEvent() {}
  },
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
    setDesc() { return this; }
    setButtonText(label: string) { this.label = label; return this; }
    onClick(handler: () => void) { choices.set(this.label, handler); return this; }
    setCta() { return this; }
    setDisabled(disabled: boolean) { this.buttonEl.disabled = disabled; return this; }
    setDestructive() { return this; }
    addButton(build: (button: unknown) => void) { build(this); return this; }
  },
}));

const t = stringsFor('en');
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
async function key(view: Modal, key: string, extra = {}, target?: Control) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key, shiftKey: false, ...extra });
  if (target) Object.defineProperty(event, 'target', { value: target });
  view.modalEl.dispatchEvent(event);
  await tick();
  return event.defaultPrevented;
}

async function pasteImage(view: Modal, target: Control) {
  const event = new Event('paste', { cancelable: true });
  Object.defineProperty(event, 'target', { value: target });
  Object.assign(event, { clipboardData: { files: [new Blob(['frame'], { type: 'image/png' })] } });
  view.modalEl.dispatchEvent(event);
  await tick();
  return event.defaultPrevented;
}

function markEvents() {
  const entries = new Map<string, string>();
  const clipboardData = {
    files: [],
    setData: (type: string, value: string) => entries.set(type, value),
    getData: (type: string) => entries.get(type) ?? '',
  };
  return (view: Modal, action: 'copy' | 'paste', target = stage) => {
    const event = Object.assign(new Event(action, { cancelable: true }), { clipboardData });
    Object.defineProperty(event, 'target', { value: target });
    view.modalEl.dispatchEvent(event);
    return event.defaultPrevented;
  };
}

async function setup(textAreas = false, initialAction?: EditorHost['initialAction'], states = [emptyAnnotations()],
  markClipboard = new MarkClipboard(), instructionFormat?: EditorHost['instructionFormat'],
  overrides: Pick<EditorHost, 'caption' | 'templates' | 'usage'> = {}) {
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
  const prefix = vi.fn<() => string | Promise<string>>(() => '>   ');
  const extract = vi.fn<EditorHost['extract']>().mockResolvedValue('Extracted');
  const release = vi.fn();
  const closed = vi.fn();
  const preferences = new EditorPreferences({ loadLocalStorage: () => null, saveLocalStorage() {} });
  let presets: AnnotationPreset[] = [];
  let editor: ScreenshotEditor;
  let shot: Shot;
  const frameFromBytes = vi.fn<EditorHost['frameFromBytes']>(async () => ({ ...shot, state: emptyAnnotations() }));
  const edit = vi.fn((file: TFile, guide: GuideEdit) => {
    const frames = states.map((state) => ({
      image: { width: 640, height: 480, close: release }, state: structuredClone(state), stored: {},
    }) as unknown as Shot);
    shot = frames[0]!;
    editor = new ScreenshotEditor(app, {
      preferences, initialAction, markClipboard, instructionFormat,
      extract, sourcePath: file.path,
      caption: { note, prefix },
      presets: { list: () => presets, save: async (next) => { presets = next; } },
      guide, name: file.name, draft: false, save, load: async () => ({
        frames, interval: 1000,
        still: frames.length > 1 ? undefined : { path: file.path, fingerprint: 'source', original: null, marks: null },
      }),
      noteImages: async () => [], replacementImages: () => [], noteFrame: async () => shot,
      frameFromBytes, copyFrame: (frame) => ({ ...frame }),
      setStepStyle: async () => {}, setLineStyle: async () => {},
      stepStyle: () => defaultStepStyle, lineStyle: () => defaultLineStyle, style: () => ({ font: 'sans-serif' }),
      pixelation: () => 'secure', textAreas: () => textAreas, textAreasOnly: () => false, onClosed() {},
      ...overrides,
    });
    editor.open();
  });
  const review = new GuideReview(app, t, {
    name: note, edit, closed, read: async () => guideItems(embeds, note, notes.text(note)), isSequence: async () => false,
  });
  review.open();
  await tick();
  return {
    paths, notes, note, review, edit, closed, save, extract, prefix, release, preferences, frameFromBytes, editor: () => editor, presets: () => presets,
    change: () => shot.state.marks.push({ type: 'step', x: 10, y: 10, ...defaultStepStyle }),
  };
}

afterEach(() => {
  language = 'en';
  buttons.clear();
  stepFields.clear();
  presetChecks.clear();
  images.length = 0;
  pickReplacement.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Selecting marks in the editor', () => {
  const step = (x: number, y: number): Mark => ({ type: 'step', x, y, ...defaultStepStyle, fill: '#1971c2' });
  const arrow = (x: number, y: number): Mark => ({
    type: 'arrow', x1: x, y1: y, x2: x + 70, y2: y + 30, colour: '#2f9e44', size: 'large',
  });
  const middle: Mark = { type: 'redact', x: 200, y: 120, w: 60, h: 30, fill: '#010203' };
  const marks = [step(70, 50), middle, arrow(350, 220)];
  const state = (items: Mark[]): Annotations => ({ ...emptyAnnotations(), marks: items });
  function pointer(type: string, clientX: number, clientY: number, shiftKey = false) {
    canvas.dispatchEvent(Object.assign(new Event(type), { button: 0, clientX, clientY, shiftKey }));
  }
  const mod = (view: Modal, letter: string) => key(view, letter, { code: 'Key' + letter.toUpperCase(), ctrlKey: true }, stage);

  function more(label: string) {
    buttons.get(t.moreTools)!.click();
    choices.get(label)!();
  }

  function drawSelection() {
    pointer('pointerdown', 320, 160);
    pointer('pointermove', 60, 40);
    pointer('pointerup', 60, 40);
  }

  it('extracts with indexing off, preserving saved areas, native editing and the clipboard until Copy', async () => {
    const original = state([middle]);
    original.textAreas.push({ type: 'text', x: 1, y: 1, w: 30, h: 10 });
    const pixels = { width: 260, height: 120, data: new Uint8ClampedArray() } as ImageData;
    const renderArea = vi.spyOn(render, 'selectionPixels').mockReturnValue(pixels);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { editor, review, save, extract, notes, note, frameFromBytes } = await setup(false, undefined, [original]);
    const before = notes.text(note);
    await key(review, 'e');
    expect(await key(editor(), 'T', { ctrlKey: true, shiftKey: true, code: 'KeyT' }, stage)).toBe(true);
    expect(stage.dataset).toMatchObject({ tool: 'extract' });
    const copy = buttons.get(t.extractCopy)!;
    expect(copy.disabled).toBe(true);
    extract.mockResolvedValueOnce('> echo "Grusse"\n| sort');
    drawSelection();
    await tick();
    expect(renderArea.mock.calls[0]![4]).toMatchObject({ x: 60, y: 40, w: 260, h: 120 });
    expect(extract.mock.calls[0]![0]).toBe(pixels);
    expect(extracted.value).toBe('> echo "Grusse"\n| sort');
    expect(await key(editor(), 'Enter', {}, extracted)).toBe(false);
    expect(await key(editor(), 'z', { ctrlKey: true, code: 'KeyZ' }, extracted)).toBe(false);
    expect(await pasteImage(editor(), extracted)).toBe(false);
    expect(frameFromBytes).not.toHaveBeenCalled();
    const corrected = '  > echo "Grüße, München!"  \n| sort -u  ';
    extracted.value = corrected;
    extracted.dispatchEvent(new Event('input'));
    expect(writeText).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    copy.click();
    await tick();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(corrected);
    expect(extractStatus.value).toBe(t.extractCopied);
    expect(notes.text(note)).toBe(before);
    buttons.get(t.extractClose)!.click();
    expect(extracted.value).toBe('');
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state).toEqual(original);
    expect(save.mock.calls[0]!.slice(1)).toEqual([true, 'everywhere', undefined]);
    review.close();
  });

  it('styles, moves, undoes and reopens a corrected label without copying or inserting note text', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const original = emptyAnnotations();
    original.textAreas.push({ type: 'text', x: 50, y: 20, w: 230, h: 36 });
    const states = [original];
    const { editor, review, save, extract } = await setup(false, 'extract', states);
    await key(review, 'e');
    const useLabel = buttons.get(t.extractUseLabel)!;
    expect(useLabel.disabled).toBe(true);
    drawSelection();
    await tick();
    extracted.value = ' \t\n';
    extracted.dispatchEvent(new Event('input'));
    expect(useLabel.disabled).toBe(true);
    const corrected = '  Grüße aus München\n\t`ipconfig /all`  ';
    extracted.value = corrected;
    extracted.dispatchEvent(new Event('input'));
    extractFormat.value = 'quote';
    extractFormat.dispatchEvent(new Event('change'));
    await tick();
    useLabel.click();
    expect(labelText.value).toBe(corrected);
    labelText.value = 'Discard this draft';
    buttons.get(t.cancel)!.click();
    expect(extracted.value).toBe(corrected);
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    useLabel.click();
    expect(labelText.value).toBe(corrected);
    buttons.get(t.labelStyles.code)!.click();
    buttons.get(t.apply)!.click();
    expect(stage.dataset).toMatchObject({ tool: 'select' });
    expect(extracted.value).toBe('');
    expect(useLabel.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(await key(editor(), 'ArrowRight', {}, stage)).toBe(true);
    await mod(editor(), 'z');
    await mod(editor(), 'z');
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    expect(await key(editor(), 'Tab', {}, stage)).toBe(false);
    await mod(editor(), 'y');
    await mod(editor(), 'y');
    await mod(editor(), 's');
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), false, 'everywhere', undefined);
    expect(writeText).not.toHaveBeenCalled();
    const saved = save.mock.calls[0]![0].frames[0]!.state;
    expect(saved.textAreas).toEqual(original.textAreas);
    expect(saved.marks).toMatchObject([{
      type: 'label', text: corrected, style: 'code', monospace: true, x: 99, y: 176,
    }]);
    states[0] = readAnnotations(serializeAnnotations(saved), { width: 640, height: 480 });
    await key(review, 'e');
    buttons.get(t.extractClose)!.click();
    await key(editor(), 'Tab', {}, stage);
    expect(await key(editor(), 'F2', {}, stage)).toBe(true);
    expect(labelText.value).toBe(corrected);
    expect(extract).toHaveBeenCalledOnce();
    buttons.get(t.cancel)!.click();
    editor().dismiss();
    review.close();
  });

  it('places a label in a free margin on the selected Frame and keeps recognition areas intact', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const second = emptyAnnotations();
    second.margins = { left: 240, top: 0, right: 0, bottom: 0, fill: null };
    second.textAreas.push({ type: 'text', x: 200, y: 120, w: 340, h: 140 });
    const { editor, review, save } = await setup(true, 'extract', [emptyAnnotations(), second]);
    await key(review, 'e');
    buttons.get(t.frameLabel(2, 2))!.click();
    pointer('pointerdown', 360, 160);
    pointer('pointermove', 520, 230);
    pointer('pointerup', 520, 230);
    await tick();
    buttons.get(t.extractUseLabel)!.click();
    labelText.value = 'Updated in the label editor';
    buttons.get(t.apply)!.click();
    await mod(editor(), 's');
    const frames = save.mock.calls[0]![0].frames;
    expect(frames[0]!.state).toEqual(emptyAnnotations());
    expect(frames[1]!.state.textAreas).toEqual(second.textAreas);
    expect(frames[1]!.state.marks).toMatchObject([{
      type: 'label', margin: true, x: -212, text: 'Updated in the label editor',
    }]);
    review.close();
  });

  it('allows a label without an embedding note and discards the open draft on an outside edit', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, save, paths } = await setup(false, 'extract', undefined, undefined, undefined, { caption: undefined });
    await key(review, 'e');
    await key(editor(), ' ', {}, stage);
    const useLabel = buttons.get(t.extractUseLabel)!;
    useLabel.click();
    expect(labelText.value).toBe('Extracted');
    const apply = buttons.get(t.apply)!;
    editor().sourceChanged(paths[0]!);
    expect(extractStatus.value).toBe(t.extractChanged);
    expect(useLabel.disabled).toBe(true);
    apply.click();
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state).toEqual(emptyAnnotations());
    review.close();
  });

  it('previews corrections in context and inserts only the chosen Markdown on explicit save', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, save, prefix } = await setup(false, 'extract');
    await key(review, 'e');
    const insert = buttons.get(t.extractInsert)!;
    expect(extractFormat.disabled).toBe(true);
    drawSelection();
    await tick();
    expect(prefix).not.toHaveBeenCalled();
    expect(insert.disabled).toBe(true);
    extractFormat.value = 'inline';
    extractFormat.dispatchEvent(new Event('change'));
    await tick();
    expect(extractPreview.value).toBe('>   `Extracted`');
    extracted.value = '  Grüße  ';
    extracted.dispatchEvent(new Event('input'));
    expect(extractPreview.value).toBe('>   `   Grüße   `');
    extractFormat.value = 'quote';
    extractFormat.dispatchEvent(new Event('change'));
    expect(extractPreview.value).toBe('>   >   Grüße  ');
    extractFormat.value = 'block';
    extractFormat.dispatchEvent(new Event('change'));
    expect(extractPreview.value).toBe('>   ```\n>     Grüße  \n>   ```');
    expect(await key(editor(), 'Enter', {}, extractLanguage)).toBe(false);
    extractLanguage.value = 'powershell';
    extractLanguage.dispatchEvent(new Event('change'));
    extracted.value = '  Get-Item ```\n\tSort  ';
    extracted.dispatchEvent(new Event('input'));
    expect(extractPreview.value).toBe('>   ````powershell\n>     Get-Item ```\n>   \tSort  \n>   ````');
    expect(save).not.toHaveBeenCalled();
    insert.click();
    await tick();
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, 'everywhere', {
      prefix: '>   ', text: '````powershell\n  Get-Item ```\n\tSort  \n````',
    });
    review.close();
  });

  it('keeps plain Save and Cancel independent of the reviewed insertion', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, save, note, notes } = await setup(false, 'extract');
    const original = notes.text(note);
    for (const cancel of [true, false]) {
      await key(review, 'e');
      drawSelection();
      await tick();
      extractFormat.value = 'quote';
      extractFormat.dispatchEvent(new Event('change'));
      await tick();
      expect(buttons.get(t.extractInsert)!.disabled).toBe(false);
      if (cancel) buttons.get(t.cancel)!.click();
      else await mod(editor(), 's');
      await tick();
      expect(save).toHaveBeenCalledTimes(cancel ? 0 : 1);
      expect(notes.text(note)).toBe(original);
    }
    expect(save.mock.calls[0]![3]).toBeUndefined();
    review.close();
  });

  it('ignores a late destination and keeps Copy available when the note changes', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, prefix, save } = await setup(false, 'extract');
    await key(review, 'e');
    let finish!: (value: string) => void;
    prefix.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('Moved'));
    const insert = buttons.get(t.extractInsert)!;
    for (let i = 0; i < 2; i++) {
      drawSelection();
      await tick();
      expect(extractFormat.value).toBe('none');
      extractFormat.value = 'inline';
      extractFormat.dispatchEvent(new Event('change'));
      await tick();
      expect(insert.disabled).toBe(true);
    }
    finish('  ');
    await tick();
    expect(extractPreview.value).toBe(t.captionChanged);
    expect(buttons.get(t.extractCopy)!.disabled).toBe(false);
    insert.click();
    expect(save).not.toHaveBeenCalled();
    editor().dismiss();
    review.close();
  });

  it('discards late OCR and corrections when a new selection, Frame or mask replaces the source', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, extract, save } = await setup(false, 'extract', [emptyAnnotations(), emptyAnnotations()]);
    await key(review, 'e');
    const copy = buttons.get(t.extractCopy)!;
    const useLabel = buttons.get(t.extractUseLabel)!;
    let finish!: (value: string) => void;
    extract.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    drawSelection();
    expect(extractStatus.value).toBe(t.extractReading);
    drawSelection();
    await tick();
    expect(extract.mock.calls[0]![1].aborted).toBe(true);
    finish('Older result');
    await tick();
    expect(extracted.value).toBe('Extracted');
    expect(useLabel.disabled).toBe(false);
    buttons.get(t.frameLabel(2, 2))!.click();
    expect(extracted.value).toBe('');
    expect(useLabel.disabled).toBe(true);
    expect(copy.disabled).toBe(true);
    extract.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    drawSelection();
    more(t.toolRedact);
    drawSelection();
    finish('Hidden password');
    await tick();
    expect(extracted.value).toBe('');
    expect(useLabel.disabled).toBe(true);
    expect(copy.disabled).toBe(true);
    more(t.extractText);
    drawSelection();
    await tick();
    extracted.value = 'Corrected';
    extracted.dispatchEvent(new Event('input'));
    more(t.toolCrop);
    drawSelection();
    expect(extracted.value).toBe('');
    expect(useLabel.disabled).toBe(true);
    expect(copy.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    editor().dismiss();
    review.close();
  });

  it('explains unavailable language data, failed reads and clipboard errors without losing corrections', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, extract, save, paths } = await setup(false, 'extract');
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard busy'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await key(review, 'e');
    const copy = buttons.get(t.extractCopy)!;
    const retry = buttons.get(t.extractRetry)!;
    extract.mockRejectedValueOnce(new LanguageDataError('download', 'deu')).mockRejectedValueOnce(new Error('OCR failed'))
      .mockResolvedValueOnce('');
    await key(editor(), ' ', {}, stage);
    expect(extractStatus.value).toBe(t.languageDownloadFailed('Deutsch'));
    expect(copy.disabled).toBe(true);
    retry.click();
    await tick();
    expect(extractStatus.value).toBe(t.extractFailed);
    expect(extracted.value).toBe('');
    retry.click();
    await tick();
    expect(extractStatus.value).toBe(t.extractEmpty);
    expect(copy.disabled).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    extracted.value = 'Corrected';
    extracted.dispatchEvent(new Event('input'));
    copy.click();
    await tick();
    expect(extractStatus.value).toBe(t.extractCopyFailed);
    editor().sourceChanged('unrelated.png');
    expect(extracted.value).toBe('Corrected');
    editor().sourceChanged(paths[0]!);
    expect(extractStatus.value).toBe(t.extractChanged);
    expect(extracted.value).toBe('');
    expect(copy.disabled).toBe(true);
    drawSelection();
    expect(extract).toHaveBeenCalledTimes(3);
    expect(save).not.toHaveBeenCalled();
    editor().dismiss();
    review.close();
  });

  it('invalidates pending reads when the editor closes', async () => {
    vi.spyOn(render, 'selectionPixels').mockReturnValue({} as ImageData);
    const { editor, review, extract } = await setup(false, 'extract');
    await key(review, 'e');
    let reject!: (reason: Error) => void;
    extract.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    drawSelection();
    editor().dismiss();
    expect(extract.mock.calls[0]![1].aborted).toBe(true);
    reject(new Error('Late error'));
    await tick();
    expect(extractStatus.value).toBe(t.extractHint);
    expect(extracted.value).toBe('');
    review.close();
  });

  it('previews Markdown in Instructions and inserts only on request without an image change', async () => {
    const { editor, review, save, frameFromBytes } = await setup(false, 'instructions');
    await key(review, 'e');
    expect(buttons.get(t.insertCaption)!.disabled).toBe(true);
    caption.value = 'Gateway **A**\nMünchen';
    caption.dispatchEvent(new Event('input'));
    expect(captionPreview.value).toBe('>   Gateway **A**\n>   München');
    expect(await key(editor(), 'Enter', {}, caption)).toBe(false);
    expect(await key(editor(), 'Backspace', {}, caption)).toBe(false);
    expect(await key(editor(), 'z', { ctrlKey: true, code: 'KeyZ' }, caption)).toBe(false);
    expect(await pasteImage(editor(), caption)).toBe(false);
    expect(frameFromBytes).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    buttons.get(t.closeInstructions)!.click();
    expect(await key(editor(), 'I', { ctrlKey: true, shiftKey: true, code: 'KeyI' }, stage)).toBe(true);
    expect(caption.value).toBe('Gateway **A**\nMünchen');
    buttons.get(t.insertCaption)!.click();
    await tick();
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, 'everywhere', { prefix: '>   ', text: caption.value });
    review.close();
  });

  it('accepts descriptions during placement, keeps them on reordered steps and inserts one table', async () => {
    const { editor, review, save } = await setup(false, 'instructions', [state([step(70, 50)])], undefined, 'checklist');
    await key(review, 'e');
    expect(instructionFormat.value).toBe('checklist');
    const type = (label: string, value: string) => {
      const field = stepFields.get(label)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
      return field;
    };
    type(t.stepDescription(1), 'DNS');
    await mod(editor(), 'i');
    pointer('pointerdown', 280, 80);
    const second = type(t.stepDescription(2), 'Gateway');
    expect(captionPreview.value).toBe('>   - [ ] **1.** DNS\n>   - [ ] **2.** Gateway');
    expect(await key(editor(), 'Enter', {}, second)).toBe(false);
    expect(await key(editor(), 'z', { ctrlKey: true, code: 'KeyZ' }, second)).toBe(false);
    expect(await pasteImage(editor(), second)).toBe(false);
    more(t.stepList);
    const row = buttons.get(t.stepLabel(2))!;
    row.click();
    row.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowUp', altKey: true }));
    more(t.instructions);
    await tick();
    expect(stepFields.get(t.stepDescription(1))!.value).toBe('Gateway');
    await mod(editor(), 'z');
    expect(stepFields.get(t.stepDescription(1))!.value).toBe('DNS');
    instructionFormat.value = 'table';
    instructionFormat.dispatchEvent(new Event('change'));
    expect(stepFields.get(t.stepSetting(1))!.value).toBe('DNS');
    type(t.stepValue(1), 'A|B');
    caption.value = 'Network';
    caption.dispatchEvent(new Event('input'));
    const markdown = 'Network\n\n| Step | Setting | Expected value |\n| --- | --- | --- |\n| 1 | DNS | A\\|B |\n| 2 | Gateway |  |';
    expect(captionPreview.value).toBe('>   ' + markdown.replace('\n\n', '\n>\n>   ').replaceAll('\n|', '\n>   |'));
    const insert = buttons.get(t.insertCaption)!;
    expect(insert.value).toBe(t.insertInstructions);
    insert.click();
    await tick();
    expect(save.mock.calls[0]![3]).toEqual({ prefix: '>   ', text: markdown });
    expect(JSON.stringify(save.mock.calls[0]![0])).not.toContain('Gateway');
    await key(review, 'e');
    expect(instructionFormat.value).toBe('checklist');
    expect(stepFields.get(t.stepDescription(1))!.value).toBe('');
    buttons.get(t.cancel)!.click();
    review.close();
  });

  const templateSetup = () => setup(false, 'instructions', [state([step(70, 50)])], undefined, 'checklist', {
    caption: { note: 'Guide.md', prefix: () => '>   ', screenshot: '![[repeat.png|320]]', recognizedText: async () => 'Indexed text' },
    templates: [{ name: 'Team guide', markdown: '## {{title}}\n\n{{screenshot}}\n\n{{instructions}}\n\n{{recognized_text}}' }],
  });

  it('previews the current step draft, cancels without saving, then inserts a vault guide only once', async () => {
    const { review, save } = await templateSetup();
    await key(review, 'e');
    const type = (label: string, value: string) => {
      const field = stepFields.get(label)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    };
    type(t.stepDescription(1), 'Open');
    buttons.get(t.useTemplate)!.click();
    expect(stepFields.get(t.instructions)!.value).toBe('- [ ] **1.** Open');
    type(t.instructions, 'Temporary change');
    buttons.get(t.cancel)!.click();
    expect(save).not.toHaveBeenCalled();
    buttons.get(t.useTemplate)!.click();
    expect(stepFields.get(t.instructions)!.value).toBe('- [ ] **1.** Open');
    type(t.templateFields.title, 'Team $&');
    templatePicker.selectedIndex = t.templateExamples.length;
    templatePicker.dispatchEvent(new Event('change'));
    buttons.get(t.useRecognizedText)!.click();
    const submit = buttons.get(t.saveAndInsertGuide)!;
    expect(submit.disabled).toBe(true);
    await tick();
    expect(stepFields.get(t.templateFields.recognized_text)!.value).toBe('Indexed text');
    type(t.templateFields.recognized_text, '> [!image-text]- Reserved');
    expect(submit.disabled).toBe(true);
    type(t.templateFields.recognized_text, 'Reviewed');
    expect(captionPreview.value).toBe('>   ## Team $&\n>\n>   ![[repeat.png|320]]\n>\n>   - [ ] **1.** Open\n>\n>   Reviewed');
    submit.click();
    submit.click();
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![3]).toMatchObject({
      prefix: '>   ', text: '## Team $&\n\n![[repeat.png|320]]\n\n- [ ] **1.** Open\n\nReviewed',
      embed: { line: 2, original: '![[repeat.png|320]]' },
    });
    expect(JSON.stringify(save.mock.calls[0]![0])).not.toContain('Reviewed');
    review.close();
  });

  it('checks the instructions field even if the same word appears in the template title', async () => {
    const { review, save } = await templateSetup();
    await key(review, 'e');
    caption.value = 'repeat';
    caption.dispatchEvent(new Event('input'));
    buttons.get(t.useTemplate)!.click();
    const instructions = stepFields.get(t.instructions)!;
    instructions.value = 'Updated';
    instructions.dispatchEvent(new Event('input'));
    const submit = buttons.get(t.saveAndInsertGuide)!;
    submit.click();
    expect(save).not.toHaveBeenCalled();
    choices.get(t.unsavedKeep)!();
    await tick();
    expect(instructions.value).toBe('Updated');
    submit.click();
    choices.get(t.draftPreviewOnly)!();
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![3]?.text).toContain('Updated');
    review.close();
  });

  it('retains the editable guide after a failed insertion', async () => {
    const { review, editor, save } = await templateSetup();
    await key(review, 'e');
    buttons.get(t.useTemplate)!.click();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    save.mockRejectedValueOnce(new CaptionInsertFailed());
    const submit = buttons.get(t.saveAndInsertGuide)!;
    submit.click();
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(submit.disabled).toBe(false);
    const title = stepFields.get(t.templateFields.title)!;
    title.value = 'Corrected';
    title.dispatchEvent(new Event('input'));
    expect(captionPreview.value).toContain('## Corrected');
    editor().dismiss();
    review.close();
  });

  it('does not overwrite manual corrections typed while reading indexed text', async () => {
    const { review, editor, save } = await templateSetup();
    await key(review, 'e');
    buttons.get(t.useTemplate)!.click();
    buttons.get(t.useRecognizedText)!.click();
    const field = stepFields.get(t.templateFields.recognized_text)!;
    field.value = 'Corrected by hand';
    field.dispatchEvent(new Event('input'));
    await tick();
    expect(field.value).toBe('Corrected by hand');
    expect(captionPreview.value).toContain('Corrected by hand');
    expect(captionPreview.value).not.toContain('Indexed text');
    buttons.get(t.cancel)!.click();
    editor().dismiss();
    expect(save).not.toHaveBeenCalled();
    review.close();
  });

  it('opens the selected description with F2, even after starting in caption-only mode', async () => {
    const { editor, review, save } = await setup(false, 'caption', [state([step(70, 50)])]);
    await key(review, 'e');
    expect(instructionFormat.value).toBe('caption');
    buttons.get(t.closeInstructions)!.click();
    pointer('pointerdown', 70, 50);
    pointer('pointerup', 70, 50);
    const focus = vi.spyOn(Control.prototype, 'focus');
    expect(await key(editor(), 'F2', {}, stage)).toBe(true);
    const field = stepFields.get(t.stepDescription(1))!;
    expect(focus.mock.contexts.at(-1)).toBe(field);
    field.value = 'Apply changes';
    field.dispatchEvent(new Event('input'));
    expect(captionPreview.value).toBe('>   - **1.** Apply changes');
    await mod(editor(), 's');
    expect(save).not.toHaveBeenCalled();
    choices.get(t.insertInstructions)!();
    await tick();
    expect(save.mock.calls[0]![3]?.text).toBe('- **1.** Apply changes');
    review.close();
  });

  it('protects caption-only changes after switching panels, on Save, Cancel and Skip', async () => {
    const { editor, review, save } = await setup();
    await key(review, 'e');
    more(t.instructions);
    caption.value = 'Draft';
    caption.dispatchEvent(new Event('input'));
    await tick();
    expect(buttons.get(t.insertCaption)!.disabled).toBe(false);
    more(t.stepList);
    await mod(editor(), 's');
    expect(save).not.toHaveBeenCalled();
    choices.get(t.unsavedKeep)!();
    await tick();
    buttons.get(t.cancel)!.click();
    expect(choices.has(t.insertCaption)).toBe(true);
    choices.get(t.unsavedKeep)!();
    expect(caption.value).toBe('Draft');
    await key(editor(), 's', {}, stage);
    expect(choices.has(t.insertCaption)).toBe(false);
    choices.get(t.unsavedDiscard)!();
    await tick();
    expect(save).not.toHaveBeenCalled();
    expect(images.at(-1)?.src).toBe('image-1.png');
    review.close();
  });

  it('saves the image alone only on explicit choice and does not lose the draft on a failed write', async () => {
    const { editor, review, save, change, release } = await setup(false, 'instructions');
    await key(review, 'e');
    change();
    caption.value = '保持 🔒';
    caption.dispatchEvent(new Event('input'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    save.mockRejectedValueOnce(new Error('Read-only vault'));
    buttons.get(t.save)!.click();
    buttons.get(t.save)!.click();
    expect(save).not.toHaveBeenCalled();
    choices.get(t.saveImageOnly)!();
    await tick();
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), false, 'everywhere', undefined);
    expect(caption.value).toBe('保持 🔒');
    expect(release).not.toHaveBeenCalled();
    await key(editor(), 'Enter', { ctrlKey: true }, stage);
    choices.get(t.insertCaption)!();
    await tick();
    expect(save.mock.calls[1]![3]).toEqual({ text: '保持 🔒', prefix: '>   ' });
    expect(images.at(-1)?.src).toBe('image-1.png');
    review.close();
  });

  it('protects table values that the active format would omit and recomputes after switching back', async () => {
    const { review, save } = await setup(false, 'instructions', [state([step(70, 50)])], undefined, 'table');
    await key(review, 'e');
    const value = stepFields.get(t.stepValue(1))!;
    value.value = '192.0.2.1';
    value.dispatchEvent(new Event('input'));
    caption.value = 'Gateway';
    caption.dispatchEvent(new Event('input'));
    instructionFormat.value = 'caption';
    instructionFormat.dispatchEvent(new Event('change'));
    buttons.get(t.insertCaption)!.click();
    expect(save).not.toHaveBeenCalled();
    expect(choices.has(t.draftPreviewOnly)).toBe(true);
    choices.get(t.unsavedKeep)!();
    await tick();
    instructionFormat.value = 'table';
    instructionFormat.dispatchEvent(new Event('change'));
    buttons.get(t.insertCaption)!.click();
    await tick();
    expect(save.mock.calls[0]![3]?.text).toContain('192.0.2.1');
    review.close();
  });

  it('keeps a mixed draft through cancelled scope selection and inserts it once on retry', async () => {
    const selected = { link: 'repeat.png', original: '![[repeat.png]]', line: 0, ch: 0 };
    const notes = [{ note: 'Guide.md', occurrences: [selected, { ...selected, line: 4 }] }];
    const usage = () => ({ notes, total: 2, selected, ambiguous: false });
    const initial = state([step(70, 50), step(180, 50)]);
    const { editor, review, save, change } = await setup(false, 'instructions', [initial], undefined, undefined, { usage });
    await key(review, 'e');
    change();
    caption.value = 'Network';
    caption.dispatchEvent(new Event('input'));
    for (const number of [1, 2]) {
      const field = stepFields.get(t.stepDescription(number))!;
      field.value = number === 1 ? 'Check DNS' : 'Set gateway';
      field.dispatchEvent(new Event('input'));
    }
    buttons.get(t.closeInstructions)!.click();
    await mod(editor(), 's');
    choices.get(t.insertInstructions)!();
    await tick();
    choices.get(t.cancel)!();
    await tick();
    expect(save).not.toHaveBeenCalled();
    await mod(editor(), 's');
    choices.get(t.insertInstructions)!();
    await tick();
    choices.get(t.scopeOccurrence)!();
    await tick();
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), false, 'occurrence', {
      prefix: '>   ', text: 'Network\n\n- **1.** Check DNS\n- **2.** Set gateway',
    });
    expect(JSON.stringify(save.mock.calls[0]![0])).not.toContain('Check DNS');
    review.close();
  });

  it('prevents inserting text into a missing destination and allows an explicit discard without rewriting the image', async () => {
    const { editor, review, save, prefix, release } = await setup(false, 'instructions');
    prefix.mockRejectedValueOnce(new Error('Missing embed'));
    await key(review, 'e');
    caption.value = 'Recover this text';
    caption.dispatchEvent(new Event('input'));
    await mod(editor(), 's');
    expect(choices.has(t.insertCaption)).toBe(false);
    choices.get(t.unsavedKeep)!();
    await tick();
    expect(caption.value).toBe('Recover this text');
    await mod(editor(), 's');
    choices.get(t.discardDraft)!();
    await tick();
    expect(save).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    review.close();
  });

  it('needs explicit shared redaction approval even when opened without a selected embed', async () => {
    const usage = () => ({ notes: [{ note: 'Guide.md', occurrences: [] }], total: 2, selected: null, ambiguous: false });
    const { save, editor, review } = await setup(false, undefined, [emptyAnnotations()], undefined, undefined, { usage });
    await key(review, 'e');
    more(t.toolRedact);
    await key(editor(), ' ', {}, stage);
    more(t.toolSelect);
    await mod(editor(), 's');
    expect(save).not.toHaveBeenCalled();
    expect(choices.has(t.scopeOccurrence)).toBe(false);
    choices.get(t.cancel)!();
    await tick();
    expect(save).not.toHaveBeenCalled();
    await mod(editor(), 's');
    choices.get(t.redactEverywhere)!();
    await tick();
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), false, 'everywhere', undefined);
    review.close();
  });

  it('keeps the caption available to copy if the note changed while the screenshot was saving', async () => {
    const { editor, review, save, release } = await setup(false, 'instructions');
    await key(review, 'e');
    await key(editor(), ' ', {}, stage);
    caption.value = 'Keep this draft';
    caption.dispatchEvent(new Event('input'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    save.mockRejectedValueOnce(new CaptionInsertFailed());
    buttons.get(t.insertCaption)!.click();
    await tick();
    expect(save).toHaveBeenCalledOnce();
    expect(editor().contentEl.inert).toBe(false);
    expect(caption.value).toBe('Keep this draft');
    expect(release).not.toHaveBeenCalled();
    editor().dismiss();
    review.close();
  });

  it('keeps multiline editing separate from Canvas and guide shortcuts even when OCR is off', async () => {
    const { editor, review, save, frameFromBytes, presets } = await setup();
    await key(review, 'e');
    more(t.toolLabel);
    expect(await key(editor(), ' ', {}, stage)).toBe(true);
    expect(buttons.get(t.apply)!.disabled).toBe(true);
    labelText.value = 'Größe prüfen\nÄnderungen übernehmen';
    buttons.get(t.labelStyles.warning)!.click();
    expect(await key(editor(), 'Enter', {}, labelText)).toBe(false);
    expect(await key(editor(), 'Backspace', {}, labelText)).toBe(false);
    expect(await key(editor(), 'z', { ctrlKey: true, code: 'KeyZ' }, labelText)).toBe(false);
    expect(await pasteImage(editor(), labelText)).toBe(false);
    expect(frameFromBytes).not.toHaveBeenCalled();
    const apply = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Enter', ctrlKey: true });
    labelText.dispatchEvent(apply);
    expect(apply.defaultPrevented).toBe(true);
    expect(stage.dataset).toMatchObject({ tool: 'select' });
    expect(save).not.toHaveBeenCalled();
    expect(await key(editor(), 'F2', {}, stage)).toBe(true);
    expect(labelText.value).toBe('Größe prüfen\nÄnderungen übernehmen');
    labelText.value = 'Strg + S';
    buttons.get(t.labelStyles.shortcut)!.click();
    buttons.get(t.apply)!.click();
    await mod(editor(), 'z');
    more(t.savePreset);
    expect(presetChecks.get('label')?.checked).toBe(true);
    presetName.value = 'Hinweis';
    presetName.dispatchEvent(new Event('input'));
    buttons.get(t.save)!.click();
    await tick();
    await mod(editor(), 's');
    const saved = save.mock.calls[0]![0].frames[0]!.state;
    expect(saved.marks).toMatchObject([{ type: 'label', style: 'warning', text: 'Größe prüfen\nÄnderungen übernehmen' }]);
    expect(presets()[0]!.state.marks).toEqual(saved.marks);
    expect(saved.textAreas).toEqual([]);
    review.close();
  });

  it('draws a Magnifier, moves the source, edits its style and undoes a duplicate', async () => {
    const { editor, review, save } = await setup();
    await key(review, 'e');
    more(t.toolMagnifier);
    pointer('pointerdown', 70, 90);
    pointer('pointermove', 150, 130);
    pointer('pointerup', 150, 130);
    expect(stage.dataset).toMatchObject({ tool: 'select' });
    expect(await key(editor(), 'ArrowRight', { altKey: true }, stage)).toBe(true);
    expect(await key(editor(), 'F2', {}, stage)).toBe(true);
    expect(zoom.value).toBe('2');
    zoom.value = '3';
    border.value = '#167fab';
    expect(await key(editor(), 'Enter', {}, zoom)).toBe(false);
    expect(save).not.toHaveBeenCalled();
    buttons.get(t.apply)!.click();
    await mod(editor(), 'd');
    await mod(editor(), 'z');
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toMatchObject([{
      type: 'magnifier', source: { x: 71, y: 90, w: 80, h: 40 }, zoom: 3, colour: '#167fab', line: true,
    }]);
    review.close();
  });

  it('dims all Spotlight areas in one undo step and lets Select move or remove them individually', async () => {
    const { editor, review, save } = await setup();
    await key(review, 'e');
    more(t.toolSpotlight);
    const adjust = (level: number) => {
      dimming.value = String(level);
      dimming.dispatchEvent(new Event('input'));
    };
    expect(dimming.value).toBe('50');
    adjust(60);
    dimming.dispatchEvent(new Event('change'));
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    pointer('pointerdown', 60, 50);
    pointer('pointermove', 200, 125);
    pointer('pointerup', 200, 125);
    pointer('pointerdown', 150, 100);
    pointer('pointermove', 280, 180);
    pointer('pointerup', 280, 180);
    adjust(65);
    adjust(70);
    dimming.dispatchEvent(new Event('change'));
    await key(editor(), 'z', { ctrlKey: true, code: 'KeyZ' }, dimming);
    expect(dimming.value).toBe('60');
    await mod(editor(), 'y');
    expect(dimming.value).toBe('70');
    more(t.toolSelect);
    pointer('pointerdown', 90, 90);
    pointer('pointermove', 105, 80);
    pointer('pointerup', 105, 80);
    pointer('pointerdown', 240, 150);
    pointer('pointerup', 240, 150);
    await key(editor(), 'Delete', {}, stage);
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toEqual([
      { type: 'spotlight', x: 75, y: 40, w: 140, h: 75, intensity: 70 },
    ]);
    review.close();
  });

  it('places and resizes Spotlight from the keyboard and returns from Dimming without saving', async () => {
    const { editor, review, save } = await setup();
    await key(review, 'e');
    more(t.toolSpotlight);
    expect(await key(editor(), ' ', {}, stage)).toBe(true);
    expect(await key(editor(), 'ArrowRight', { altKey: true }, stage)).toBe(true);
    const focus = vi.spyOn(dimming, 'focus');
    expect(await key(editor(), 'F2', {}, stage)).toBe(true);
    expect(focus).toHaveBeenCalledOnce();
    expect(await key(editor(), 'ArrowRight', {}, dimming)).toBe(false);
    expect(await key(editor(), 'Enter', {}, dimming)).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toMatchObject([{ type: 'spotlight', w: 129, intensity: 50 }]);
    review.close();
  });

  it('saves selected components independently of the image, then applies a subset to another Frame', async () => {
    const source = state(marks);
    source.crop = { x: 15, y: 8, w: 580, h: 440 };
    source.textAreas = [{ type: 'text', x: 250, y: 80, w: 75, h: 30 }];
    const destination = state([step(100, 100)]);
    destination.crop = { x: 8, y: 12, w: 500, h: 400 };
    const { editor, review, save, presets, preferences } = await setup(true, undefined, [source, destination]);
    await key(review, 'e');
    more(t.savePreset);
    expect(buttons.get(t.save)!.disabled).toBe(true);
    presetName.value = '  Wizard  ';
    presetName.dispatchEvent(new Event('input'));
    presetChecks.get('arrow')!.checked = false;
    buttons.get(t.save)!.click();
    await tick();
    expect(save).not.toHaveBeenCalled();
    expect(preferences.lastRedactions).toBeUndefined();
    expect(presets()).toEqual([{
      name: 'Wizard', width: 640, height: 480,
      state: { ...source, version: 2, marks: [marks[0], middle] },
    }]);
    buttons.get(t.frameLabel(2, 2))!.click();
    more(t.applyPreset);
    expect(presetChecks.has('arrow')).toBe(false);
    presetChecks.get('step')!.checked = false;
    presetChecks.get('crop')!.checked = false;
    buttons.get(t.apply)!.click();
    await mod(editor(), 's');
    expect(save).not.toHaveBeenCalled();
    reviewed.checked = true;
    reviewed.dispatchEvent(new Event('change'));
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames.map((frame) => frame.state)).toEqual([
      source, { ...destination, marks: [...destination.marks, middle], textAreas: source.textAreas },
    ]);
    expect(preferences.lastCrop?.state.crop).toEqual(destination.crop);
    expect(preferences.lastRedactions?.state.marks).toEqual([middle]);
    review.close();
  });

  it('reuses the previous crop and masks separately and remembers them only on successful Save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const source = state([middle]);
    source.crop = { x: 15, y: 8, w: 580, h: 440 };
    const { editor, review, preferences, save } = await setup(false, undefined, [source]);
    await key(review, 'e');
    save.mockRejectedValueOnce(new Error('Write failed'));
    await mod(editor(), 's');
    expect(preferences.lastCrop).toBeUndefined();
    expect(preferences.lastRedactions).toBeUndefined();
    await mod(editor(), 's');
    await key(review, 'e');
    more(t.reuseCrop);
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    more(t.reuseRedactions);
    await mod(editor(), 's');
    expect(save).toHaveBeenCalledTimes(2);
    reviewed.checked = true;
    reviewed.dispatchEvent(new Event('change'));
    await mod(editor(), 's');
    expect(save.mock.calls[2]![0].frames[0]!.state).toEqual({ ...source, marks: [middle, middle] });
    review.close();
  });

  it('copies across editors and blocks Save until the pasted redactions have been checked in place', async () => {
    const clipboard = new MarkClipboard();
    const send = markEvents();
    const source = await setup(false, undefined, [state(marks)], clipboard);
    await key(source.review, 'e');
    expect(send(source.editor(), 'copy')).toBe(false);
    await mod(source.editor(), 'a');
    expect(send(source.editor(), 'copy')).toBe(true);
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    source.editor().close();
    await tick();
    source.review.close();
    expect(source.save).not.toHaveBeenCalled();

    const destination = state([step(25, 30)]);
    destination.crop = { x: 8, y: 12, w: 500, h: 400 };
    const { editor, review, save, frameFromBytes } = await setup(false, undefined, [destination], clipboard);
    await key(review, 'e');
    expect(send(editor(), 'paste')).toBe(true);
    expect(frameFromBytes).not.toHaveBeenCalled();
    await mod(editor(), 's');
    expect(save).not.toHaveBeenCalled();
    reviewed.checked = true;
    reviewed.dispatchEvent(new Event('change'));
    await mod(editor(), 'a');
    await key(editor(), 'ArrowRight', {}, stage);
    expect(reviewed.checked).toBe(false);
    await key(editor(), 'Enter', { ctrlKey: true }, stage);
    expect(save).not.toHaveBeenCalled();
    reviewed.checked = true;
    reviewed.dispatchEvent(new Event('change'));
    await mod(editor(), 's');
    const result = save.mock.calls[0]![0];
    expect(result.frames).toHaveLength(1);
    expect(result.replacement).toBeUndefined();
    expect(result.frames[0]!.state).toEqual({ ...destination, marks: [
      step(26, 30), step(79, 62), { ...middle, x: 209, y: 132 }, arrow(359, 232),
    ] });
    review.close();
  });

  it('pastes only into the active Frame, recovers an off-screen group and keeps image paste separate', async () => {
    const source = state([step(370, 130), arrow(410, 180)]);
    const destination = { ...emptyAnnotations(), crop: { x: 0, y: 0, w: 200, h: 240 } };
    const { editor, review, save, frameFromBytes } = await setup(false, undefined, [source, destination]);
    const send = markEvents();
    await key(review, 'e');
    await mod(editor(), 'a');
    expect(send(editor(), 'copy')).toBe(true);
    buttons.get(t.frameLabel(2, 2))!.click();
    expect(markEvents()(editor(), 'paste')).toBe(false);
    expect(send(editor(), 'paste')).toBe(true);
    await mod(editor(), 'z');
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    await mod(editor(), 'y');
    buttons.get(t.selectPasted)!.click();
    buttons.get(t.fitSelection)!.click();
    expect(await pasteImage(editor(), stage)).toBe(true);
    expect(frameFromBytes).toHaveBeenCalledOnce();
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames.map((frame) => frame.state)).toEqual([
      source, { ...destination, marks: [step(90, 130), arrow(130, 180)] }, emptyAnnotations(),
    ]);
    review.close();
  });

  it('moves a subset in reverse pick order, duplicates in drawing order and keeps the originals independent', async () => {
    const { review, editor, save } = await setup(false, undefined, [state(marks)]);
    await key(review, 'e');
    pointer('pointerdown', 350, 220);
    pointer('pointerup', 350, 220);
    pointer('pointerdown', 220, 130, true);
    pointer('pointerdown', 70, 50, true);
    pointer('pointerdown', 220, 130, true);
    expect(buttons.get(t.editStyle)!.disabled).toBe(true);
    pointer('pointerdown', 350, 220);
    pointer('pointermove', 360.4, 223.3);
    pointer('pointermove', 375.1, 237.8);
    pointer('pointerup', 375.1, 237.8);
    await mod(editor(), 'z');
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    await mod(editor(), 'y');
    pointer('pointerdown', 375, 238);
    pointer('pointerup', 375, 238);
    pointer('pointerdown', 95, 68, true);
    buttons.get(t.duplicateMarks)!.click();
    await key(editor(), 'ArrowRight', {}, stage);
    await key(editor(), 'ArrowDown', { shiftKey: true }, stage);
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toEqual([
      step(95, 68), middle, arrow(375, 238), step(112, 94), arrow(392, 264),
    ]);
    review.close();
  });

  it('undoes a keyboard move and a duplicate separately in the active Frame and leaves the other Frames intact', async () => {
    const frames = [state([step(10, 20)]), state(marks), state([arrow(120, 110)])];
    const { review, editor, save } = await setup(false, undefined, frames);
    await key(review, 'e');
    await mod(editor(), 'a');
    buttons.get(t.frameLabel(2, 3))!.click();
    expect(buttons.get(t.duplicateMarks)!.disabled).toBe(true);
    await key(editor(), 'Tab', {}, stage);
    await key(editor(), ' ', { shiftKey: true }, stage);
    await key(editor(), 'ArrowLeft', { altKey: true }, stage);
    await key(editor(), 'ArrowRight', {}, stage);
    await key(editor(), 'ArrowRight', { repeat: true }, stage);
    await key(editor(), 'ArrowUp', { shiftKey: true }, stage);
    await mod(editor(), 'd');
    await key(editor(), 'd', { ctrlKey: true, code: 'KeyD', repeat: true }, stage);
    buttons.get(t.frameLabel(3, 3))!.click();
    await mod(editor(), 'z');
    expect(buttons.get(t.undo)!.disabled).toBe(false);
    await mod(editor(), 'z');
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    await mod(editor(), 'y');
    await mod(editor(), 'y');
    expect(buttons.get(t.redo)!.disabled).toBe(true);
    await mod(editor(), 's');
    const saved = save.mock.calls[0]![0].frames.map((frame) => frame.state);
    expect(saved).toEqual([frames[0], state([
      step(72, 40), { ...middle, x: 202, y: 110 }, arrow(350, 220),
      step(88, 56), { ...middle, x: 218, y: 126 },
    ]), frames[2]]);
    review.close();
  });

  it('keeps the selection and history intact when movement is blocked at the edge', async () => {
    const edge = { ...middle, x: 580 };
    const { review, editor, save } = await setup(false, undefined, [state([step(70, 50), edge])]);
    await key(review, 'e');
    await mod(editor(), 'a');
    await key(editor(), 'ArrowRight', {}, stage);
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    pointer('pointerdown', 70, 50);
    pointer('pointermove', 100, 50);
    pointer('pointerup', 100, 50);
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    pointer('contextmenu', 70, 50);
    expect([...choices.keys()]).toEqual([t.copyMarks, t.duplicateMarks, t.deleteMark]);
    choices.get(t.duplicateMarks)!();
    expect(await key(editor(), 'F10', { shiftKey: true }, stage)).toBe(true);
    expect([...choices.keys()]).toEqual([t.copyMarks, t.duplicateMarks, t.deleteMark]);
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toEqual([
      step(70, 50), edge, step(54, 66), { ...edge, x: 564, y: 136 },
    ]);
    review.close();
  });

  it('moves a step past a hidden row and places one new step from the list with Space', async () => {
    const first = step(70, 50), hidden = step(500, 60), last = step(280, 80);
    const original = state([first, hidden, last]);
    original.crop = { x: 0, y: 0, w: 320, h: 240 };
    const { review, editor, save } = await setup(false, undefined, [original]);
    await key(review, 'e');
    buttons.get(t.moreTools)!.click();
    choices.get(t.stepList)!();
    expect(buttons.get(t.hiddenStepLabel(2))!.disabled).toBe(true);
    const row = buttons.get(t.stepLabel(3))!;
    row.click();
    row.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ArrowUp', altKey: true }));
    buttons.get(t.insertAfter)!.click();
    expect(await key(editor(), ' ', {}, stage)).toBe(true);
    expect(await key(editor(), ' ', {}, stage)).toBe(false);
    await mod(editor(), 'z');
    await mod(editor(), 'y');
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toEqual([
      last, hidden, { type: 'step', x: 160, y: 120, ...defaultStepStyle }, first,
    ]);
    review.close();
  });

  it('maps clicks and drags in the margins back to the Original and keeps cropped steps hidden', async () => {
    const original = state([step(32, 80), step(180, 90)]);
    original.crop = { x: 80, y: 40, w: 480, h: 400 };
    original.margins = { left: 120, top: 60, right: 40, bottom: 20, fill: null };
    const { review, editor, save } = await setup(false, undefined, [original]);
    await key(review, 'e');
    more(t.toolStep);
    pointer('pointerdown', 20, 100);
    pointer('pointerup', 20, 100);
    more(t.toolSelect);
    pointer('pointerdown', 20, 100);
    pointer('pointermove', 72, 100);
    pointer('pointerup', 72, 100);
    more(t.stepList);
    expect(buttons.get(t.hiddenStepLabel(1))!.disabled).toBe(true);
    expect(buttons.get(t.stepLabel(3))!.disabled).toBe(false);
    more(t.toolArrow);
    pointer('pointerdown', 10, 90);
    pointer('pointermove', 220, 110);
    pointer('pointerup', 220, 110);
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toEqual([
      ...original.marks, { type: 'step', x: 32, y: 80, ...defaultStepStyle, margin: true },
      { type: 'arrow', x1: -30, y1: 70, x2: 180, y2: 90, ...defaultLineStyle, margin: true },
    ]);
    review.close();
  });

  it('selects only visible marks, cancels a drag and undoes deleting the group in one step', async () => {
    const original = state(marks);
    original.crop = { x: 0, y: 0, w: 320, h: 240 };
    original.textAreas.push({ type: 'text', x: 8, y: 8, w: 200, h: 150 });
    const { review, editor, save } = await setup(true, undefined, [original]);
    await key(review, 'e');
    buttons.get(t.moreTools)!.click();
    choices.get(t.selectAllMarks)!();
    pointer('pointerdown', 140, 100);
    pointer('pointermove', 170, 114);
    pointer('pointercancel', 170, 114);
    expect(buttons.get(t.undo)!.disabled).toBe(true);
    await mod(editor(), 'a');
    await key(editor(), 'Delete', {}, stage);
    await mod(editor(), 'z');
    await mod(editor(), 'y');
    await mod(editor(), 's');
    expect(save.mock.calls[0]![0].frames[0]!.state).toEqual({ ...original, marks: [arrow(350, 220)] });
    review.close();
  });
});

describe('Keyboard guide review', () => {
  it.each(['replace', 'frame'] as const)('opens the requested %s picker after loading without changing the image', async (action) => {
    const { review, editor, save } = await setup(false, action);
    await key(review, 'e');
    expect(pickReplacement).toHaveBeenCalledTimes(action === 'replace' ? 1 : 0);
    expect(choices.has(t.fromClipboard)).toBe(action === 'frame');
    editor().close();
    await tick();
    expect(save).not.toHaveBeenCalled();
    review.close();
  });

  it('refuses replacement if loading reveals a sequence missing from the file index', async () => {
    const { review, save, release } = await setup(false, 'replace', [emptyAnnotations(), emptyAnnotations()]);
    await key(review, 'e');
    expect(pickReplacement).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(2);
    review.close();
  });

  it('keeps Instructions available when its shortcut belongs to a tool', async () => {
    const { review, editor, preferences, prefix } = await setup();
    preferences.setShortcut('arrow', 'Shift+KeyI');
    await key(review, 'e');
    await key(editor(), 'I', { ctrlKey: true, shiftKey: true, code: 'KeyI' }, stage);
    expect(stage.dataset).toMatchObject({ tool: 'arrow' });
    expect(prefix).not.toHaveBeenCalled();
    buttons.get(t.instructions)!.click();
    expect(prefix).toHaveBeenCalledOnce();
    editor().close();
    await tick();
    review.close();
  });

  it('uses the reassigned shortcut on the canvas and respects the recognition setting', async () => {
    const { review, editor, preferences } = await setup();
    preferences.setShortcut('arrow', 'Shift+KeyK');
    preferences.setShortcut('text', 'KeyJ');
    await key(review, 'e');
    expect(await key(editor(), 'l', { ctrlKey: true, code: 'KeyL' }, stage)).toBe(false);
    expect(await key(editor(), 'j', { ctrlKey: true, code: 'KeyJ' }, stage)).toBe(false);
    expect(await key(editor(), 'k', { ctrlKey: true, code: 'KeyK' }, stage)).toBe(false);
    expect(await key(editor(), 'K', { ctrlKey: true, shiftKey: true, code: 'KeyK' }, stage)).toBe(true);
    expect(stage.dataset).toMatchObject({ tool: 'arrow' });
    expect(preferences.recent).toEqual(['arrow']);
    expect(hint.value).toContain('Ctrl+Shift+K');
    editor().close();
    await tick();
    review.close();
  });

  it.each(['INPUT', 'TEXTAREA', 'SELECT', 'contenteditable'])('keeps keys and paste in %s until focus returns to the canvas', async (kind) => {
    const { review, edit, save, editor, frameFromBytes, preferences } = await setup();
    const field = new Control();
    field.tagName = kind;
    field.isContentEditable = kind === 'contenteditable';
    expect(await key(review, 'e', {}, field)).toBe(false);
    expect(edit).not.toHaveBeenCalled();
    await key(review, 'e');
    await key(editor(), 'i', { ctrlKey: true, code: 'KeyI' }, stage);
    await key(editor(), ' ', {}, stage);
    const remove = buttons.get(t.deleteMark)!;
    expect(remove.disabled).toBe(false);
    const send = markEvents();
    expect(send(editor(), 'copy', field)).toBe(false);
    expect(send(editor(), 'copy')).toBe(true);
    expect(send(editor(), 'paste', field)).toBe(false);
    for (const value of ['s', 'PageDown', 'Enter', 'Delete', 'Backspace', ' ']) {
      expect(await key(editor(), value, {}, field)).toBe(false);
    }
    for (const code of ['KeyZ', 'KeyY', 'KeyL', 'KeyS', 'KeyA', 'KeyD', 'Enter']) {
      expect(await key(editor(), code === 'Enter' ? code : code.slice(-1), { ctrlKey: true, code }, field)).toBe(false);
    }
    expect(await pasteImage(editor(), field)).toBe(false);
    expect(frameFromBytes).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(preferences.recent).toEqual(['step']);
    expect(remove.disabled).toBe(false);
    expect(await key(editor(), 'Delete', {}, stage)).toBe(true);
    expect(remove.disabled).toBe(true);
    expect(await key(editor(), 'z', { ctrlKey: true, code: 'KeyZ' }, stage)).toBe(true);
    expect(await pasteImage(editor(), stage)).toBe(true);
    expect(frameFromBytes).toHaveBeenCalledOnce();
    expect(await key(editor(), 'Enter', {}, stage)).toBe(true);
    const frames = save.mock.calls[0]![0].frames;
    expect(frames).toHaveLength(2);
    expect(frames[0]!.state.marks).toHaveLength(1);
    review.close();
  });

  it.each([['en', false], ['de', true]] as const)('offers all available tools in More during review (%s)', async (locale, ocr) => {
    language = locale;
    const labels = stringsFor(locale);
    const { review, preferences, save } = await setup(ocr);
    preferences.togglePin('text');
    await key(review, 'e');
    expect(preferences.recent).toEqual([]);
    const more = buttons.get(labels.moreTools)!;
    more.click();
    expect(choices.has(labels.toolText)).toBe(ocr);
    for (const tool of tools) {
      if (tool.id === 'text' && !ocr) continue;
      more.click();
      choices.get(tool.label(labels))!();
      expect(stage.dataset).toMatchObject({ tool: tool.id });
      expect(preferences.recent[0]).toBe(tool.id);
    }
    more.click();
    choices.get(labels.unpinTool(labels.toolCrop))!();
    expect(preferences.pinned).not.toContain('crop');
    more.click();
    choices.get(labels.pinTool(labels.toolCrop))!();
    expect(preferences.pinned.at(-1)).toBe('crop');
    more.click();
    choices.get(labels.customizeToolbar)!();
    expect(preferences.panelOpen).toBe(true);
    buttons.get(labels.toolPanel)!.click();
    expect(preferences.panelOpen).toBe(false);
    buttons.get(labels.cancel)!.click();
    expect(save).not.toHaveBeenCalled();
    await key(review, 'e');
    buttons.get(labels.save)!.click();
    await tick();
    expect(save).toHaveBeenCalledOnce();
    review.close();
  });

  it('keeps the mark selected when Tab leaves the canvas for the toolbar', async () => {
    const { review, editor, save } = await setup();
    await key(review, 'e');
    const remove = buttons.get(t.deleteMark)!;
    expect(remove.disabled).toBe(true);
    await key(editor(), 'i', { code: 'KeyI', ctrlKey: true, shiftKey: false });
    expect(await key(editor(), ' ', {}, stage)).toBe(true);
    expect(await key(editor(), 'Tab', {}, stage)).toBe(false);
    expect(remove.disabled).toBe(false);
    remove.click();
    expect(remove.disabled).toBe(true);
    await key(editor(), 'Enter', { ctrlKey: true });
    expect(save.mock.calls[0]![0].frames[0]!.state.marks).toHaveLength(0);
    review.close();
  });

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
