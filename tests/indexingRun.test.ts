import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Embeds } from '../src/embeds';
import { stringsFor } from '../src/i18n';
import { recognitionVersion } from '../src/imageText';
import { defaultLineStyle } from '../src/lineStyle';
import { ImageTextIndexer } from '../src/ocr/indexer';
import { IndexingRun, type IndexingState, type IndexingUi } from '../src/ocr/indexingRun';
import { LanguageDataError } from '../src/ocr/languageStore';
import type { SecondLanguage } from '../src/ocr/languages';
import { defaultStepStyle } from '../src/stepStyle';
import { ScreenshotStore } from '../src/store/store';
import { FakeClock } from './support/fakeClock';
import { FakeRenderer } from './support/fakeRenderer';
import { MemoryNotes } from './support/memoryNotes';
import { MemoryStorage } from './support/memoryStorage';

const { recognize, usesWindows, held, download, importFile } = vi.hoisted(() => ({
  recognize: vi.fn(async () => 'Fresh text'),
  usesWindows: vi.fn(async () => true),
  /** Language data on this device. */
  held: new Set<string>(),
  download: vi.fn(async (_code: string) => {}),
  importFile: vi.fn(async (_bytes: ArrayBuffer): Promise<string | null> => null),
}));

vi.mock('obsidian', () => ({ getLanguage: () => 'en', requestUrl: async () => ({}) }));

vi.mock('../src/ocr/engine', () => ({
  OcrEngine: class {
    usesWindows = usesWindows;
    recognize = recognize;
    terminate = async () => {};
  },
}));

// Language data held in memory, not IndexedDB; downloading is `download`, which a test can make fail.
vi.mock('../src/ocr/languageStore', async (importActual) => ({
  ...await importActual<typeof import('../src/ocr/languageStore')>(),
  LanguageStore: class {
    has = async (code: string) => held.has(code);
    get = async (code: string) => {
      await download(code);
      held.add(code);
      return new Uint8Array();
    };
    import = importFile;
  },
}));

const t = stringsFor('en');
const stale = `![[image.png]]\n\n> [!image-text]- Image text\n> <!-- fingerprint: deadbeef languages: eng -->\n`
  + `> <!-- recognition: ${recognitionVersion} -->\n> Saved text\n\n`;
const older = stale.replace(`recognition: ${recognitionVersion}`, `recognition: ${recognitionVersion - 1}`);
const pending = `![[image.png]]\n\n<!-- image-text-pending: ${recognitionVersion} screenshot: image.png -->\n\n`;

/** Notices, dialogs, a status line and per-device storage, recording what the user would see. */
class FakeUi implements IndexingUi {
  readonly notices: string[] = [];
  readonly sticky: string[] = [];
  readonly hidden: string[] = [];
  readonly asked: string[] = [];
  readonly lines: { texts: string[]; removed: boolean }[] = [];
  readonly stored = new Map<string, string>();
  /** The answer to the next confirm; a promise holds the dialog open until it settles. */
  answer: boolean | Promise<boolean> = true;
  picked: ArrayBuffer | null = null;

  async confirm(ask: { title: string }): Promise<boolean> {
    this.asked.push(ask.title);
    return this.answer;
  }

  notice(text: string, sticky = false): { hide(): void } {
    (sticky ? this.sticky : this.notices).push(text);
    return { hide: () => this.hidden.push(text) };
  }

  status(): { set(text: string): void; remove(): void } {
    const line = { texts: [] as string[], removed: false };
    this.lines.push(line);
    return { set: (text) => line.texts.push(text), remove: () => { line.removed = true; } };
  }

  async pickFile(): Promise<ArrayBuffer | null> {
    return this.picked;
  }

  readonly local = {
    get: (key: string) => this.stored.get(key) ?? null,
    set: (key: string, value: string) => { this.stored.set(key, value); },
  };
}

/** A vault with `image.png` and these notes, the real indexer over it, and an Indexing run with a recording UI. */
function setup(notesText: Record<string, string>, options: { imageText?: boolean; folders?: string[]; second?: SecondLanguage } = {}) {
  const storage = new MemoryStorage();
  storage.put('image.png', new Uint8Array([1, 2, 3]));
  const store = new ScreenshotStore(storage, new FakeRenderer(), () => ({
    originalsFolder: '_originals', pixelation: 'reversible', stepFallback: defaultStepStyle,
    legacyLineColour: defaultLineStyle.colour,
  }));
  const notes = new MemoryNotes(storage.files);
  for (const [path, text] of Object.entries(notesText)) notes.note(path, text);
  const indexer = new ImageTextIndexer({
    store, notes, embeds: new Embeds(notes, (path) => store.isScreenshot(path)), clock: new FakeClock(),
    indexing: () => true, indexedFolders: () => options.folders ?? ['notes'], secondLanguage: () => options.second ?? 'none',
    appLanguage: () => 'en', areasOnly: () => false,
  });
  const ui = new FakeUi();
  const run = new IndexingRun({
    indexer, ui, strings: () => t, imageText: () => options.imageText ?? true, indexedFolders: () => options.folders ?? ['notes'],
  });
  const states: (IndexingState | null)[] = [];
  run.onChange(() => states.push(run.state));
  return { run, ui, notes, states, indexer };
}

