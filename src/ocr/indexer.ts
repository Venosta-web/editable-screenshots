// Keeps Image text sections in step with the Screenshots that notes in Indexed folders embed (ADRs 0005–0008).
import type { Embeds } from '../embeds';
import { framesTextAreaKey, type Rect } from '../marks';
import {
  countImageText, embeddedScreenshots, imageTextSections, joinFrameTexts, recognitionVersion, tidyText, withImageText,
  replaceImageTextSection, withoutImageText, type ImageText, type Resolve,
} from '../imageText';
import type { NotesPort } from '../notes';
import type { Clock } from '../store/pairing';
import type { ScreenshotStore, ScreenshotToRead } from '../store/store';
import { demuxFrames, isAnimatedWebp } from '../webp';
import { OcrEngine } from './engine';
import type { Pixels } from './prepare';
import { LanguageStore } from './languageStore';
import { languagesToRead, type SecondLanguage } from './languages';
import { inIndexedFolders } from './scope';

export interface IndexerHost {
  /** Reads Screenshots for recognition, and says what counts as one. */
  store: ScreenshotStore;
  /** Reads and changes notes. */
  notes: NotesPort;
  /** Which notes embed a Screenshot, and which Screenshots a note embeds. */
  embeds: Embeds;
  clock: Clock;
  /** Image text recognition is on, and this device is an Indexing device. */
  indexing(): boolean;
  indexedFolders(): readonly string[];
  secondLanguage(): SecondLanguage;
  /** The language of Obsidian's interface, for a second language set to follow it. */
  appLanguage(): string;
  /** Text-area-only recognition is on: only text inside Text areas is read (ADR 0018). */
  areasOnly(): boolean;
  /** A note may still expose stale Recognized text. */
  onCleanupFailed?(note: string): void;
}

/**
 * The Text areas to read each Frame within, or null when nothing at all is to be read. With Text-area-only
 * recognition (ADR 0018) a Frame without Text areas reads nothing, and a Screenshot without any is not read.
 */
export function areasToRead(frames: (Rect[] | null)[], areasOnly: boolean): (Rect[] | null)[] | null {
  if (!areasOnly) return frames;
  if (frames.every((areas) => areas === null)) return null;
  return frames.map((areas) => areas ?? []);
}

export interface Progress {
  done: number;
  total: number;
}

interface IndexResult {
  changed: number;
  cleanedNotes: string[];
  failed: number;
  interrupted?: { error: unknown };
}

interface RemovalChanges {
  added: string[];
  excluded: string[];
}

interface InterruptedRemoval {
  changed: number;
  /** The interrupted write, followed by any notes whose writes haven't started. */
  unconfirmed: string[];
  error: unknown;
}

// A note edited a moment ago is left alone until its author pauses.
const settleDelay = 3000;
// The OCR worker holds a lot of memory: it stops when nothing was read for this long.
const idleTimeout = 60_000;
// Stands in for Recognized text not read yet, when counting what would change.
const unread: ImageText = { fingerprint: '', languages: '', areas: '', recognition: recognitionVersion, text: '\u0000' };
type RecognitionSource = Pick<ImageText, 'fingerprint' | 'areas'>;

function sameSource(first: RecognitionSource, second: RecognitionSource): boolean {
  return first.fingerprint === second.fingerprint && first.areas === second.areas;
}

// Pending recognition keeps the previous minimum version, including one this device cannot read yet.
function validSection(section: ImageText, source: RecognitionSource | null): ImageText | null {
  if (!source) return null;
  if (section.pending || sameSource(section, source)) return section;
  return { fingerprint: '', languages: '', areas: '', recognition: section.recognition, text: '', pending: true };
}

// Whether two `+`-joined language lists name the same languages. A section is not read again in the background for
// the order alone; the reading order of version 3 waits for Index embedded images (ADR 0010, ADR 0015).
function sameLanguages(a: string, b: string): boolean {
  const sorted = (languages: string) => languages.split('+').sort().join('+');
  return sorted(a) === sorted(b);
}

