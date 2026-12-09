// Keeps Image text sections in step with the Screenshots that notes in Indexed folders embed (ADRs 0005–0008).
import { MarkdownView, TFile, getLanguage, getLinkpath, type App, type CachedMetadata } from 'obsidian';
import { fingerprintOf } from '../fingerprint';
import {
  countImageText, embeddedScreenshots, imageTextSections, joinFrameTexts, recognitionVersion, tidyText, withImageText,
  withoutImageText, type ImageText, type Resolve,
} from '../imageText';
import { demuxFrames, isAnimatedImage, isAnimatedWebp } from '../webp';
import { OcrEngine } from './engine';
import { LanguageStore } from './languageStore';
import { languagesToRead, type SecondLanguage } from './languages';
import { inIndexedFolders, minimalChange } from './scope';

export interface IndexerHost {
  app: App;
  /** Image text recognition is on, and this device is an Indexing device. */
  indexing(): boolean;
  indexedFolders(): readonly string[];
  secondLanguage(): SecondLanguage;
  /** A Screenshot: an image the editor can open, not an Original (ADR 0007). */
  isScreenshot(file: unknown): file is TFile;
  mimeType(file: TFile): string;
  /** A Screenshot sequence the editor made, rather than an animated image from elsewhere. */
  isSequence(file: TFile): Promise<boolean>;
}

export interface Progress {
  done: number;
  total: number;
}

// A note edited a moment ago is left alone until its author pauses.
const settleDelay = 3000;
// The OCR worker holds a lot of memory: it stops when nothing was read for this long.
const idleTimeout = 60_000;
// Stands in for Recognized text not read yet, when counting what would change.
const pending: ImageText = { fingerprint: '', languages: '', recognition: recognitionVersion, text: '\u0000' };

export class ImageTextIndexer {
  private readonly engine = new OcrEngine();
  private readonly store = new LanguageStore();
  // Recognized text by Fingerprint and languages, so a Screenshot embedded in several notes is read once.
  private readonly recognized = new Map<string, string>();
  private readonly waiting = new Map<string, number>();
  // The Screenshots each note embeds, as last seen, so an edit that leaves them alone changes nothing.
  private readonly knownEmbeds = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private idleTimer: number | null = null;
  private cancelled = false;

  constructor(private readonly host: IndexerHost) {}

  get languageStore(): LanguageStore {
    return this.store;
  }

  inScope(file: TFile): boolean {
    return file.extension === 'md' && inIndexedFolders(file.path, this.host.indexedFolders());
  }

  /** The languages to read with, English first. */
  languages(): string[] {
    return languagesToRead(this.host.secondLanguage(), getLanguage());
  }

  /** Whether this device can read every language: with Windows OCR, or with Tesseract and its Language data. */
  async hasLanguages(): Promise<boolean> {
    if (await this.engine.usesWindows(this.languages())) return true;
    for (const code of this.languages()) if (!(await this.store.has(code))) return false;
    return true;
  }

  /** Downloads the Language data this device lacks, unless Windows OCR reads. Throws a LanguageDataError when it can't. */
  async prepareLanguages(): Promise<void> {
    if (await this.engine.usesWindows(this.languages())) return;
    for (const code of this.languages()) await this.store.get(code);
  }

  /**
   * Notes in Indexed folders whose Image text sections would change when the user runs indexing, including sections
   * read by an older recognition.
   */
  async notesToUpdate(): Promise<TFile[]> {
    const notes: TFile[] = [];
    for (const note of this.host.app.vault.getMarkdownFiles()) {
      if (this.inScope(note) && await this.needsUpdate(note, true)) notes.push(note);
    }
    return notes;
  }

  /** Whether any note in an Indexed folder holds a section read by an older recognition. */
  async hasOlderRecognition(): Promise<boolean> {
    for (const note of this.host.app.vault.getMarkdownFiles()) {
      if (!this.inScope(note)) continue;
      const sections = imageTextSections(await this.host.app.vault.cachedRead(note), this.resolverFor(note));
      if ([...sections.values()].some((section) => section.recognition < recognitionVersion)) return true;
    }
    return false;
  }

  /** Notes anywhere in the vault that hold Image text sections. */
  async notesWithImageText(): Promise<TFile[]> {
    const notes: TFile[] = [];
    for (const note of this.host.app.vault.getMarkdownFiles()) {
      if (countImageText(await this.host.app.vault.cachedRead(note))) notes.push(note);
    }
    return notes;
  }

