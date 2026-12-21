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
    selection = () => 'tesseract';
    usesWindows = usesWindows;
    recognize = recognize;
    terminate = async () => {};
  },
}));

// Language data held in memory, not IndexedDB; downloading is `download`, which a test can make fail.
vi.mock('../src/ocr/languageStore', async (importActual) => ({
  ...await importActual<typeof import('../src/ocr/languageStore')>(),
  LanguageStore: class {
    installed = async () => new Set(held);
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
  readonly questions: string[] = [];
  readonly lines: { texts: string[]; removed: boolean }[] = [];
  readonly stored = new Map<string, string>();
  /** The answer to the next confirm; a promise holds the dialog open until it settles. */
  answer: boolean | Promise<boolean> = true;
  picked: ArrayBuffer | null = null;

  async confirm(ask: Parameters<IndexingUi['confirm']>[0]): Promise<boolean> {
    this.asked.push(ask.title);
    this.questions.push(ask.body);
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
      expect(run.setupNeeded()).toBe(says);
      await run.start();
      expect(ui.notices).toEqual([says]);
      expect(ui.asked).toEqual([]);
      expect(notes.reads).toEqual([]);
    }
    const { run, ui } = setup({ 'notes/a.md': 'No images.' });
    expect(run.setupNeeded()).toBeNull();
    await run.start();
    expect(ui.notices).toEqual([t.nothingToIndex]);
    expect(run.lastOutcome).toEqual({ message: t.nothingToIndex, paths: [] });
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
    expect(run.state).toEqual({ phase: 'checking' });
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
      { phase: 'checking' },
      { downloading: false, done: 0, total: 2 },
      { downloading: false, done: 1, total: 2 },
      { downloading: false, done: 2, total: 2 },
      null,
    ]);
    expect(ui.lines).toEqual([{ texts: [t.checkingNotes, t.indexing(1, 2), t.indexing(2, 2), t.indexing(2, 2)], removed: true }]);
    expect(ui.notices).toEqual([t.indexDone(2)]);
    expect(unheard).toEqual([]);
  });

  it.each(['notesToUpdate', 'update'] as const)('reports an interruption in %s without guessing a screenshot count and permits retry', async (step) => {
    const { run, ui, indexer } = setup({ 'notes/a.md': stale, 'notes/b.md': stale });
    const error = new Error('Temporary read failure');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.spyOn(indexer, step).mockRejectedValueOnce(error);
      await run.start();
      expect(ui.notices).toEqual([t.indexInterrupted]);
      expect(run.lastOutcome?.message).toBe(t.indexInterrupted);
      expect(logged).toHaveBeenCalledWith(expect.any(String), error);
      expect(run.state).toBeNull();
      expect(ui.lines.every((line) => line.removed)).toBe(true);
      await run.start();
      expect(ui.notices).toEqual([t.indexInterrupted, t.indexDone(2)]);
      expect(ui.hidden).toEqual([t.indexInterrupted]);
      expect(run.lastOutcome).toEqual({ message: t.indexDone(2), paths: [] });
    } finally {
      logged.mockRestore();
    }
  });

  it('uses the measured failure count only on completed runs and names the retry action in both languages', async () => {
    const { run, ui, indexer } = setup({ 'notes/a.md': stale });
    vi.spyOn(indexer, 'update').mockResolvedValueOnce({ changed: 0, cleanedNotes: [], failed: 3 });
    await run.start();
    expect(ui.notices).toEqual([t.indexDone(0) + ' ' + t.indexFailed(3)]);
    expect(run.lastOutcome?.message).toBe(ui.notices[0]);
    for (const language of [t, stringsFor('de')]) {
      expect(language.indexInterrupted).not.toMatch(/\d/);
      expect(language.indexInterrupted).toContain(language.indexImages);
      expect(language.indexFailed(1)).toMatch(/1 screenshot\b/i);
      expect(language.indexFailed(3)).toMatch(/3 screenshots\b/i);
      expect(language.indexFailed(3)).toContain(language.indexImages);
    }
  });

  it('retains the combined outcome across a declined retry and replaces it on a successful retry', async () => {
    const { run, indexer, ui } = setup({ 'notes/a.md': stale });
    const read = vi.spyOn(indexer, 'update').mockImplementationOnce(async (_notes, _progress, _prepare, failure) => {
      failure?.('Archive/item.png');
      failure?.('Guides/item.png');
      failure?.('Archive/item.png');
      return { changed: 1, cleanedNotes: [], failed: 3 };
    });
    const message = t.indexDone(1) + ' ' + t.indexFailed(2);
    await run.start();
    const notice = [t.failedImageCount(2), t.indexDone(1), t.seeAffected].join(' ');
    expect(ui.notices).toEqual([notice]);
    expect(notice).not.toContain('item.png');
    expect(run.lastOutcome).toEqual({ message, notice, paths: ['Archive/item.png', 'Guides/item.png'] });
    ui.answer = false;
    await run.start();
    expect(read).toHaveBeenCalledTimes(1);
    expect(run.lastOutcome?.message).toBe(message);
    // The old toast is retired at preflight. The declined retry keeps the inline result.
    expect(ui.hidden).toEqual([notice]);
    ui.answer = true;
    await run.start();
    expect(ui.hidden).toEqual([notice]);
    expect(run.lastOutcome).toEqual({ message: t.indexDone(1), paths: [] });
    await run.start();
    expect(ui.hidden).toEqual([notice, t.indexDone(1)]);
    expect(run.lastOutcome).toEqual({ message: t.nothingToIndex, paths: [] });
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
    expect(ui.notices).toEqual([t.indexStopped + ' ' + t.indexDone(2)]);
    expect(ui.lines[0]!.texts.at(-1)).toBe(t.stoppingIndex);
    expect(run.lastOutcome).toEqual({ message: t.indexStopped + ' ' + t.indexDone(2), paths: [] });
    expect(ui.lines[0]!.removed).toBe(true);
    expect(run.state).toBeNull();
  });

  it('counts shared cleanup once per other note, without disclosing paths or counting unchanged notes', async () => {
    const { run, ui, notes } = setup({
      'notes/a.md': stale, 'notes/b.md': stale, 'archive/private.md': stale, 'archive/other.md': stale, 'archive/unchanged.md': pending,
    });
    await run.start();
    expect(notes.text('archive/private.md')).toBe(pending);
    expect(notes.text('archive/other.md')).toBe(pending);
    const message = t.indexDone(2) + ' ' + t.indexCleaned(2);
    expect(ui.notices).toEqual([message]);
    expect(run.lastOutcome).toEqual({ message, paths: [], cleanedNotes: ['archive/other.md', 'archive/private.md'] });
    await run.start();
    expect(run.lastOutcome?.cleanedNotes).toBeUndefined();
    expect(stringsFor('de').indexCleaned(1)).toContain('1 weiterer Notiz');
    expect(stringsFor('de').indexCleaned(2)).toContain('2 weiteren Notizen');
  });

  it('keeps verified cleanup totals after a later note write is interrupted', async () => {
    const { run, ui, notes } = setup({ 'notes/a.md': '![[image.png]]', 'archive/private.md': stale });
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementation(async (path, edit) => {
      if (path === 'notes/a.md') throw new Error('Locked');
      return process(path, edit);
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run.start();
      expect(ui.notices).toEqual([[t.indexInterrupted, t.indexDone(0), t.indexCleaned(1)].join(' ')]);
      expect(run.lastOutcome?.cleanedNotes).toEqual(['archive/private.md']);
      expect(notes.text('archive/private.md')).toBe(pending);
    } finally {
      logged.mockRestore();
    }
  });

  it('separates unsuccessful cleanup from confirmed writes and keeps the failed path in settings', async () => {
    const { run, ui, notes } = setup({ 'notes/a.md': stale, 'archive/private.md': stale, 'archive/ok.md': stale });
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementation(async (path, edit) => {
      if (path === 'archive/private.md') throw new Error('Locked');
      return process(path, edit);
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run.start();
      expect(ui.notices).toEqual([[t.indexDone(1), t.indexCleaned(1), t.indexCleanupFailed(1)].join(' ')]);
      expect(run.lastOutcome?.cleanupFailures).toEqual(['archive/private.md']);
      expect(run.lastOutcome?.cleanedNotes).toEqual(['archive/ok.md']);
      expect(notes.text('archive/private.md')).toBe(stale);
    } finally {
      logged.mockRestore();
    }
  });

  it('retains failed cleanup across no-op and unrelated runs until the archived text is verified', async () => {
    const archive = 'archive/private.md';
    const { run, ui, notes } = setup({ 'notes/a.md': stale, [archive]: stale });
    const process = notes.process.bind(notes);
    const write = vi.spyOn(notes, 'process').mockImplementation(async (path, edit) => {
      if (path === archive) throw new Error('Locked');
      return process(path, edit);
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run.start();
    } finally {
      write.mockRestore();
      logged.mockRestore();
    }
    expect(run.lastOutcome?.cleanupFailures).toEqual([archive]);
    await run.start();
    expect(ui.notices.at(-1)).toBe(t.nothingToIndex + ' ' + t.indexCleanupFailed(1));
    expect(run.lastOutcome?.cleanupFailures).toEqual([archive]);
    notes.note('notes/unrelated.md', pending.replaceAll('image.png', 'other.png'));
    await run.start();
    expect(ui.asked).toEqual([t.indexTitle, t.indexTitle]);
    expect(run.lastOutcome?.cleanupFailures).toEqual([archive]);
    expect(ui.notices.join(' ')).not.toContain(archive);
    expect(notes.text(archive)).toBe(stale);
    notes.note(archive, pending);
    await run.start();
    expect(run.lastOutcome?.cleanupFailures).toBeUndefined();
    expect(notes.text(archive)).toBe(pending);
  });

  it('downloads missing Language data on the first read, then shows the progress again', async () => {
    usesWindows.mockResolvedValue(false);
    const { run, ui, states } = setup({ 'notes/a.md': stale });

    await run.start();

    expect(download).toHaveBeenCalledWith('eng');
    expect(states).toEqual([
      { phase: 'checking' },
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
    expect(ui.notices).toEqual([[t.languageDownloadFailed('English'), t.indexDone(2), t.seeAffected].join(' ')]);
    expect(run.lastOutcome?.paths).toEqual(['image.png']);
    expect(ui.lines[0]!.removed).toBe(true);
    expect(run.state).toBeNull();
  });

  it('finishes the current note before counting removals and blocks another run through confirmation', async () => {
    const { run, indexer, ui, notes } = setup({ 'archive/a.md': stale, 'notes/b.md': '![[image.png]]\n' });
    const reading = signal();
    const answer = signal<boolean>();
    recognize.mockImplementationOnce(async () => { await reading.wait; return 'Fresh text'; });
    const indexing = run.start();
    await vi.waitFor(() => expect(recognize).toHaveBeenCalled());
    const removing = run.remove();
    await vi.waitFor(() => expect(run.state).toEqual({ phase: 'stopping' }));
    expect(ui.asked).toEqual([t.indexTitle, t.stopForRemoval]);
    expect(await indexer.notesWithImageText()).toEqual(['archive/a.md']);
    ui.answer = answer.wait;
    reading.release();
    await indexing;
    await vi.waitFor(() => expect(ui.questions.at(-1)).toBe(t.removeBody(2)));
    expect(notes.text('notes/b.md')).toContain('Fresh text');
    await run.start();
    await run.remove();
    expect(ui.asked).toEqual([t.indexTitle, t.stopForRemoval, t.removeTitle]);
    expect(ui.notices.at(-1)).toBe(t.removalBusy);
    answer.release(true);
    await removing;
    expect(ui.notices.at(-1)).toBe(t.removeDone(2));
    expect(ui.hidden.filter((text) => text === t.removalBusy)).toHaveLength(2);
    expect(run.lastRemoval).toEqual({ message: t.removeDone(2), paths: [] });
    expect(await indexer.notesWithImageText()).toEqual([]);
    expect(run.state).toBeNull();
    expect(run.lastOutcome).toBeUndefined();
  });

  it('releases the removal lock on I/O failure and never reports success for a partial removal', async () => {
    const { run, indexer, ui } = setup({ 'notes/a.md': stale });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.spyOn(indexer, 'notesWithImageText').mockRejectedValueOnce(new Error('unavailable'));
      await run.remove();
      expect(ui.notices).toEqual([t.removalFailed]);
      expect(run.lastRemoval?.message).toBe(t.removalFailed);
      expect(run.state).toBeNull();
      await run.remove();
      expect(ui.notices.at(-1)).toBe(t.removeDone(1));
      expect(ui.hidden).toContain(t.removalFailed);
      expect(run.lastRemoval?.message).toBe(t.removeDone(1));
    } finally {
      logged.mockRestore();
    }
  });

  it('keeps confirmed progress and only the unconfirmed paths after interruption, even on a declined retry', async () => {
    const { run, ui, notes, indexer } = setup({ 'a.md': stale, 'b.md': stale, 'c.md': stale });
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementation(async (path, apply) => {
      if (path === 'b.md') throw new Error('offline');
      return process(path, apply);
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await run.remove();
      const message = t.removalIncomplete(1);
      expect(ui.lines).toEqual([{ texts: [t.removingText(1, 3), t.removingText(2, 3)], removed: true }]);
      expect(message).toMatch(/^Removal interrupted.*1 note/);
      expect(run.lastRemoval).toMatchObject({ message, paths: ['b.md', 'c.md'] });
      expect(ui.notices).toEqual([message + ' ' + t.seePendingNotes]);
      expect(ui.notices[0]).not.toContain('.md');
      ui.answer = false;
      await run.remove();
      expect(run.lastRemoval?.paths).toEqual(['b.md', 'c.md']);
      expect(notes.text('c.md')).toBe(stale);
      vi.spyOn(indexer, 'notesWithImageText').mockRejectedValueOnce(new Error('offline'));
      await run.remove();
      expect(run.lastRemoval?.paths).toEqual(['b.md', 'c.md']);
      expect(run.lastRemoval?.message).toContain(t.previousPending);
      expect(ui.notices.at(-1)).toBe(t.removalFailed + ' ' + t.seePendingNotes);
    } finally {
      logged.mockRestore();
    }
  });

  it('shows the entire current set alongside the changes even when the total stays the same', async () => {
    const { run, ui, notes } = setup({ 'a.md': stale, 'b.md': 'Plain note', 'same.md': stale });
    const confirm = vi.spyOn(ui, 'confirm').mockImplementationOnce(async () => {
      notes.note('a.md', 'Changed');
      notes.note('b.md', stale);
      return true;
    }).mockResolvedValueOnce(false);
    await run.remove();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({ title: t.removeTitle, body: t.removeBody(2), action: t.removeConfirm });
    expect(confirm.mock.calls[1]?.[0]).toMatchObject({
      title: t.removalChanged, body: t.removeBody(2),
      lists: [
        { label: t.removalAdded, paths: ['b.md'], expanded: true, previewCount: 3 },
        { label: t.removalExcluded, paths: ['a.md'], expanded: true },
        { label: 'All affected notes', paths: ['b.md', 'same.md'] },
      ],
    });
    expect(notes.text('b.md')).toBe(stale);
    expect(notes.text('same.md')).toBe(stale);
    expect(run.lastRemoval).toBeUndefined();
  });

  it('gives newly included paths the first three slots when more notes enter than leave', async () => {
    const before = ['a.md', 'b.md', 'c.md'];
    const after = ['d.md', 'e.md', 'f.md', 'g.md'];
    const { run, ui, notes } = setup(Object.fromEntries(before.map((name) => [name, stale])));
    const confirm = vi.spyOn(ui, 'confirm').mockImplementationOnce(async () => {
      for (const path of before) notes.note(path, 'Plain');
      for (const path of after) notes.note(path, stale);
      return true;
    }).mockResolvedValueOnce(false);
    await run.remove();
    expect(confirm.mock.calls[1]?.[0].lists).toEqual([
      { label: t.removalAdded, paths: after, expanded: true, previewCount: 3 },
      { label: t.removalExcluded, paths: before, expanded: false },
      { label: t.removalAll, paths: after },
    ]);
    expect(ui.lines).toEqual([]);
    expect(run.state).toBeNull();
    for (const path of after) expect(notes.text(path)).toBe(stale);
  });

  it('keeps every added note available when only additions require another approval', async () => {
    const { run, ui, notes } = setup({ 'same.md': stale });
    const added = Array.from({ length: 10 }, (_, i) => 'Archive/' + i + '.md');
    const confirm = vi.spyOn(ui, 'confirm').mockImplementationOnce(async () => {
      for (const path of added) notes.note(path, stale);
      return true;
    }).mockResolvedValueOnce(true);
    await run.remove();
    expect(confirm.mock.calls[1]?.[0].lists).toEqual([
      { label: t.removalAdded, paths: added, expanded: true, previewCount: 3 },
      { label: t.removalAll, paths: ['same.md', ...added] },
    ]);
    expect(run.lastRemoval?.message).toBe(t.removeDone(11));
    for (const language of [t, stringsFor('de')]) {
      expect(language.moreAddedNotes(1)).toMatch(/1 more newly included note$|1 weitere neu einbezogene Notiz$/);
      expect(language.moreAddedNotes(7)).toMatch(/7 more newly included notes$|7 weitere neu einbezogene Notizen$/);
    }
  });

  it('reports the current position in one status line and counts only confirmed changes', async () => {
    const { run, ui, notes, states } = setup(Object.fromEntries(Array.from({ length: 42 }, (_, i) => [i + '.md', stale])));
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementation((path, apply) => {
      if (path === '7.md') notes.note(path, 'Already clean');
      return process(path, apply);
    });
    await run.remove();
    expect(states).toContainEqual({ phase: 'removing', current: 8, total: 42 });
    expect(ui.lines).toEqual([{ texts: Array.from({ length: 42 }, (_, i) => t.removingText(i + 1, 42)), removed: true }]);
    expect(t.removingText(8, 42)).toContain('Processing note 8 of 42');
    expect(stringsFor('de').removingText(8, 42)).toContain('Notiz 8 von 42');
    expect(ui.notices).toEqual([t.removeDone(41)]);
    expect(run.state).toBeNull();
  });

  it('refreshes the complete list on successive changes and waits for the final check to announce writes', async () => {
    const { run, ui, notes, indexer } = setup({ 'a.md': stale, 'b.md': stale, 'c.md': 'Other' });
    const read = indexer.notesWithImageText.bind(indexer);
    vi.spyOn(indexer, 'notesWithImageText').mockImplementation(() => {
      expect(run.state).toEqual({ phase: 'removal' });
      return read();
    });
    const process = notes.process.bind(notes);
    vi.spyOn(notes, 'process').mockImplementation((path, apply) => {
      expect(run.state).toEqual({ phase: 'removing', current: path === 'b.md' ? 1 : 2, total: 2 });
      return process(path, apply);
    });
    const confirm = vi.spyOn(ui, 'confirm')
      .mockImplementationOnce(async () => { notes.note('a.md', 'Plain'); return true; })
      .mockImplementationOnce(async () => { notes.note('c.md', stale); return true; })
      .mockResolvedValueOnce(true);
    await run.remove();
    expect(confirm.mock.calls[1]?.[0].lists).toEqual([
      { label: t.removalExcluded, paths: ['a.md'], expanded: true }, { label: t.removalAll, paths: ['b.md'] },
    ]);
    expect(confirm.mock.calls[2]?.[0].lists).toEqual([
      { label: t.removalAdded, paths: ['c.md'], expanded: true, previewCount: 3 }, { label: t.removalAll, paths: ['b.md', 'c.md'] },
    ]);
    expect(notes.text('a.md')).toBe('Plain');
    expect(run.lastRemoval?.message).toBe(t.removeDone(2));
  });

  it('names the vault, affected notes and the action in both languages', async () => {
    const { run, ui } = setup({ 'Outside/a.md': stale, 'notes/b.md': stale });
    const prompt = vi.spyOn(ui, 'confirm');
    await run.remove();
    expect(prompt.mock.calls[0]?.[0]).toMatchObject({
      lists: [{ label: t.removalNotes, paths: ['Outside/a.md', 'notes/b.md'] }],
    });
    for (const language of [t, stringsFor('de')]) {
      expect(language.removeBody(2)).toMatch(/2 notes across this vault|2 Notizen im gesamten Vault/);
      expect(language.removeConfirm).toMatch(/image text|Bildtext/);
      expect(language.removalChanged).not.toBe(language.removeTitle);
      expect(language.seePendingNotes).toContain(language.removalPending);
      expect(language.noteWritePending).not.toBe(language.noteWriteUnconfirmed);
    }
    await run.remove();
    expect(run.lastRemoval?.message).toBe(t.nothingToRemove);
    expect(ui.hidden).toEqual([t.removeDone(2)]);
  });

  it('keeps indexing when the stop offer is declined', async () => {
    const { run, ui, notes } = setup({ 'notes/a.md': stale, 'notes/b.md': stale });
    const reading = signal();
    recognize.mockImplementationOnce(async () => { await reading.wait; return 'Fresh text'; });
    const indexing = run.start();
    await vi.waitFor(() => expect(recognize).toHaveBeenCalled());
    ui.answer = false;
    await run.remove();
    expect(ui.asked.at(-1)).toBe(t.stopForRemoval);
    expect(run.running).toBe(true);
    reading.release();
    await indexing;
    expect(notes.text('notes/b.md')).toContain('Fresh text');
    expect(ui.notices).toEqual([t.indexDone(2)]);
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
    expect(ui.notices).toEqual([t.indexStopped + ' ' + t.indexDone(2), t.removeDone(2)]);
  });

  it('imports a Language data file, and lists what this device has and still needs', async () => {
    const { run, ui } = setup({}, { second: 'deu' });
    expect(await run.importLanguageData()).toEqual({ kind: 'cancelled', message: t.importCancelled });
    expect(ui.notices).toEqual([]);

    ui.picked = new Uint8Array([1]).buffer;
    expect(await run.importLanguageData()).toEqual({ kind: 'unknown', message: t.importUnknown });
    importFile.mockResolvedValueOnce('deu');
    held.add('deu');
    expect(await run.importLanguageData()).toEqual({ kind: 'ready', name: 'Deutsch', message: t.importDone('Deutsch') });
    expect(await run.languageData()).toEqual({ engine: 'tesseract', selected: ['Deutsch', 'English'], ready: ['Deutsch'], missing: [{
      name: 'English', filename: 'eng.traineddata.gz',
      url: 'https://github.com/Venosta-web/editable-screenshots/releases/download/language-data-4.0.0-best-int/eng.traineddata.gz',
    }] });
    held.add('eng');
    expect(await run.languageData()).toEqual({ engine: 'tesseract', selected: ['Deutsch', 'English'], ready: ['Deutsch', 'English'], missing: [] });
    expect(usesWindows).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it('reports the complete installed set and requests only files needed for the selected languages', async () => {
    const { run } = setup({}, { second: 'deu' });
    held.add('fra');
    held.add('eng');
    expect(await run.languageData()).toMatchObject({ ready: ['English', 'Français'], missing: [{ name: 'Deutsch' }] });
    held.add('deu');
    const data = await run.languageData();
    expect(data.selected).toEqual(['Deutsch', 'English']);
    expect(data.ready).toEqual(['Deutsch', 'English', 'Français']);
    expect(data.missing).toEqual([]);
    expect(download).not.toHaveBeenCalled();
  });

  it('distinguishes unverified Windows fallback files from a confirmed offline engine', async () => {
    const { run, indexer } = setup({});
    vi.spyOn(indexer, 'recognitionEngine', 'get').mockReturnValueOnce('windows-first').mockReturnValueOnce('windows');
    expect(await run.languageData()).toMatchObject({ engine: 'windows-first', selected: ['English'], missing: [{ name: 'English' }] });
    expect(await run.languageData()).toEqual({ engine: 'windows', selected: ['English'], ready: [], missing: [] });
    expect(usesWindows).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it('distinguishes an unreadable file and a failed local save and accepts a retry without stale notices', async () => {
    const { run, ui } = setup({});
    const pick = vi.spyOn(ui, 'pickFile').mockRejectedValueOnce(new Error('Read failed'));
    expect(await run.importLanguageData()).toEqual({ kind: 'read', message: t.importReadFailed });
    expect(importFile).not.toHaveBeenCalled();
    ui.picked = new Uint8Array([1]).buffer;
    importFile.mockRejectedValueOnce(new Error('Quota exceeded')).mockResolvedValueOnce('eng');
    expect(await run.importLanguageData()).toEqual({ kind: 'storage', message: t.importStorageFailed });
    expect(await run.importLanguageData()).toEqual({ kind: 'ready', name: 'English', message: t.importDone('English') });
    expect(pick).toHaveBeenCalledTimes(3);
    expect(ui.notices).toEqual([]);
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