function signal<T = void>() {
  let release!: (value: T) => void;
  const wait = new Promise<T>((resolve) => { release = resolve; });
  return { wait, release };
}

beforeEach(() => {
  recognize.mockReset();
  recognize.mockResolvedValue('Fresh text');
  usesWindows.mockResolvedValue(true);
  held.clear();
  download.mockReset();
  importFile.mockReset();
  importFile.mockResolvedValue(null);
});

describe('the Indexing run', () => {
  it('says why it can’t index, in order, before reading any note', async () => {
    // Each case also breaks every rule after its own, so the first broken rule is the one said.
    const cases = [
      { options: { imageText: false, folders: [] }, here: false, says: t.imageTextOff },
      { options: { folders: [] }, here: false, says: t.noIndexedFolders },
      { options: {}, here: false, says: t.indexingElsewhere },
    ];
    for (const { options, here, says } of cases) {
      const { run, ui, notes } = setup({ 'notes/a.md': stale }, options);
      run.setHere(here);
      expect(run.startBlocker()).toBe(says);
      await run.start();
      expect(ui.notices).toEqual([says]);
      expect(ui.asked).toEqual([]);
      expect(notes.reads).toEqual([]);
    }
    const { run, ui } = setup({ 'notes/a.md': 'No images.' });
    expect(run.startBlocker()).toBeNull();
    await run.start();
    expect(ui.notices).toEqual([t.nothingToIndex]);
    expect(ui.asked).toEqual([]);
  });

  it('writes nothing when the preview is declined, and can be started again', async () => {
    const { run, ui, notes } = setup({ 'notes/a.md': stale });
    ui.answer = false;
    await run.start();
    expect(ui.asked).toEqual([t.indexTitle]);
    expect(notes.text('notes/a.md')).toBe(stale);
    expect(run.state).toBeNull();
    expect(recognize).not.toHaveBeenCalled();

    ui.answer = true;
    await run.start();
    expect(ui.asked).toEqual([t.indexTitle, t.indexTitle]);
    expect(notes.text('notes/a.md')).toContain('> Fresh text');
  });

  it('runs once at a time, from the first click: during the preview, the confirm and the reading', async () => {
    const { run, ui, notes } = setup({ 'notes/a.md': stale });
    const confirm = signal<boolean>();
    ui.answer = confirm.wait;
    const first = run.start();
    // During the preview count.
    await run.start();
    expect(ui.notices).toEqual([t.alreadyIndexing]);
    // While the confirm is open.
    await vi.waitFor(() => expect(ui.asked).toEqual([t.indexTitle]));
    await run.start();
    expect(ui.notices).toEqual([t.alreadyIndexing, t.alreadyIndexing]);

    const reading = signal();
    recognize.mockImplementationOnce(async () => {
      await reading.wait;
      return 'Fresh text';
    });
    confirm.release(true);
    await vi.waitFor(() => expect(recognize).toHaveBeenCalled());
    expect(run.running).toBe(true);
    await run.start();
    expect(ui.notices).toEqual([t.alreadyIndexing, t.alreadyIndexing, t.alreadyIndexing]);

    reading.release();
    await first;
    expect(run.running).toBe(false);
    expect(ui.asked).toEqual([t.indexTitle]);
    expect(notes.text('notes/a.md')).toContain('> Fresh text');
  });

  it('shows its progress note by note, tells its listeners, and clears the status line at the end', async () => {
    const { run, ui, states } = setup({ 'notes/a.md': stale, 'notes/b.md': stale });
    const unheard: unknown[] = [];
    const stop = run.onChange(() => unheard.push(run.state));
    stop();

    await run.start();

    expect(states).toEqual([
      { downloading: false, done: 0, total: 2 },
      { downloading: false, done: 1, total: 2 },
      { downloading: false, done: 2, total: 2 },
      null,
    ]);
    expect(ui.lines).toEqual([{ texts: [t.indexing(1, 2), t.indexing(2, 2), t.indexing(2, 2)], removed: true }]);
    expect(ui.notices).toEqual([t.indexDone(2)]);
    expect(unheard).toEqual([]);
  });

  it('stops between notes, leaving stale text for the same Screenshot pending in the next note', async () => {
    const { run, ui, notes } = setup({ 'notes/a.md': stale, 'notes/b.md': stale.replace('Saved text', 'Other') });
    recognize.mockImplementationOnce(async () => {
      run.stop();
      return 'Fresh text';
    });

    await run.start();

    expect(notes.text('notes/a.md')).toContain('> Fresh text');
    expect(notes.text('notes/b.md')).toBe(pending);
    expect(ui.notices).toEqual([t.indexStopped]);
    expect(ui.lines[0]!.removed).toBe(true);
    expect(run.state).toBeNull();
  });

  it('downloads missing Language data on the first read, then shows the progress again', async () => {
    usesWindows.mockResolvedValue(false);
    const { run, ui, states } = setup({ 'notes/a.md': stale });

    await run.start();

    expect(download).toHaveBeenCalledWith('eng');
    expect(states).toEqual([
      { downloading: false, done: 0, total: 1 },
      { downloading: true },
      { downloading: false, done: 0, total: 1 },
      { downloading: false, done: 1, total: 1 },
      null,
    ]);
    expect(ui.sticky).toEqual([t.languageDownloading]);
    expect(ui.hidden).toEqual([t.languageDownloading]);
    expect(ui.notices).toEqual([t.indexDone(1)]);
  });

  it('says once that Language data could not be downloaded, and still clears the status line', async () => {
    usesWindows.mockResolvedValue(false);
    download.mockRejectedValue(new LanguageDataError('download', 'eng'));
    const { run, ui, notes } = setup({ 'notes/a.md': stale, 'notes/b.md': stale.replace('Saved text', 'Other') });

    await run.start();

    expect(recognize).not.toHaveBeenCalled();
    expect(notes.text('notes/a.md')).toBe(pending);
    expect(notes.text('notes/b.md')).toBe(pending);
    expect(ui.notices).toEqual([t.indexDone(2), t.languageDownloadFailed('English')]);
    expect(ui.lines[0]!.removed).toBe(true);
    expect(run.state).toBeNull();
  });

  it('removes image text after asking, and stops a run to do it', async () => {
    const empty = setup({ 'notes/a.md': '![[image.png]]\n' });
    await empty.run.remove();
    expect(empty.ui.notices).toEqual([t.nothingToRemove]);
    expect(empty.ui.asked).toEqual([]);

    const { run, ui, notes } = setup({ 'notes/a.md': stale, 'notes/b.md': stale.replace('Saved text', 'Other') });
    ui.answer = false;
    await run.remove();
    expect(ui.asked).toEqual([t.removeTitle]);
    expect(notes.text('notes/a.md')).toBe(stale);

    ui.answer = true;
    const reading = signal();
    recognize.mockImplementationOnce(async () => {
      await reading.wait;
      return 'Fresh text';
    });
    const indexing = run.start();
    await vi.waitFor(() => expect(recognize).toHaveBeenCalled());
    const removing = run.remove();
    reading.release();
    await indexing;
    await removing;
    expect(notes.text('notes/a.md')).toBe('![[image.png]]\n');
    expect(notes.text('notes/b.md')).toBe('![[image.png]]\n');
    expect(ui.notices).toEqual([t.indexStopped, t.removeDone(2)]);
  });

  it('imports a Language data file, and lists what this device has and still needs', async () => {
    const { run, ui } = setup({}, { second: 'deu' });
    await run.importLanguageData();
    expect(ui.notices).toEqual([]);

    ui.picked = new Uint8Array([1]).buffer;
    await run.importLanguageData();
    importFile.mockResolvedValueOnce('deu');
    held.add('deu');
    await run.importLanguageData();
    expect(ui.notices).toEqual([t.importUnknown, t.importDone('Deutsch')]);
    expect(await run.languageData()).toEqual({ ready: ['Deutsch'], missing: ['English'] });
  });

  it('tells an Indexing device once per Recognition version that older text can be read again', async () => {
    const elsewhere = setup({ 'notes/a.md': older });
    elsewhere.run.setHere(false);
    await elsewhere.run.announceBetterRecognition();
    const off = setup({ 'notes/a.md': older }, { imageText: false });
    await off.run.announceBetterRecognition();
    expect([...elsewhere.ui.sticky, ...off.ui.sticky]).toEqual([]);

    const { run, ui } = setup({ 'notes/a.md': older });
    await run.announceBetterRecognition();
    await run.announceBetterRecognition();
    expect(ui.sticky).toEqual([t.betterRecognition]);

    const current = setup({ 'notes/a.md': stale });
    await current.run.announceBetterRecognition();
    current.notes.note('notes/a.md', older);
    await current.run.announceBetterRecognition();
    expect(current.ui.sticky).toEqual([]);
  });
});
