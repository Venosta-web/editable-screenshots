// The Indexing run: everything about image text the user starts or watches. Index embedded images from its preview to
// its last notice, Stop, Remove image text, Language data, whether this device is an Indexing device, and the one-time
// word after a better recognition (ADR 0010). Reading notes in the background stays with the indexer. The user sees
// all of it through a small UI port; obsidianIndexingUi (ui.ts) is the one over Obsidian.
import type { Strings } from '../i18n';
import type { ImageTextIndexer } from './indexer';
import { LanguageDataError } from './languageStore';
import { languageName } from './languages';
import { recognitionVersion } from '../imageText';

/** How far a run has got: downloading Language data, or reading note `done + 1` of `total`. */
export type IndexingState = { downloading: true } | { downloading: false; done: number; total: number };

/** Names of the languages to read whose Language data is on this device, and of those still to download. */
export interface LanguageData {
  ready: string[];
  missing: string[];
}

export interface IndexingUi {
  /** Asks before something that changes notes. Resolves true for the confirming button. */
  confirm(ask: { title: string; body: string; action: string; destructive?: boolean }): Promise<boolean>;
  /** Shows a message; a sticky one stays until hidden or dismissed. */
  notice(text: string, sticky?: boolean): { hide(): void };
  /** A line in the status bar, for as long as a run reads. */
  status(): { set(text: string): void; remove(): void };
  /** Lets the user pick a file; null when nothing was picked. */
  pickFile(accept: string): Promise<ArrayBuffer | null>;
  /** Kept on this device only, never synced. */
  local: { get(key: string): string | null; set(key: string, value: string): void };
}

export interface IndexingRunOptions {
  indexer: ImageTextIndexer;
  ui: IndexingUi;
  strings: () => Strings;
  /** Image text recognition is on. */
  imageText(): boolean;
  indexedFolders(): readonly string[];
}

const indexingHereKey = 'editable-screenshots-indexing-here';
const recognitionNoticeKey = 'editable-screenshots-recognition-notice';

/** What to tell the user when Language data is missing, or null for any other error. */
export function languageErrorMessage(t: Strings, error: unknown): string | null {
  if (!(error instanceof LanguageDataError)) return null;
  const name = languageName(error.code);
  return error.reason === 'mismatch' ? t.languageMismatch(name) : t.languageDownloadFailed(name);
}