export class ImageTextIndexer {
  private readonly engine = new OcrEngine();
  private readonly store = new LanguageStore();
  // Recognized text by Fingerprint, languages and Text areas, so a Screenshot embedded in several notes is read once.
  private readonly recognized = new Map<string, string>();
  private readonly waiting = new Map<string, { timer: number; changed: Set<string> }>();
  // Cleanup must never wait for the OCR worker (ADR 0021). Background OCR waits for cleanup instead.
  private cleanup = Promise.resolve();
  // Screenshots renamed lately, from their old path to their newest one, for Pending recognition that names them.
  private readonly movedScreenshots = new Map<string, string>();
  // The Screenshots each note embeds, as last seen, so an edit that leaves them alone changes nothing.
  private readonly knownEmbeds = new Map<string, string>();
  private queue: Promise<void> = Promise.resolve();
  private removalGeneration = 0;
  private idleTimer: number | null = null;
  private readers = 0;
  private destroyed = false;
  private cancelled = false;

  constructor(private readonly host: IndexerHost) {}

  get languageStore(): LanguageStore {
    return this.store;
  }

  inScope(note: string): boolean {
    return note.endsWith('.md') && inIndexedFolders(note, this.host.indexedFolders());
  }

  /** Read an existing section for an author's review without running OCR or changing the note. */
  async recognizedText(note: string, path: string): Promise<string> {
    const { notes, store } = this.host;
    const text = notes.liveText?.(note) ?? await notes.read(note);
    const section = imageTextSections(text, this.resolverFor(note)).get(path);
    if (!section?.text || section.pending) return '';
    const shot = await store.screenshotToRead(path);
    const areas = shot && this.textAreas(shot);
    if (!shot || !areas || !sameSource(section, { fingerprint: shot.fingerprint, areas: framesTextAreaKey(areas) })) return '';
    return section.text;
  }

  /** The languages to read with: the second language first, then English. */
  languages(): string[] {
    return languagesToRead(this.host.secondLanguage(), this.host.appLanguage());
  }

