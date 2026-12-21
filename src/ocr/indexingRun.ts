// The Indexing run: everything about image text the user starts or watches. Index embedded images from its preview to
// its last notice, Stop, Remove image text, Language data, whether this device is an Indexing device, and the one-time
// word after a better recognition (ADR 0010). Reading notes in the background stays with the indexer. The user sees
// all of it through a small UI port; obsidianIndexingUi (ui.ts) is the one over Obsidian.
import type { Strings } from '../i18n';
import type { ImageTextIndexer } from './indexer';
import { LanguageDataError, languageFile } from './languageStore';
import { languageName } from './languages';
import { recognitionVersion } from '../imageText';

/** Indexing tracks completed reads. Removal tracks the one-based position being processed. */
export type IndexingState = { phase: 'checking' | 'stopping' | 'removal' }
  | { phase: 'removing'; current: number; total: number }
  | { downloading: true } | { downloading: false; done: number; total: number };

// Session only. Full vault paths belong in the settings disclosure, never in the notice.
interface IndexingOutcome {
  message: string;
  notice?: string;
  cleanupFailures?: readonly string[];
  cleanedNotes?: readonly string[];
  paths: readonly string[];
}

/** All installed Tesseract languages, with missing files limited to those needed for the current selection. */
export interface LanguageData {
  engine: ImageTextIndexer['recognitionEngine'];
  selected: string[];
  ready: string[];
  missing: { name: string; filename: string; url: string }[];
}

export type LanguageImport =
  | { kind: 'cancelled' | 'read' | 'unknown' | 'storage'; message: string }
  | { kind: 'ready'; name: string; message: string };

export interface IndexingUi {
  /** Asks before something that changes notes. Resolves true for the confirming button. */
  confirm(ask: { title: string; body: string; action: string; destructive?: boolean; lists?: NoteList[] }): Promise<boolean>;
  /** Shows a message; a sticky one stays until hidden or dismissed. */
  notice(text: string, sticky?: boolean): { hide(): void };
  /** One status bar item per indexing or removal run. */
  status(): { set(text: string): void; remove(): void };
  /** Lets the user pick a file; null when nothing was picked. */
  pickFile(accept: string): Promise<ArrayBuffer | null>;
  /** Kept on this device only, never synced. */
  local: { get(key: string): string | null; set(key: string, value: string): void };
}

export interface NoteList {
  label: string;
  paths: readonly string[];
  expanded?: boolean;
  /** Show the rest of a long list of additions in a separate disclosure. */
  previewCount?: number;
}