export class IndexingRun {
  private readonly indexer: ImageTextIndexer;
  private readonly ui: IndexingUi;
  // From the first click to the last notice, the preview and the confirm included, so a second Index can't start.
  private busy = false;
  private reading = false;
  private current: IndexingState | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: IndexingRunOptions) {
    this.indexer = options.indexer;
    this.ui = options.ui;
  }

  /** How far the run has got, or null when none reads. */
  get state(): IndexingState | null {
    return this.current;
  }

  /** A run is reading notes, so it can be stopped. */
  get running(): boolean {
    return this.reading;
  }

  /** Calls the listener when a run starts, moves on, downloads or ends. Returns what stops the calls. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether this device is an Indexing device. Kept per device, not in the synced settings. */
  here(): boolean {
    // Stored as text: Obsidian drops a stored `false` and would read it back as unset.
    return this.ui.local.get(indexingHereKey) !== 'off';
  }

  setHere(on: boolean): void {
    this.ui.local.set(indexingHereKey, on ? 'on' : 'off');
  }

  /** Configuration that prevents a new Indexing run, shared by the settings row and the command. */
  startBlocker(t: Strings = this.options.strings()): string | null {
    if (!this.options.imageText()) return t.imageTextOff;
    if (!this.options.indexedFolders().length) return t.noIndexedFolders;
    if (!this.here()) return t.indexingElsewhere;
    return null;
  }

  // The Index command (ADR 0005): says how many notes change before it writes, then reads them one by one.
  async start(): Promise<void> {
    const t = this.options.strings();
    if (this.busy) return void this.ui.notice(t.alreadyIndexing);
    const blocker = this.startBlocker(t);
    if (blocker) return void this.ui.notice(blocker);
    this.busy = true;
    try {
      const notes = await this.indexer.notesToUpdate();
      if (!notes.length) return void this.ui.notice(t.nothingToIndex);
      if (!(await this.ui.confirm({ title: t.indexTitle, body: t.indexBody(notes.length), action: t.indexConfirm }))) return;
      await this.read(notes, t);
    } finally {
      this.busy = false;
    }
  }

  private async read(notes: string[], t: Strings): Promise<void> {
    const status = this.ui.status();
    this.reading = true;
    let progress = { done: 0, total: notes.length };
    let languageError: string | null = null;
    const showProgress = ({ done, total }: typeof progress) => {
      progress = { done, total };
      status.set(t.indexing(Math.min(done + 1, total), total));
      this.setState({ downloading: false, done, total });
    };
    try {
      const { changed, failed } = await this.indexer.update(notes, showProgress, async () => {
        const missing = !(await this.indexer.hasLanguages());
        const downloading = missing ? this.ui.notice(t.languageDownloading, true) : null;
        if (missing) this.setState({ downloading: true });
        try {
          await this.indexer.prepareLanguages();
        } catch (error) {
          languageError = languageErrorMessage(t, error);
          throw error;
        } finally {
          downloading?.hide();
          if (missing) showProgress(progress);
        }
      });
      this.ui.notice(this.indexer.wasCancelled ? t.indexStopped : t.indexDone(changed));
      if (failed) this.ui.notice(languageError ?? t.indexFailed(failed));
    } catch (error) {
      const message = languageErrorMessage(t, error);
      if (!message) console.error('Editable Screenshots: indexing failed', error);
      this.ui.notice(message ?? t.indexFailed(notes.length));
    } finally {
      status.remove();
      this.reading = false;
      this.setState(null);
    }
  }

  /** Stops a run after the note it is reading. */
  stop(): void {
    if (this.reading) this.indexer.cancel();
  }

  /** Removes every Image text section from the vault after asking. A run that reads stops first. */
  async remove(): Promise<void> {
    const t = this.options.strings();
    const notes = await this.indexer.notesWithImageText();
    if (!notes.length) return void this.ui.notice(t.nothingToRemove);
    const ask = { title: t.removeTitle, body: t.removeBody(notes.length), action: t.removeConfirm, destructive: true };
    if (!(await this.ui.confirm(ask))) return;
    this.ui.notice(t.removeDone(await this.indexer.remove(notes)));
  }

  /** The Language data this device needs for the languages to read, split by whether it is here yet. */
  async languageData(): Promise<LanguageData> {
    const data: LanguageData = { ready: [], missing: [] };
    for (const code of this.indexer.languages()) {
      (await this.indexer.languageStore.has(code) ? data.ready : data.missing).push(languageName(code));
    }
    return data;
  }

  // For a device that can't download: a file from the Language data release (ADR 0009), picked by hand.
  async importLanguageData(): Promise<void> {
    const t = this.options.strings();
    const bytes = await this.ui.pickFile('.gz');
    if (!bytes) return;
    const code = await this.indexer.languageStore.import(bytes);
    this.ui.notice(code ? t.importDone(languageName(code)) : t.importUnknown);
  }

  // After an update that improves recognition, tells the Indexing device once that indexing can refresh old text.
  // Sections are never refreshed unasked (ADR 0010).
  async announceBetterRecognition(): Promise<void> {
    if (!this.options.imageText() || !this.here()) return;
    if (Number(this.ui.local.get(recognitionNoticeKey) ?? 0) >= recognitionVersion) return;
    if (await this.indexer.hasOlderRecognition()) this.ui.notice(this.options.strings().betterRecognition, true);
    this.ui.local.set(recognitionNoticeKey, String(recognitionVersion));
  }

  private setState(state: IndexingState | null): void {
    this.current = state;
    for (const listener of this.listeners) listener();
  }
}