  /** Brings the notes' sections up to date, one note after another. Resolves with how many notes changed. */
  async update(notes: TFile[], onProgress: (progress: Progress) => void): Promise<{ changed: number; failed: number }> {
    this.cancelled = false;
    let changed = 0;
    let failed = 0;
    await this.prepareLanguages();
    for (const [index, note] of notes.entries()) {
      if (this.cancelled) break;
      onProgress({ done: index, total: notes.length });
      const result = await this.enqueue(() => this.updateNote(note, true));
      if (result.changed) changed++;
      failed += result.failed;
    }
    onProgress({ done: notes.length, total: notes.length });
    return { changed, failed };
  }

  cancel(): void {
    this.cancelled = true;
  }

  /** Whether the last update was stopped before it reached every note. */
  get wasCancelled(): boolean {
    return this.cancelled;
  }

  /** Removes every Image text section from these notes. */
  async remove(notes: TFile[]): Promise<number> {
    // An update waiting to run would put sections back.
    for (const timer of this.waiting.values()) window.clearTimeout(timer);
    this.waiting.clear();
    let changed = 0;
    for (const note of notes) {
      const before = await this.host.app.vault.cachedRead(note);
      if (before === withoutImageText(before)) continue;
      await this.write(note, (current) => withoutImageText(current));
      changed++;
    }
    return changed;
  }

  /** A Screenshot changed or appeared: the notes in Indexed folders that embed it get their sections updated. */
  screenshotChanged(file: TFile): void {
    if (!this.host.indexing() || !this.host.isScreenshot(file)) return;
    for (const [path, targets] of Object.entries(this.host.app.metadataCache.resolvedLinks)) {
      if (!targets[file.path]) continue;
      const note = this.host.app.vault.getFileByPath(path);
      if (note && this.inScope(note)) this.schedule(note);
    }
  }

  /** Remembers which Screenshots every note embeds, before the first edit is reported. */
  learnEmbeds(): void {
    const { metadataCache, vault } = this.host.app;
    for (const note of vault.getMarkdownFiles()) {
      const cache = metadataCache.getFileCache(note);
      if (cache) this.knownEmbeds.set(note.path, this.embedsOf(note, cache));
    }
  }

  /**
   * A note changed. When it is in an Indexed folder and now embeds other Screenshots than before, such as after
   * a paste, its sections follow its embeds once its author pauses. Other edits, including the plugin's own
   * writes and removing image text, change nothing.
   */
  noteChanged(note: TFile, cache: CachedMetadata): void {
    const embeds = this.embedsOf(note, cache);
    const before = this.knownEmbeds.get(note.path) ?? '';
    this.knownEmbeds.set(note.path, embeds);
    if (embeds !== before && this.host.indexing() && this.inScope(note)) this.schedule(note);
  }

  noteRenamed(note: TFile, oldPath: string): void {
    const known = this.knownEmbeds.get(oldPath);
    this.knownEmbeds.delete(oldPath);
    if (known !== undefined) this.knownEmbeds.set(note.path, known);
  }

  private embedsOf(note: TFile, cache: CachedMetadata): string {
    const paths = new Set<string>();
    for (const embed of cache.embeds ?? []) {
      const file = this.host.app.metadataCache.getFirstLinkpathDest(getLinkpath(embed.link), note.path);
      if (this.host.isScreenshot(file)) paths.add(file.path);
    }
    return [...paths].sort().join('\n');
  }

  async destroy(): Promise<void> {
    this.cancelled = true;
    for (const timer of this.waiting.values()) window.clearTimeout(timer);
    this.waiting.clear();
    if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
    await this.engine.terminate();
  }