const removalPreviewLimit = 3;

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
  private active?: Promise<void>;
  private removing = false;
  private progress?: ReturnType<IndexingUi['status']>;
  private reading = false;
  private current: IndexingState | null = null;
  private outcome?: IndexingOutcome;
  private removal?: IndexingOutcome;
  private outcomeNotice?: ReturnType<IndexingUi['notice']>;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: IndexingRunOptions) {
    this.indexer = options.indexer;
    this.ui = options.ui;
  }

  /** How far the run has got, or null when none reads. */
  get state(): IndexingState | null {
    return this.current;
  }

  get lastOutcome(): Readonly<IndexingOutcome> | undefined {
    return this.outcome;
  }

  get lastRemoval(): Readonly<IndexingOutcome> | undefined {
    return this.removal;
  }

  // Only transient messages owned by these two commands share a slot. Leave
  // download progress, language notices and other plugins' notices alone.
  private replaceNotice(message?: string): void {
    this.outcomeNotice?.hide();
    this.outcomeNotice = message ? this.ui.notice(message) : undefined;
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

  /** The next setup step, shared by the settings page and the command palette. */
  setupNeeded(): string | null {
    const t = this.options.strings();
    if (!this.options.imageText()) return t.imageTextOff;
    if (!this.options.indexedFolders().length) return t.noIndexedFolders;
    if (!this.here()) return t.indexingElsewhere;
    return null;
  }

  // The Index command (ADR 0005): says how many notes change before it writes, then reads them one by one.
  async start(): Promise<void> {
    const t = this.options.strings();
    if (this.removing) return this.replaceNotice(t.removalBusy);
    if (this.active) return this.replaceNotice(t.alreadyIndexing);
    const needed = this.setupNeeded();
    if (needed) return this.replaceNotice(needed);
    this.replaceNotice();
    this.active = this.index(t);
    try {
      await this.active;
    } finally {
      this.active = undefined;
      this.setState(null);
    }
  }

  private async index(t: Strings): Promise<void> {
    this.setState({ phase: 'checking' });
    const status = this.ui.status();
    status.set(t.checkingNotes);
    let outcome: IndexingOutcome | undefined;
    const cleanup = new Set<string>();
    try {
      const notes = await this.indexer.notesToUpdate();
      if (!notes.length) {
        outcome = { message: t.nothingToIndex, paths: [] };
        return;
      }
      if (!(await this.ui.confirm({ title: t.indexTitle, body: t.indexBody(notes.length), action: t.indexConfirm }))) return;
      this.replaceNotice();
      outcome = await this.read(notes, t, status, cleanup);
    } catch (error) {
      // Neither the number of selected notes nor the last progress value
      // tells us how many screenshots failed in an interrupted run.
      const message = languageErrorMessage(t, error);
      if (!message) console.error('Editable Screenshots: indexing failed', error);
      outcome = { message: message ?? t.indexInterrupted, paths: [] };
    } finally {
      // Declining the confirmation leaves the last completed attempt intact.
      if (outcome) {
        // A selected note can be current even while an archived copy of its text remains stale.
        for (const note of this.outcome?.cleanupFailures ?? []) {
          if (!cleanup.has(note) && !await this.indexer.cleanupVerified(note)) cleanup.add(note);
        }
        if (cleanup.size) {
          const warning = t.indexCleanupFailed(cleanup.size);
          outcome.cleanupFailures = [...cleanup].sort();
          outcome.message += ' ' + warning;
          if (outcome.notice) outcome.notice += ' ' + warning;
        }
        this.outcome = outcome;
      }
      status.remove();
      this.replaceNotice(outcome?.notice ?? outcome?.message);
    }
  }

  private async read(notes: string[], t: Strings, status: ReturnType<IndexingUi['status']>, cleanup: Set<string>): Promise<IndexingOutcome> {
    this.progress = status;
    this.reading = true;
    let progress = { done: 0, total: notes.length };
    let languageError: string | null = null;
    const paths = new Set<string>();
    const showProgress = ({ done, total }: typeof progress) => {
      if (this.indexer.wasCancelled) return;
      progress = { done, total };
      status.set(t.indexing(Math.min(done + 1, total), total));
      this.setState({ downloading: false, done, total });
    };
    try {
      const { changed, cleanedNotes, failed, interrupted } = await this.indexer.update(notes, showProgress, async () => {
        const missing = !(await this.indexer.hasLanguages());
        const downloading = missing ? this.ui.notice(t.languageDownloading, true) : null;
        if (missing && !this.indexer.wasCancelled) this.setState({ downloading: true });
        try {
          await this.indexer.prepareLanguages();
        } catch (error) {
          languageError = languageErrorMessage(t, error);
          throw error;
        } finally {
          downloading?.hide();
          if (missing) showProgress(progress);
        }
      }, (path) => paths.add(path), (note) => cleanup.add(note));
      if (interrupted) console.error('Editable Screenshots: indexing failed', interrupted.error);
      const stopped = interrupted ? t.indexInterrupted : this.indexer.wasCancelled ? t.indexStopped : '';
      const cleaned = cleanedNotes.length;
      const summary = [stopped, !stopped || changed || cleaned ? t.indexDone(changed) : '',
        cleaned ? t.indexCleaned(cleaned) : ''].filter(Boolean).join(' ');
      // The same image can occur in more than one selected note. Paths stay in the settings disclosures.
      const failure = failed ? languageError ?? t.indexFailed(paths.size || failed) : '';
      const message = [summary, failure].filter(Boolean).join(' ');
      const outcome: IndexingOutcome = { message, paths: [...paths] };
      if (cleaned) outcome.cleanedNotes = cleanedNotes;
      if (paths.size) outcome.notice = [languageError ?? t.failedImageCount(paths.size), summary, t.seeAffected].join(' ');
      return outcome;
    } finally {
      this.progress = undefined;
      this.reading = false;
    }
  }

  /** Stops a run after the note it is reading. */
  stop(): void {
    if (!this.reading || this.indexer.wasCancelled) return;
    this.indexer.cancel();
    this.progress?.set(this.options.strings().stoppingIndex);
    this.setState({ phase: 'stopping' });
  }

  /** Removes every Image text section from the vault after asking. A run that reads stops first. */
  async remove(): Promise<void> {
    const t = this.options.strings();
    if (this.removing) return this.replaceNotice(t.removalBusy);
    if (this.active && !this.reading) return this.replaceNotice(t.alreadyIndexing);
    this.removing = true;
    let checking = false;
    let result: IndexingOutcome | undefined;
    let status: ReturnType<IndexingUi['status']> | undefined;
    try {
      if (this.active) {
        if (!this.indexer.wasCancelled && !await this.ui.confirm({
          title: t.stopForRemoval, body: t.stopForRemovalBody, action: t.stopAndReview,
        })) return;
        this.stop();
        await this.active;
      }
      checking = true;
      this.replaceNotice();
      this.setState({ phase: 'removal' });
      const count = await this.indexer.remove(async (notes, changes) => {
        if (changes) this.setState({ phase: 'removal' });
        // Never show only excluded paths when newly included notes need approval.
        const manyAdded = changes && changes.added.length > removalPreviewLimit;
        const lists = changes ? [
          { label: t.removalAdded, paths: changes.added, expanded: true, previewCount: removalPreviewLimit },
          {
            label: t.removalExcluded, paths: changes.excluded,
            expanded: !manyAdded && changes.excluded.length <= removalPreviewLimit,
          },
          { label: t.removalAll, paths: notes },
        ].filter((list) => list.paths.length) : [{ label: t.removalNotes, paths: notes }];
        return this.ui.confirm({
          title: changes ? t.removalChanged : t.removeTitle, body: t.removeBody(notes.length),
          action: t.removeConfirm, destructive: true, lists,
        });
      }, (current, total) => {
        status ??= this.ui.status();
        status.set(t.removingText(current, total));
        this.setState({ phase: 'removing', current, total });
      });
      if (count === null) return;
      this.outcome = undefined;
      if (typeof count === 'number') {
        result = { message: count ? t.removeDone(count) : t.nothingToRemove, paths: [] };
      } else {
        console.error('Editable Screenshots: image text removal interrupted', count.error);
        const message = t.removalIncomplete(count.changed);
        result = { message, notice: message + ' ' + t.seePendingNotes, paths: count.unconfirmed };
      }
    } catch (error) {
      console.error('Editable Screenshots: image text removal failed', error);
      // A failed scan provides no evidence that earlier unresolved writes succeeded.
      const paths = this.removal?.paths ?? [];
      result = paths.length
        ? { message: t.removalFailed + ' ' + t.previousPending, paths, notice: t.removalFailed + ' ' + t.seePendingNotes }
        : { message: t.removalFailed, paths };
    } finally {
      this.removing = false;
      status?.remove();
      if (result) this.removal = result;
      this.replaceNotice(result?.notice ?? result?.message);
      if (checking) this.setState(null);
    }
  }

  /** Include installed languages even when a different second language is selected. */
  async languageData(): Promise<LanguageData> {
    const engine = this.indexer.recognitionEngine;
    const needed = this.indexer.languages();
    const installed = await this.indexer.languageStore.installed();
    const ready = [...installed].sort().map(languageName);
    const missing = engine === 'windows' ? [] : needed.filter((code) => !installed.has(code))
      .map((code) => ({ name: languageName(code), ...languageFile(code) }));
    return { engine, selected: needed.map(languageName), ready, missing };
  }

  // For a device that can't download: a file from the Language data release (ADR 0009), picked by hand.
  async importLanguageData(): Promise<LanguageImport> {
    const t = this.options.strings();
    let bytes: ArrayBuffer | null;
    try {
      bytes = await this.ui.pickFile('.gz');
    } catch {
      return { kind: 'read', message: t.importReadFailed };
    }
    if (!bytes) return { kind: 'cancelled', message: t.importCancelled };
    try {
      const code = await this.indexer.languageStore.import(bytes);
      if (!code) return { kind: 'unknown', message: t.importUnknown };
      const name = languageName(code);
      return { kind: 'ready', name, message: t.importDone(name) };
    } catch {
      return { kind: 'storage', message: t.importStorageFailed };
    }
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