  get recognitionEngine() {
    return this.engine.selection(this.languages());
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

  /** Share the local engine and language files only. No indexing, cache or note access (ADR 0024). */
  extract(pixels: Pixels, signal: AbortSignal): Promise<string> {
    return this.withEngine(() => this.engine.extract(pixels, this.languages(), (code) => this.store.get(code), signal));
  }

  /**
   * Notes in Indexed folders whose Image text sections would change when the user runs indexing, including sections
   * read by an older recognition.
   */
  async notesToUpdate(): Promise<string[]> {
    const notes: string[] = [];
    for (const note of this.host.notes.markdownNotes()) {
      if (this.inScope(note) && await this.needsUpdate(note, true)) notes.push(note);
    }
    return notes;
  }

  /** Whether any note in an Indexed folder holds a section read by an older recognition. */
  async hasOlderRecognition(): Promise<boolean> {
    for (const note of this.host.notes.markdownNotes()) {
      if (!this.inScope(note)) continue;
      const sections = imageTextSections(await this.host.notes.read(note), this.resolverFor(note));
      if ([...sections.values()].some((section) => section.recognition < recognitionVersion)) return true;
    }
    return false;
  }

  /** Notes anywhere in the vault that hold Image text sections. */
  async notesWithImageText(): Promise<string[]> {
    const notes: string[] = [];
    for (const note of this.host.notes.markdownNotes()) {
      if (countImageText(await this.host.notes.read(note))) notes.push(note);
    }
    return notes;
  }

  /** Recheck a previous cleanup failure without writing outside the confirmed run or starting recognition. */
  async cleanupVerified(note: string): Promise<boolean> {
    try {
      const text = await this.host.notes.read(note);
      const sections = imageTextSections(text, this.resolverFor(note), this.movedPath);
      // An orphaned section can still contain stale text even if its Screenshot no longer resolves.
      if (sections.size !== countImageText(text)) return false;
      for (const [path, section] of sections) {
        if (section.pending) continue;
        const shot = await this.host.store.screenshotToRead(path);
        const areas = shot && this.textAreas(shot);
        if (!shot || !areas || !sameSource(section, { fingerprint: shot.fingerprint, areas: framesTextAreaKey(areas) })) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Brings the notes' sections up to date, one note after another. Resolves with how many notes changed. */
  async update(
    notes: string[], onProgress: (progress: Progress) => void, prepareRecognition?: () => Promise<void>,
    onFailure?: (path: string) => void, onCleanupFailure?: (note: string) => void,
  ): Promise<IndexResult> {
    this.cancelled = false;
    const changed = new Set<string>();
    let failed = 0;
    let preparation: Promise<void> | undefined;
    const prepare = prepareRecognition && (() => preparation ??= prepareRecognition());
    const result = (): IndexResult => {
      // Only clearStale writes outside this selection. Count confirmed note changes once per run.
      const selected = new Set(notes);
      const cleanedNotes = [...changed].filter((path) => !selected.has(path)).sort();
      return { changed: changed.size - cleanedNotes.length, cleanedNotes, failed };
    };
    try {
      for (const [index, note] of notes.entries()) {
        if (this.cancelled) break;
        onProgress({ done: index, total: notes.length });
        failed += await this.enqueue(() => this.updateNote(note, true, changed, prepare, undefined, onFailure, onCleanupFailure));
      }
    } catch (error) {
      return { ...result(), interrupted: { error } };
    }
    onProgress({ done: notes.length, total: notes.length });
    return result();
  }

  cancel(): void {
    this.cancelled = true;
  }

  /** Whether the last update was stopped before it reached every note. */
  get wasCancelled(): boolean {
    return this.cancelled;
  }

  /** Count, confirm and remove as one queue entry, after the last in-flight write.
   * Declining leaves scheduled background recognition intact. */
  async remove(confirm: (notes: readonly string[], changes?: RemovalChanges) => Promise<boolean>,
    onWriting?: (current: number, total: number) => void): Promise<number | null | InterruptedRemoval> {
    this.cancel();
    return this.enqueue(async () => {
      await this.cleanup;
      let notes = await this.notesWithImageText();
      let changes: RemovalChanges | undefined;
      while (notes.length) {
        if (!await confirm(notes, changes)) return null;
        // Sync or a rename can change the set even while local recognition is paused.
        const latest = await this.notesWithImageText();
        const approved = new Set(notes);
        const added = latest.filter((path) => !approved.has(path));
        if (latest.length === notes.length && !added.length) break;
        const current = new Set(latest);
        changes = { added, excluded: notes.filter((path) => !current.has(path)) };
        notes = latest;
      }
      if (!notes.length) return 0;
      let changed = 0;
      try {
        for (const [index, note] of notes.entries()) {
          // Position in the approved list. Only a successful change counts toward the result.
          onWriting?.(index + 1, notes.length);
          try {
            if (await this.host.notes.process(note, withoutImageText)) changed++;
          } catch (error) {
            // A write can fail after reaching disk. Never describe these notes as untouched.
            return { changed, unconfirmed: notes.slice(index), error };
          }
        }
        return changed;
      } finally {
        // Queued recognition must not put sections back, even after a partial removal.
        this.removalGeneration++;
        for (const { timer } of this.waiting.values()) this.host.clock.clearTimeout(timer);
        this.waiting.clear();
      }
    });
  }

  /** Clear stale sections immediately, even outside Indexed folders. Only recognition waits for typing to settle. */
  screenshotChanged(screenshot: string): Promise<void> {
    if (!this.host.store.isScreenshot(screenshot)) return Promise.resolve();
    const notes = this.host.embeds.notesEmbedding(screenshot);
    if (!notes.length) return Promise.resolve();
    const scheduled = new Map<string, Set<string>>();
    for (const note of notes) {
      if (this.host.indexing() && this.inScope(note)) scheduled.set(note, this.schedule(note));
    }
    this.cleanup = this.cleanup.then(async () => {
      const shot = await this.host.store.screenshotToRead(screenshot);
      const areas = shot && this.textAreas(shot);
      const source = shot && areas ? { fingerprint: shot.fingerprint, areas: framesTextAreaKey(areas) } : null;
      // Only a marker written by this change may be retried automatically. A marker received
      // through sync still waits for Index embedded images (ADR 0010).
      await this.clearStale(screenshot, source, notes, (note) => scheduled.get(note)?.add(screenshot));
    }).catch((error: unknown) => {
      for (const note of notes) this.cleanupFailed(note, error);
    });
    return this.cleanup;
  }

  private cleanupFailed(note: string, error: unknown, report?: (path: string) => void): void {
    console.error(`Editable Screenshots: stale image text could not be cleared in ${note}`, error);
    if (report) report(note);
    else this.host.onCleanupFailed?.(note);
  }

  private async clearStale(
    path: string, source: RecognitionSource | null, notes: string[], onChanged: (note: string) => void,
    onFailure?: (note: string) => void,
  ): Promise<void> {
    for (const note of notes) {
      const resolve = this.resolverFor(note);
      const clear = (text: string) => replaceImageTextSection(
        text, resolve, path, (section) => validSection(section, source), this.movedPath,
      );
      try {
        const text = await this.host.notes.read(note);
        // Avoid processing an unchanged file. Recheck the latest section inside the atomic write.
        if (clear(text) !== text && await this.host.notes.process(note, clear)) onChanged(note);
      } catch (error) {
        this.cleanupFailed(note, error, onFailure);
      }
    }
  }

  /** Remembers which Screenshots every note embeds, before the first edit is reported. */
  learnEmbeds(): void {
    for (const note of this.host.notes.markdownNotes()) this.knownEmbeds.set(note, this.embedsOf(note));
  }

  /**
   * A note changed. When it is in an Indexed folder and now embeds other Screenshots than before, such as after
   * a paste, its sections follow its embeds once its author pauses. Other edits, including the plugin's own
   * writes and removing image text, change nothing.
   */
  noteChanged(note: string): void {
    const embeds = this.embedsOf(note);
    const before = this.knownEmbeds.get(note) ?? '';
    this.knownEmbeds.set(note, embeds);
    if (embeds !== before && this.host.indexing() && this.inScope(note)) this.schedule(note);
  }

  /** A local edit just created its own Pending recognition. The metadata cache may still list the old links. */
  copyEmbedded(note: string, copy: string): void {
    if (this.host.indexing() && this.inScope(note)) this.schedule(note).add(copy);
  }

  noteRenamed(oldPath: string, newPath: string): void {
    const known = this.knownEmbeds.get(oldPath);
    this.knownEmbeds.delete(oldPath);
    if (known !== undefined) this.knownEmbeds.set(newPath, known);
  }

  /** A Screenshot moved: Pending recognition that names an earlier path follows it, through every rename. */
  screenshotRenamed(oldPath: string, newPath: string): void {
    for (const [from, to] of this.movedScreenshots) if (to === oldPath) this.movedScreenshots.set(from, newPath);
    this.movedScreenshots.set(oldPath, newPath);
  }

  // Where a Screenshot named by Pending recognition went, while nothing has taken its old path and it is still there.
  private readonly movedPath: Resolve = (path) => {
    const { notes } = this.host;
    const moved = this.movedScreenshots.get(path);
    if (!moved || notes.exists(path) || !notes.exists(moved)) return null;
    return moved;
  };

  private embedsOf(note: string): string {
    return [...this.host.embeds.screenshotsIn(note)].sort().join('\n');
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.cancelled = true;
    for (const { timer } of this.waiting.values()) this.host.clock.clearTimeout(timer);
    this.waiting.clear();
    if (this.idleTimer !== null) this.host.clock.clearTimeout(this.idleTimer);
    await this.engine.terminate();
  }

  private schedule(note: string): Set<string> {
    const { clock } = this.host;
    const previous = this.waiting.get(note);
    if (previous) clock.clearTimeout(previous.timer);
    const changed = previous?.changed ?? new Set<string>();
    const generation = this.removalGeneration;
    const timer = clock.setTimeout(() => {
      this.waiting.delete(note);
      void this.enqueue(async () => {
        try {
          if (generation !== this.removalGeneration) return;
          await this.cleanup;
          if (this.host.indexing() && this.inScope(note) && await this.needsUpdate(note, false, changed)) {
            await this.updateNote(note, false, new Set(), undefined, changed);
          }
        } catch (error) {
          console.error(`Editable Screenshots: the image text of ${note} could not be updated`, error);
        }
      });
    }, settleDelay);
    this.waiting.set(note, { timer, changed });
    return changed;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private resolverFor(note: string): Resolve {
    return (link) => this.host.embeds.screenshotFor(link, note);
  }

  // The section to write without OCR. An undefined result means the Screenshot needs to be read.
  private sectionWithoutRecognition(
    section: ImageText | undefined, source: RecognitionSource, languages: string, refreshOlder: boolean, retryPending = false,
  ): ImageText | undefined {
    if (!section) return undefined;
    if (section.recognition > recognitionVersion) return validSection(section, source) ?? undefined;
    if (section.pending) return refreshOlder || retryPending ? undefined : section;
    if (sameSource(section, source) && sameLanguages(section.languages, languages)
      && (!refreshOlder || section.recognition === recognitionVersion)) return section;
    return undefined;
  }

  // Whether the note's sections differ from what its embeds call for, counting unread text as different.
  private async needsUpdate(note: string, refreshOlder: boolean, retryPending?: Set<string>): Promise<boolean> {
    const text = await this.host.notes.read(note);
    const resolve = this.resolverFor(note);
    const existing = imageTextSections(text, resolve, this.movedPath);
    const languages = this.languages().join('+');
    const current = new Map<string, ImageText | null>();
    for (const path of embeddedScreenshots(text, resolve)) {
      const shot = await this.host.store.screenshotToRead(path);
      if (!shot) {
        current.set(path, null);
        continue;
      }
      const section = existing.get(path);
      if (!section && !this.host.areasOnly()) continue;
      const { fingerprint } = shot;
      const textAreas = this.textAreas(shot);
      // Nothing to read: no section, and no Pending recognition either (ADR 0018).
      if (!textAreas) {
        current.set(path, null);
        continue;
      }
      if (!section) continue;
      const areas = framesTextAreaKey(textAreas);
      const retained = this.sectionWithoutRecognition(section, { fingerprint, areas }, languages, refreshOlder, retryPending?.has(path));
      if (retained) current.set(path, retained);
    }
    return withImageText(text, resolve, (path) => (current.has(path) ? current.get(path)! : unread), this.movedPath) !== text;
  }

  private async updateNote(
    note: string, refreshOlder: boolean, changed: Set<string>, prepareRecognition?: () => Promise<void>, retryPending = new Set<string>(),
    onFailure?: (path: string) => void, onCleanupFailure?: (note: string) => void,
  ): Promise<number> {
    await this.cleanup;
    if (!this.host.indexing() || !this.inScope(note)) return 0;
    const { store, notes } = this.host;
    const text = await notes.read(note);
    const resolve = this.resolverFor(note);
    const existing = imageTextSections(text, resolve, this.movedPath);
    const codes = this.languages();
    const languages = codes.join('+');
    const contents = new Map<string, ImageText>();
    const observed = new Map<string, RecognitionSource>();
    const skipped = new Set<string>();
    // Embeds that are no Screenshot to read, such as an animated image the plugin did not make (ADR 0014).
    const unreadable = new Set<string>();
    let failed = 0;
    let read = false;
    for (const path of embeddedScreenshots(text, resolve)) {
      const shot = await store.screenshotToRead(path);
      const textAreas = shot && this.textAreas(shot);
      const source = shot && textAreas ? { fingerprint: shot.fingerprint, areas: framesTextAreaKey(textAreas) } : null;
      const section = existing.get(path);
      // Manual indexing can discover a changed Screenshot without a vault event. Clear it everywhere
      // before waiting for Language data or OCR, including when several notes share the same image.
      if (!source || !section || (!section.pending && !sameSource(section, source))) {
        const affected = new Set(this.host.embeds.notesEmbedding(path));
        if (section) affected.add(note);
        else affected.delete(note);
        await this.clearStale(path, source, [...affected], (affectedNote) => {
          changed.add(affectedNote);
          if (affectedNote === note) retryPending.add(path);
        }, onCleanupFailure);
      }
      if (!shot || !textAreas || !source) {
        (shot ? skipped : unreadable).add(path);
        continue;
      }
      const { bytes, type, fingerprint } = shot;
      observed.set(path, source);
      const retained = this.sectionWithoutRecognition(section, source, languages, refreshOlder, retryPending.has(path));
      if (retained) {
        contents.set(path, retained);
        continue;
      }
      try {
        read = true;
        await prepareRecognition?.();
        if (!this.host.indexing() || !this.inScope(note)) return failed;
        const recognized = await this.recognize(bytes, type, fingerprint, codes, textAreas);
        contents.set(path, { ...source, languages, recognition: recognitionVersion, text: recognized });
      } catch (error) {
        failed++;
        onFailure?.(path);
        console.error(`Editable Screenshots: the text of ${path} could not be recognized`, error);
      }
    }
    if (!read && withImageText(text, resolve, (path) => contents.get(path) ?? null, this.movedPath) === text) return failed;
    // Recognition can take long enough for both the Screenshot and note to change. Check the image bytes again
    // before comparing them with the latest section inside the write. A Screenshot with nothing to read stays so
    // only while it still has nothing to read, and one that can't be read loses its text only while it still can't.
    const sources = new Map<string, RecognitionSource | null>();
    for (const path of [...observed.keys(), ...skipped, ...unreadable]) {
      const shot = await store.screenshotToRead(path);
      if (!shot) {
        if (unreadable.has(path)) sources.set(path, null);
        continue;
      }
      const textAreas = this.textAreas(shot);
      sources.set(path, textAreas && { fingerprint: shot.fingerprint, areas: framesTextAreaKey(textAreas) });
    }
    if (!this.host.indexing() || !this.inScope(note)) return failed;
    const written = await notes.process(note, (current) => {
      const latest = imageTextSections(current, resolve, this.movedPath);
      return withImageText(current, resolve, (path) => {
        const section = latest.get(path);
        const source = sources.get(path);
        if (source === null) return null;
        if (!source) return section ?? null;
        const retained = this.sectionWithoutRecognition(section, source, languages, refreshOlder, retryPending.has(path));
        if (retained) return retained;
        const before = observed.get(path);
        const fresh = before && sameSource(before, source) ? contents.get(path) : undefined;
        return fresh ?? (section && validSection(section, source)) ?? null;
      }, this.movedPath);
    });
    if (written) changed.add(note);
    return failed;
  }

  // The Text areas to read a Screenshot within, or null when it has nothing to read.
  private textAreas(shot: ScreenshotToRead): (Rect[] | null)[] | null {
    return areasToRead(shot.textAreas, this.host.areasOnly());
  }

  // A Screenshot sequence is read Frame by Frame, each as the note shows it (ADR 0007), within its own Text areas.
  private async recognize(
    bytes: ArrayBuffer, type: string, fingerprint: string, codes: string[], areas: (Rect[] | null)[],
  ): Promise<string> {
    const key = `${fingerprint}|${codes.join('+')}|${framesTextAreaKey(areas)}`;
    const known = this.recognized.get(key);
    if (known !== undefined) return known;
    const read = (image: Blob, frameAreas: Rect[] | null) => this.engine.recognize(image, codes, (code) => this.store.get(code), frameAreas);
    return this.withEngine(async () => {
      const view = new Uint8Array(bytes);
      const text = isAnimatedWebp(view)
        ? joinFrameTexts(await Promise.all(demuxFrames(view).map((frame, index) =>
          read(new Blob([frame.image], { type: 'image/webp' }), areas[index] ?? null))))
        : tidyText(await read(new Blob([bytes], { type }), areas[0] ?? null));
      this.recognized.set(key, text);
      return text;
    });
  }

  // An extraction may queue while indexing a sequence. Release the worker only after both finish.
  private async withEngine(read: () => Promise<string>): Promise<string> {
    const { clock } = this.host;
    if (this.idleTimer !== null) clock.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.readers++;
    try {
      return await read();
    } finally {
      if (--this.readers === 0 && !this.destroyed) this.idleTimer = clock.setTimeout(() => {
        this.idleTimer = null;
        void this.engine.terminate();
      }, idleTimeout);
    }
  }
}