  private schedule(note: TFile): void {
    const previous = this.waiting.get(note.path);
    if (previous !== undefined) window.clearTimeout(previous);
    this.waiting.set(note.path, window.setTimeout(() => {
      this.waiting.delete(note.path);
      void this.enqueue(async () => {
        // Most edits leave the embeds alone: only a note whose sections no longer match gets read.
        if (!(await this.needsUpdate(note, false))) return;
        try {
          await this.prepareLanguages();
          await this.updateNote(note, false);
        } catch (error) {
          console.error(`Editable Screenshots: the image text of ${note.path} could not be updated`, error);
        }
      });
    }, settleDelay));
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private resolverFor(note: TFile): Resolve {
    const { metadataCache } = this.host.app;
    return (link) => {
      const file = metadataCache.getFirstLinkpathDest(getLinkpath(link), note.path);
      return this.host.isScreenshot(file) ? file.path : null;
    };
  }

  // Whether a section can stay: read from the Screenshot as it is now, with these languages, and, when older
  // recognitions are to be refreshed, by the current one.
  private isCurrent(section: ImageText | undefined, fingerprint: string, languages: string, refreshOlder: boolean): section is ImageText {
    return !!section && section.fingerprint === fingerprint && section.languages === languages
      && (!refreshOlder || section.recognition >= recognitionVersion);
  }

  // Whether the note's sections differ from what its embeds call for, counting unread text as different.
  private async needsUpdate(note: TFile, refreshOlder: boolean): Promise<boolean> {
    const text = await this.host.app.vault.cachedRead(note);
    const resolve = this.resolverFor(note);
    const existing = imageTextSections(text, resolve);
    const languages = this.languages().join('+');
    const current = new Map<string, ImageText | null>();
    for (const path of embeddedScreenshots(text, resolve)) {
      const file = this.host.app.vault.getFileByPath(path);
      if (!file) continue;
      const bytes = await this.host.app.vault.readBinary(file);
      if (!(await this.readable(file, bytes))) {
        current.set(path, null);
        continue;
      }
      const section = existing.get(path);
      if (section && this.isCurrent(section, await fingerprintOf(bytes), languages, refreshOlder)) current.set(path, section);
    }
    return withImageText(text, resolve, (path) => (current.has(path) ? current.get(path)! : pending)) !== text;
  }

  private async updateNote(note: TFile, refreshOlder: boolean): Promise<{ changed: boolean; failed: number }> {
    const { vault } = this.host.app;
    const text = await vault.cachedRead(note);
    const resolve = this.resolverFor(note);
    const existing = imageTextSections(text, resolve);
    const codes = this.languages();
    const languages = codes.join('+');
    const contents = new Map<string, ImageText>();
    let failed = 0;
    for (const path of embeddedScreenshots(text, resolve)) {
      const file = vault.getFileByPath(path);
      if (!file) continue;
      const bytes = await vault.readBinary(file);
      if (!(await this.readable(file, bytes))) continue;
      const fingerprint = await fingerprintOf(bytes);
      const section = existing.get(path);
      if (this.isCurrent(section, fingerprint, languages, refreshOlder)) {
        contents.set(path, section);
        continue;
      }
      try {
        const recognized = await this.recognize(bytes, this.host.mimeType(file), fingerprint, codes);
        contents.set(path, { fingerprint, languages, recognition: recognitionVersion, text: recognized });
      } catch (error) {
        failed++;
        console.error(`Editable Screenshots: the text of ${path} could not be recognized`, error);
        // Old text is better than none until the Screenshot can be read again.
        if (section) contents.set(path, section);
      }
    }
    if (withImageText(text, resolve, (path) => contents.get(path) ?? null) === text) return { changed: false, failed };
    // Written against the note as it is now: an embed added meanwhile gets its section on the next update.
    await this.write(note, (current) => withImageText(current, resolve,
      (path) => contents.get(path) ?? imageTextSections(current, resolve).get(path) ?? null));
    return { changed: true, failed };
  }

  // An animated image the plugin did not make is not a Screenshot, so its text is not read (ADR 0012).
  private async readable(file: TFile, bytes: ArrayBuffer): Promise<boolean> {
    return !isAnimatedImage(new Uint8Array(bytes)) || await this.host.isSequence(file);
  }

  // A Screenshot sequence is read Frame by Frame, each as the note shows it (ADR 0007).
  private async recognize(bytes: ArrayBuffer, type: string, fingerprint: string, codes: string[]): Promise<string> {
    const key = `${fingerprint}|${codes.join('+')}`;
    const known = this.recognized.get(key);
    if (known !== undefined) return known;
    if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
    const read = (image: Blob) => this.engine.recognize(image, codes, (code) => this.store.get(code));
    try {
      const view = new Uint8Array(bytes);
      const text = isAnimatedWebp(view)
        ? joinFrameTexts(await Promise.all(demuxFrames(view).map((frame) => read(new Blob([frame.image], { type: 'image/webp' })))))
        : tidyText(await read(new Blob([bytes], { type })));
      this.recognized.set(key, text);
      return text;
    } finally {
      this.idleTimer = window.setTimeout(() => {
        this.idleTimer = null;
        void this.engine.terminate();
      }, idleTimeout);
    }
  }

  // A note open in an editor changes through the editor, so its cursor and unsaved typing stay; others atomically.
  private async write(note: TFile, change: (current: string) => string): Promise<void> {
    const view = this.host.app.workspace.getLeavesOfType('markdown').map((leaf) => leaf.view)
      .find((candidate): candidate is MarkdownView => candidate instanceof MarkdownView && candidate.file?.path === note.path
        && candidate.getMode() === 'source');
    if (view) {
      const { editor } = view;
      const current = editor.getValue();
      const edit = minimalChange(current, change(current));
      if (edit) editor.replaceRange(edit.text, editor.offsetToPos(edit.start), editor.offsetToPos(edit.end));
      return;
    }
    await this.host.app.vault.process(note, change);
  }
}
