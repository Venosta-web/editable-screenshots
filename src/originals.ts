// Where a Screenshot's Originals are kept: read, written, moved, paired and thrown away. A plain Screenshot keeps one
// Original and its marks JSON; a Screenshot sequence keeps a folder with each Frame's Original and `sequence.json`
// (ADR 0014). Callers ask for a Screenshot's Originals by its path and never need to know which kind it is. The
// Screenshot itself, and anything else Obsidian should see change, goes through the host.
import type { DataAdapter } from 'obsidian';
import type { EditedFrame, ScreenshotFrames, Shot } from './editor';
import {
  baseName, framesPaths, imageType, isSequenceRecord, originalForMarks, originalPaths, originalPathsForFrames, parentPath,
  pastedExtensions, screenshotForFrames, screenshotForOriginal, sequencePathFor, sequenceRecordIn, sequenceRecordName,
  type ClearOriginal, type FramesPaths, type OriginalPaths,
} from './files';
import { fingerprintOf } from './fingerprint';
import { strings } from './i18n';
import {
  cropOf, emptyAnnotations, pixelationKey, pixelations, readAnnotations, readRecord, screenshotTextAreas, serializeAnnotations,
  type Annotations, type Rect, type Size,
} from './marks';
import { burnPixelation, reencode, renderFrame, renderShot, type MarkStyle } from './render';
import {
  defaultInterval, firstStepNumbers, fitToImage, frameTextAreas, newFrameId, readSequence, sequenceLayout, serializeSequence,
  type FrameRecord, type SequenceRecord,
} from './sequence';
import type { Pixelation } from './settings';
import type { StepStyle } from './stepStyle';
import { demuxFrames, muxAnimated } from './webp';

// How long the Original of a deleted Screenshot waits for the Screenshot to reappear under another name, as an
// outside rename does: Obsidian reports one as a delete followed by a create.
export const deleteGrace = 5000;
// How old the index of Fingerprints may get before a miss rebuilds it.
const indexMaxAge = 10_000;

/** The parts of the vault's adapter the Originals need. A folder of Originals may be hidden, which the Vault API does not see. */
export type OriginalsAdapter = Pick<DataAdapter,
  'exists' | 'stat' | 'list' | 'read' | 'readBinary' | 'write' | 'writeBinary' | 'mkdir' | 'rename' | 'copy' | 'remove' | 'rmdir'
  | 'trashLocal' | 'trashSystem'>;

export interface OriginalsHost {
  adapter: OriginalsAdapter;
  /** The vault's config folder, never searched for Originals. */
  configDir: string;
  /** Obsidian's "Deleted files" setting. Anything unknown means the system trash. */
  trashOption(): unknown;
  /** The name of the folders of Originals. */
  folderName(): string;
  pixelation(): Pixelation;
  /** The Default step style, for Step markers saved without one. */
  stepStyle(): StepStyle;
  /** The user's mark colour, for highlights and arrows saved without a colour of their own. */
  markColour(): string;
  markStyle(): MarkStyle;
  /** The Screenshot itself, read and written through the Vault so Obsidian sees it change. */
  readScreenshot(path: string): Promise<ArrayBuffer>;
  writeScreenshot(path: string, bytes: ArrayBuffer): Promise<void>;
  /** Renames a Screenshot and updates the links to it. */
  renameScreenshot(path: string, target: string): Promise<void>;
  /** Whether a Screenshot is in the vault under this path. */
  hasScreenshot(path: string): boolean;
  notice(message: string): void;
}

/** What Restore draws a Screenshot again from after an Outside edit: its Original, or a Screenshot sequence's Frames. */
export type RestoreSource = 'original' | 'frames';

/** What a Screenshot's Originals say about the Screenshot as it is now. */
export interface SavedState {
  /** Where the saved Screenshot can be drawn again from. */
  from: RestoreSource;
  /** The Screenshot no longer matches the Fingerprint it was last saved with. */
  outsideEdit: boolean;
}

export interface BurnResult {
  /** How many Originals, Frames' included, had their pixelation burned in. */
  burned: number;
  failed: boolean;
}

export interface MoveResult {
  /** How many Originals moved, each Frame's counting as one. */
  moved: number;
  /** Files and Screenshot sequences left behind because the new folder already had one of that name. */
  conflicts: number;
  failed: boolean;
}

interface HeldOriginal {
  originals: ScreenshotOriginals;
  fingerprint: string | null;
  timer: number;
}

const unbounded = { width: Infinity, height: Infinity };
const vaultPath = (path: string) => path.replace(/^\/+/, '');

async function imageSize(bytes: ArrayBuffer): Promise<Size> {
  const image = await createImageBitmap(new Blob([bytes]));
  const size = { width: image.width, height: image.height };
  image.close();
  return size;
}

// File work shared by every Screenshot's Originals, and the index of Fingerprints.
class Store {
  // Marks JSON and `sequence.json` by Fingerprint, for finding the Original of a renamed Screenshot or a Screenshot copy.
  index: { built: number; entries: Map<string, string> } | null = null;

  constructor(readonly host: OriginalsHost) {}

  get adapter(): OriginalsAdapter {
    return this.host.adapter;
  }

  async mkdir(folder: string): Promise<void> {
    if (!(await this.adapter.exists(folder))) await this.adapter.mkdir(folder);
  }

  // A file or folder, into the trash Obsidian is set to use. Nothing happens when it is not there.
  async trash(path: string): Promise<void> {
    const { adapter } = this;
    const stat = await adapter.stat(path);
    if (!stat) return;
    const option = this.host.trashOption();
    if (option === 'none') await (stat.type === 'folder' ? adapter.rmdir(path, true) : adapter.remove(path));
    else if (option === 'local') await adapter.trashLocal(path);
    else if (!(await adapter.trashSystem(path))) await adapter.trashLocal(path);
  }

  async pruneFolder(folder: string): Promise<void> {
    const { adapter } = this;
    if (!(await adapter.exists(folder))) return;
    const { files, folders } = await adapter.list(folder);
    // Recursive although the folder is empty: Obsidian's non-recursive rmdir fails on a folder with EISDIR.
    if (!files.length && !folders.length) await adapter.rmdir(folder, true);
  }

  private async copyFolder(from: string, to: string): Promise<void> {
    await this.mkdir(to);
    for (const file of (await this.adapter.list(from)).files) {
      const path = vaultPath(file);
      await this.adapter.copy(path, `${to}/${baseName(path)}`);
    }
  }

  async relocate(from: OriginalPaths, to: OriginalPaths, how: 'move' | 'copy'): Promise<void> {
    const { adapter } = this;
    try {
      for (const key of ['image', 'marks'] as const) {
        if (from[key] === to[key] || !(await adapter.exists(from[key]))) continue;
        await this.mkdir(to.folder);
        if (how === 'copy') await adapter.copy(from[key], to[key]);
        else await adapter.rename(from[key], to[key]);
      }
      const frames = { from: framesPaths(from)?.folder, to: framesPaths(to)?.folder };
      if (frames.from && frames.to && frames.from !== frames.to && await adapter.exists(frames.from)) {
        await this.mkdir(to.folder);
        if (how === 'copy') await this.copyFolder(frames.from, frames.to);
        else await adapter.rename(frames.from, frames.to);
      }
      if (how === 'move') await this.pruneFolder(from.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved', error);
      this.host.notice(strings().moveOriginalFailed(baseName(screenshotForOriginal(to.image))));
    }
  }

  // Into the trash Obsidian is set to use, so a deleted Screenshot's marks can still be recovered.
  async trashOriginal(paths: OriginalPaths): Promise<void> {
    try {
      for (const path of [paths.image, paths.marks, framesPaths(paths)?.folder]) if (path) await this.trash(path);
      await this.pruneFolder(paths.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved to the trash', error);
    }
  }

  // A plain Screenshot's Original and marks JSON, deleted for good: what they kept is in the Screenshot now.
  async removeOriginal(paths: OriginalPaths): Promise<void> {
    const { adapter } = this;
    try {
      for (const key of ['image', 'marks'] as const) if (await adapter.exists(paths[key])) await adapter.remove(paths[key]);
      await this.pruneFolder(paths.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be deleted', error);
    }
  }

  // Every folder with this name, hidden ones included, outside the config folder and Git's.
  async findFolders(name: string): Promise<string[]> {
    const { adapter } = this;
    const skip = new Set([this.host.configDir, '.git', '.trash', 'node_modules']);
    const found: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      const { folders } = await adapter.list(folder);
      for (const child of folders) {
        const path = vaultPath(child);
        const name_ = baseName(path);
        if (!parentPath(path) && skip.has(name_)) continue;
        if (name_ === name) found.push(path);
        else await walk(path);
      }
    };
    await walk('/');
    return found;
  }

  // The `sequence.json` of each Screenshot sequence among the subfolders of a folder of Originals.
  async sequenceRecords(folders: string[]): Promise<string[]> {
    const records: string[] = [];
    for (const folder of folders) {
      const record = sequenceRecordIn(vaultPath(folder));
      if (isSequenceRecord(record) && await this.adapter.exists(record)) records.push(record);
    }
    return records;
  }

  async buildIndex(): Promise<{ built: number; entries: Map<string, string> }> {
    const { adapter } = this;
    const entries = new Map<string, string>();
    for (const folder of await this.findFolders(this.host.folderName())) {
      const { files, folders } = await adapter.list(folder);
      for (const file of files) {
        const path = vaultPath(file);
        if (!path.endsWith('.json')) continue;
        const { fingerprint } = readRecord(await adapter.read(path));
        if (fingerprint) entries.set(fingerprint, path);
      }
      for (const record of await this.sequenceRecords(folders)) {
        const fingerprint = readSequence(await adapter.read(record))?.fingerprint;
        if (fingerprint) entries.set(fingerprint, record);
      }
    }
    this.index = { built: Date.now(), entries };
    return this.index;
  }

  // The marks JSON or `sequence.json` saved with this Fingerprint, wherever it is.
  async findByFingerprint(fingerprint: string): Promise<string | null> {
    let index = this.index ?? await this.buildIndex();
    let marks = index.entries.get(fingerprint);
    if (marks && !(await this.adapter.exists(marks))) marks = undefined;
    if (!marks && Date.now() - index.built > indexMaxAge) {
      index = await this.buildIndex();
      marks = index.entries.get(fingerprint);
    }
    return marks ?? null;
  }

  // Records where the Original with this Fingerprint now is: a Screenshot sequence's `sequence.json`, or marks JSON.
  async indexOriginal(fingerprint: string, paths: OriginalPaths): Promise<void> {
    if (!this.index) return;
    const frames = framesPaths(paths);
    const sequence = frames && await this.adapter.exists(frames.record);
    this.index.entries.set(fingerprint, sequence ? frames.record : paths.marks);
  }

  remember(fingerprint: string, record: string): void {
    this.index?.entries.set(fingerprint, record);
  }
}

/**
 * The Originals of one Screenshot: its own Original and marks JSON, or, for a Screenshot sequence, its Frames'
 * Originals and `sequence.json`. Which of the two it is, is read from the vault each time it matters.
 */
export class ScreenshotOriginals {
  constructor(private readonly store: Store, private path: string, private readonly folderName: string) {}

  /** The Screenshot's path, which changes when saving makes it a Screenshot sequence with a new extension. */
  get screenshot(): string {
    return this.path;
  }

  private get paths(): OriginalPaths {
    return originalPaths(this.path, this.folderName);
  }

  private get adapter(): OriginalsAdapter {
    return this.store.adapter;
  }

  private get host(): OriginalsHost {
    return this.store.host;
  }

  // The Screenshot sequence the Screenshot is, from its `sequence.json`; null for a plain Screenshot.
  private async sequence(): Promise<{ frames: FramesPaths; record: SequenceRecord } | null> {
    const frames = framesPaths(this.paths);
    if (!frames || !(await this.adapter.exists(frames.record))) return null;
    const record = readSequence(await this.adapter.read(frames.record), this.host.stepStyle(), this.host.markColour());
    return record ? { frames, record } : null;
  }

  /** Whether the Screenshot already has an Original of its own, as a plain Screenshot or a Screenshot sequence. */
  async exists(): Promise<boolean> {
    const frames = framesPaths(this.paths);
    return await this.adapter.exists(this.paths.image) || Boolean(frames && await this.adapter.exists(frames.record));
  }

  /** A Screenshot sequence the editor made, rather than an animated image from elsewhere. */
  async isSequence(): Promise<boolean> {
    const frames = framesPaths(this.paths);
    return Boolean(frames && await this.adapter.exists(frames.record));
  }

  /**
   * Whether the Screenshot, whose bytes have this Fingerprint, still looks as the editor last saved it. Null when
   * there is nothing to compare with. Marks saved before Fingerprints existed are trusted to match.
   */
  async check(fingerprint: string): Promise<SavedState | null> {
    const sequence = await this.sequence();
    if (sequence) {
      const saved = sequence.record.fingerprint;
      return { from: 'frames', outsideEdit: Boolean(saved) && saved !== fingerprint };
    }
    const { image, marks } = this.paths;
    if (!(await this.adapter.exists(image)) || !(await this.adapter.exists(marks))) return null;
    const saved = readRecord(await this.adapter.read(marks)).fingerprint;
    return { from: 'original', outsideEdit: Boolean(saved) && saved !== fingerprint };
  }

  /** Puts a Screenshot sequence's Frames in the trash, keeping an Outside edit made over them. */
  async dropFrames(): Promise<void> {
    const frames = framesPaths(this.paths);
    if (frames) await this.store.trash(frames.folder);
  }

  /**
   * The Text areas the Screenshot's text is read from, one entry per Frame (a plain Screenshot has one), in the
   * pixels of the image the note shows; null for a Frame read whole. After an Outside edit the marks no longer
   * describe the image, so it is read whole too, as it is with no entries at all.
   */
  async textAreas(fingerprint: string): Promise<(Rect[] | null)[]> {
    const sequence = await this.sequence();
    if (sequence) return this.sequenceTextAreas(sequence.frames.folder, sequence.record, fingerprint);
    const { marks } = this.paths;
    if (!(await this.adapter.exists(marks))) return [];
    const text = await this.adapter.read(marks);
    const saved = readRecord(text).fingerprint;
    if (saved && saved !== fingerprint) return [];
    return [screenshotTextAreas(readAnnotations(text, unbounded))];
  }

  // Each Frame's Text areas, moved to where the Frame sits on the sequence's canvas.
  private async sequenceTextAreas(folder: string, sequence: SequenceRecord, fingerprint: string): Promise<(Rect[] | null)[]> {
    if (sequence.fingerprint && sequence.fingerprint !== fingerprint) return [];
    if (!sequence.frames.some((frame) => frame.state.textAreas.length)) return [];
    const [first] = demuxFrames(new Uint8Array(await this.host.readScreenshot(this.path)));
    if (!first) return [];
    const canvas = { width: first.width, height: first.height };
    const areas: (Rect[] | null)[] = [];
    for (const frame of sequence.frames) {
      if (!frame.state.textAreas.length) {
        areas.push(null);
        continue;
      }
      const { crop } = frame.state;
      const shown = crop ? { width: crop.w, height: crop.h } : await imageSize(await this.adapter.readBinary(`${folder}/${frame.original}`));
      areas.push(frameTextAreas(frame.state, shown, canvas));
    }
    return areas;
  }

  /** The Frames the editor opens: a Screenshot sequence's, or a plain Screenshot's one, from its Original if it has one. */
  async load(): Promise<ScreenshotFrames> {
    const sequence = await this.loadSequence();
    if (sequence) return sequence;
    const { adapter } = this;
    const paths = this.paths;
    const hasOriginal = await adapter.exists(paths.image);
    const bytes = hasOriginal ? await adapter.readBinary(paths.image) : await this.host.readScreenshot(this.path);
    const type = imageType(this.path);
    const image = await createImageBitmap(new Blob([bytes], { type }));
    let state: Annotations = emptyAnnotations();
    let burnedAreas: string | null = null;
    if (hasOriginal && await adapter.exists(paths.marks)) {
      const text = await adapter.read(paths.marks);
      state = readAnnotations(text, image, this.host.stepStyle(), this.host.markColour());
      if (readRecord(text).burned) burnedAreas = pixelationKey(state);
    }
    return { frames: [{ id: null, bytes, type, image, hasOriginal, state, burnedAreas }], interval: defaultInterval };
  }

  // The Frames of a Screenshot sequence, or null when the Screenshot is not one. A Frame whose Original is missing is
  // left out.
  private async loadSequence(): Promise<ScreenshotFrames | null> {
    const { adapter } = this;
    const saved = await this.sequence();
    if (!saved) return null;
    const { frames: paths, record } = saved;
    const frames: Shot[] = [];
    try {
      for (const frame of record.frames) {
        const path = `${paths.folder}/${frame.original}`;
        if (!(await adapter.exists(path))) {
          console.warn(`Editable Screenshots: the Original of a Frame is missing: ${path}`);
          continue;
        }
        const bytes = await adapter.readBinary(path);
        const type = imageType(frame.original);
        const image = await createImageBitmap(new Blob([bytes], { type }));
        const state = fitToImage(frame.state, image);
        frames.push({ id: frame.id, bytes, type, image, hasOriginal: true, state, burnedAreas: frame.burned ? pixelationKey(state) : null });
      }
    } catch (error) {
      for (const frame of frames) frame.image.close();
      throw error;
    }
    return frames.length ? { frames, interval: record.interval } : null;
  }

  /**
   * Saves the Screenshot as edited. Two Frames or more make a Screenshot sequence; one Frame is a plain Screenshot,
   * whatever it was before. Updates each Shot's id and whether it has an Original now.
   */
  async save(edited: ScreenshotFrames<EditedFrame>): Promise<void> {
    const [first] = edited.frames;
    if (!first) return;
    if (edited.frames.length > 1) return this.writeSequence(edited);
    const { shot, state } = first;
    if (shot.id === null) return this.writePlain(shot, state);
    // The last Frame of a Screenshot sequence becomes the Screenshot's own Original, in the Screenshot's format.
    const type = imageType(this.path);
    const bytes = shot.type === type ? shot.bytes : await reencode(shot.image, type, strings().renderFailed);
    await this.writePlain({ ...shot, id: null, bytes, type, hasOriginal: false }, state);
    await this.dropFrames();
  }

  /** Draws the Screenshot again from its Originals and marks, discarding an Outside edit. */
  async restore(): Promise<void> {
    const shots = await this.load();
    try {
      await this.save({ frames: shots.frames.map((shot) => ({ shot, state: shot.state })), interval: shots.interval });
    } finally {
      for (const shot of shots.frames) shot.image.close();
    }
  }

  private async writePlain(shot: Shot, state: Annotations): Promise<void> {
    if (!state.crop && !state.marks.length && !state.textAreas.length) {
      // Nothing left to keep apart: the Original becomes the embedded image again.
      await this.host.writeScreenshot(this.path, shot.bytes);
      await this.store.removeOriginal(this.paths);
      shot.hasOriginal = false;
    } else {
      await this.writeScreenshot(shot, state);
    }
  }

  // Renders first and writes the marks JSON with its Fingerprint last, so a save that fails partway shows up as an
  // Outside edit instead of marks that disagree with the image (ADR 0002).
  private async writeScreenshot(shot: Shot, state: Annotations): Promise<void> {
    const { adapter, host } = this;
    const paths = this.paths;
    const style = host.markStyle();
    const type = imageType(this.path);
    const failure = strings().renderFailed;
    const rendered = await renderShot(shot.image, state, style, type, failure);
    let original = shot.hasOriginal ? null : shot.bytes;
    let burned = !pixelations(state).length || shot.burnedAreas === pixelationKey(state);
    if (host.pixelation() === 'secure' && !burned) {
      original = await burnPixelation(shot.image, state, style, type, failure);
      burned = true;
    }
    await this.store.mkdir(paths.folder);
    if (original) await adapter.writeBinary(paths.image, original);
    shot.hasOriginal = true;
    await host.writeScreenshot(this.path, rendered);
    const fingerprint = await fingerprintOf(rendered);
    await adapter.write(paths.marks, serializeAnnotations(state, { fingerprint, burned }));
    this.store.remember(fingerprint, paths.marks);
  }

  // A Screenshot sequence: each Frame's Original in the sequence's folder, the animated WebP, and `sequence.json` with
  // its Fingerprint last (ADR 0002, 0014). Everything is rendered before anything is written, so a failed render
  // leaves the Screenshot as it was. A Screenshot that becomes one is then renamed to `.webp`, and its own Original
  // moves in as a Frame.
  private async writeSequence(edited: ScreenshotFrames<EditedFrame>): Promise<void> {
    const { adapter, host } = this;
    const style = host.markStyle();
    const failure = strings().renderFailed;
    const layout = sequenceLayout(edited.frames.map(({ shot, state }) => {
      const crop = cropOf(state, shot.image);
      return { width: crop.w, height: crop.h };
    }));
    const firstSteps = firstStepNumbers(edited.frames.map(({ state }) => state));
    const taken = new Set(edited.frames.flatMap(({ shot }) => (shot.id ? [shot.id] : [])));
    const records: FrameRecord[] = [];
    const originalBytes: (ArrayBuffer | null)[] = [];
    const stills: Uint8Array[] = [];
    for (const [index, { shot, state }] of edited.frames.entries()) {
      const id = shot.id ?? newFrameId(taken);
      taken.add(id);
      const original = `${id}.${pastedExtensions.get(shot.type) ?? 'png'}`;
      // A Frame of this sequence already has its Original here; a new one, or the Screenshot's own, does not.
      let bytes = shot.id !== null && shot.hasOriginal ? null : shot.bytes;
      let burned = !pixelations(state).length || shot.burnedAreas === pixelationKey(state);
      if (host.pixelation() === 'secure' && !burned) {
        bytes = await burnPixelation(shot.image, state, style, shot.type, failure);
        burned = true;
      }
      originalBytes.push(bytes);
      const offset = layout.offsets[index] ?? { x: 0, y: 0 };
      const firstStep = firstSteps[index] ?? 1;
      stills.push(new Uint8Array(await renderFrame(shot.image, state, style, { canvas: layout.canvas, offset, firstStep }, failure)));
      records.push({ id, original, state, burned });
    }
    const rendered = muxAnimated(stills, layout.canvas, edited.interval);

    const before = this.path;
    if (!/\.webp$/i.test(before)) {
      const name = baseName(before);
      const stem = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name;
      const target = await sequencePathFor(parentPath(before), stem, (path) => adapter.exists(path));
      await host.renameScreenshot(before, target);
      this.path = target;
    }
    const originals = this.paths;
    const paths = framesPaths(originals);
    if (!paths) throw new Error(`${this.path} is not a WebP image`);
    await this.store.mkdir(originals.folder);
    await this.store.mkdir(paths.folder);
    for (const [index, { shot }] of edited.frames.entries()) {
      const record = records[index]!;
      const bytes = originalBytes[index];
      if (bytes) await adapter.writeBinary(`${paths.folder}/${record.original}`, bytes);
      shot.id = record.id;
      shot.hasOriginal = true;
    }
    await host.writeScreenshot(this.path, rendered.buffer);
    const fingerprint = await fingerprintOf(rendered.buffer);
    await adapter.write(paths.record, serializeSequence({ interval: edited.interval, fingerprint, frames: records }));
    this.store.remember(fingerprint, paths.record);
    // Frames removed in the editor, and the Screenshot's own Original now that it is a Frame. An Original a plugin
    // version without Screenshot sequences wrote beside a restored one goes too.
    await this.trashUnusedFrames(paths.folder, new Set(records.map((record) => record.original)));
    await this.store.removeOriginal(originalPaths(before, this.folderName));
    if (before !== this.path) await this.store.removeOriginal(originals);
  }

  private async trashUnusedFrames(folder: string, keep: Set<string>): Promise<void> {
    for (const file of (await this.adapter.list(folder)).files) {
      const path = vaultPath(file);
      const name = baseName(path);
      if (name !== sequenceRecordName && !keep.has(name)) await this.store.trash(path);
    }
  }

  /** Moves or copies these Originals to the Screenshot at `target`. Failures are logged and shown, not thrown. */
  async moveTo(target: string, how: 'move' | 'copy' = 'move'): Promise<void> {
    await this.store.relocate(this.paths, originalPaths(target, this.folderName), how);
  }

  /** Into the trash Obsidian is set to use, so a deleted Screenshot's marks can still be recovered. */
  async trash(): Promise<void> {
    await this.store.trashOriginal(this.paths);
  }

  /**
   * The Fingerprint the Screenshot was last saved with, from `sequence.json` or the marks JSON; null when it has
   * none. Undefined when the Screenshot has no Originals at all.
   */
  async savedFingerprint(): Promise<string | null | undefined> {
    const sequence = await this.sequence();
    if (sequence) return sequence.record.fingerprint;
    const { image, marks } = this.paths;
    const hasMarks = await this.adapter.exists(marks);
    if (!hasMarks && !(await this.adapter.exists(image))) return undefined;
    return hasMarks ? readRecord(await this.adapter.read(marks)).fingerprint : null;
  }
}

/** Every Screenshot's Originals in the vault. */
export class Originals {
  private readonly store: Store;
  // Originals of deleted Screenshots, by the Screenshot's old path, waiting for it to reappear.
  private readonly held = new Map<string, HeldOriginal>();
  // Screenshots that appeared lately, by path, with the time they appeared. An outside rename may be reported with
  // the create before the delete, so the Original of a deleted Screenshot looks for its image among these too.
  private readonly recentCreates = new Map<string, number>();

  constructor(host: OriginalsHost) {
    this.store = new Store(host);
  }

  private get host(): OriginalsHost {
    return this.store.host;
  }

  /** The Originals of the Screenshot at this path, in the folder of Originals beside it. */
  of(path: string): ScreenshotOriginals {
    return new ScreenshotOriginals(this.store, path, this.host.folderName());
  }

  /**
   * A Screenshot without an Original may be a renamed or copied one: an Original whose Fingerprint matches its bytes
   * is moved to it when its own Screenshot is gone, or copied when that still exists (a Screenshot copy).
   */
  async pair(path: string): Promise<void> {
    const { adapter } = this.store;
    const fingerprint = await fingerprintOf(await this.host.readScreenshot(path));
    const marks = await this.store.findByFingerprint(fingerprint);
    if (!marks) return;
    let from: OriginalPaths;
    let source: string;
    if (isSequenceRecord(marks)) {
      source = screenshotForFrames(marks);
      from = originalPathsForFrames(marks);
    } else {
      const folder = parentPath(marks);
      const { files } = await adapter.list(folder);
      const image = originalForMarks(marks, files.map(vaultPath));
      if (!image) return;
      source = screenshotForOriginal(image);
      from = { folder, image, marks };
    }
    const copy = source !== path && await adapter.exists(source);
    const to = originalPaths(path, this.host.folderName());
    await this.store.relocate(from, to, copy ? 'copy' : 'move');
    await this.store.indexOriginal(fingerprint, to);
  }

  /** The Screenshot was deleted, or renamed outside Obsidian: its Original waits briefly before going to the trash. */
  async hold(path: string): Promise<void> {
    const originals = this.of(path);
    const fingerprint = await originals.savedFingerprint();
    if (fingerprint === undefined) return;
    if (fingerprint) {
      for (const [created, time] of this.recentCreates) {
        if (Date.now() - time > deleteGrace || created === path || !this.host.hasScreenshot(created)) continue;
        if (await this.of(created).exists() || await fingerprintOf(await this.host.readScreenshot(created)) !== fingerprint) continue;
        this.recentCreates.delete(created);
        await this.claim(originals, created, fingerprint);
        return;
      }
    }
    const timer = window.setTimeout(() => {
      this.held.delete(path);
      // Back under the same name, as after a Git checkout: nothing to throw away.
      if (this.host.hasScreenshot(path)) return;
      void originals.trash();
    }, deleteGrace);
    this.held.set(path, { originals, fingerprint, timer });
  }

  /** A Screenshot appeared. One whose bytes match a held Original is the same Screenshot under another name. */
  async created(path: string): Promise<void> {
    const now = Date.now();
    for (const [created, time] of this.recentCreates) if (now - time > deleteGrace) this.recentCreates.delete(created);
    this.recentCreates.set(path, now);
    if (!this.held.size) return;
    const same = this.held.get(path);
    if (same) {
      window.clearTimeout(same.timer);
      this.held.delete(path);
      return;
    }
    if (await this.of(path).exists()) return;
    const fingerprint = await fingerprintOf(await this.host.readScreenshot(path));
    for (const [old, held] of this.held) {
      if (held.fingerprint !== fingerprint) continue;
      window.clearTimeout(held.timer);
      this.held.delete(old);
      await this.claim(held.originals, path, fingerprint);
      return;
    }
  }

  private async claim(originals: ScreenshotOriginals, path: string, fingerprint: string): Promise<void> {
    await originals.moveTo(path);
    await this.store.indexOriginal(fingerprint, originalPaths(path, this.host.folderName()));
  }

  /** Stops waiting for deleted Screenshots. A held Original stays where it is; pairing by Fingerprint still finds it later. */
  dispose(): void {
    for (const held of this.held.values()) window.clearTimeout(held.timer);
    this.held.clear();
  }

  /** Every folder of Originals with this name, hidden ones included, outside the config folder and Git's. */
  findFolders(name: string): Promise<string[]> {
    return this.store.findFolders(name);
  }

  /** Each Original whose pixelation is not burned in yet, a Frame's of a Screenshot sequence included. */
  async findClear(): Promise<ClearOriginal[]> {
    const { adapter } = this.store;
    const clear: ClearOriginal[] = [];
    for (const folder of await this.findFolders(this.host.folderName())) {
      const { files, folders } = await adapter.list(folder);
      for (const file of files) {
        const path = vaultPath(file);
        if (!path.endsWith('.json')) continue;
        const text = await adapter.read(path);
        if (!readRecord(text).burned && pixelations(readAnnotations(text, unbounded)).length) clear.push({ marks: path });
      }
      for (const record of await this.store.sequenceRecords(folders)) {
        for (const frame of readSequence(await adapter.read(record))?.frames ?? []) {
          if (!frame.burned && pixelations(frame.state).length) clear.push({ record, frameId: frame.id });
        }
      }
    }
    return clear;
  }

  /** Burns the pixelation of these Originals into their pixels. The Screenshots themselves do not change. */
  async burnIn(originals: ClearOriginal[]): Promise<BurnResult> {
    let burned = 0;
    let failed = false;
    const frames = new Map<string, Set<string>>();
    for (const original of originals) {
      if ('record' in original) {
        frames.set(original.record, (frames.get(original.record) ?? new Set()).add(original.frameId));
        continue;
      }
      try {
        if (await this.burnInOriginal(original.marks)) burned++;
      } catch (error) {
        failed = true;
        console.error(`Editable Screenshots: the pixelation of ${original.marks} could not be burned in`, error);
      }
    }
    for (const [record, ids] of frames) {
      try {
        burned += await this.burnInFrames(record, ids);
      } catch (error) {
        failed = true;
        console.error(`Editable Screenshots: the pixelation of ${record} could not be burned in`, error);
      }
    }
    return { burned, failed };
  }

  private async burnInOriginal(marks: string): Promise<boolean> {
    const { adapter } = this.store;
    const { files } = await adapter.list(parentPath(marks));
    const original = originalForMarks(marks, files.map(vaultPath));
    if (!original) return false;
    const type = imageType(original);
    const image = await createImageBitmap(new Blob([await adapter.readBinary(original)], { type }));
    try {
      const text = await adapter.read(marks);
      const state = readAnnotations(text, image, this.host.stepStyle(), this.host.markColour());
      await adapter.writeBinary(original, await burnPixelation(image, state, this.host.markStyle(), type, strings().renderFailed));
      await adapter.write(marks, serializeAnnotations(state, { fingerprint: readRecord(text).fingerprint, burned: true }));
      return true;
    } finally {
      image.close();
    }
  }

  // The Screenshot sequence itself does not change, so its Fingerprint stays.
  private async burnInFrames(recordPath: string, ids: Set<string>): Promise<number> {
    const { adapter } = this.store;
    const sequence = readSequence(await adapter.read(recordPath), this.host.stepStyle(), this.host.markColour());
    if (!sequence) return 0;
    const folder = parentPath(recordPath);
    let burned = 0;
    for (const frame of sequence.frames) {
      const path = `${folder}/${frame.original}`;
      if (!ids.has(frame.id) || frame.burned || !(await adapter.exists(path))) continue;
      const type = imageType(frame.original);
      const image = await createImageBitmap(new Blob([await adapter.readBinary(path)], { type }));
      try {
        frame.state = fitToImage(frame.state, image);
        await adapter.writeBinary(path, await burnPixelation(image, frame.state, this.host.markStyle(), type, strings().renderFailed));
        frame.burned = true;
        burned++;
      } finally {
        image.close();
      }
    }
    await adapter.write(recordPath, serializeSequence(sequence));
    return burned;
  }

  /** Moves everything in these folders of Originals into a sibling folder named `name`, Screenshot sequences whole. */
  async moveFolders(folders: string[], name: string): Promise<MoveResult> {
    const { adapter } = this.store;
    const result: MoveResult = { moved: 0, conflicts: 0, failed: false };
    for (const folder of folders) {
      const parent = parentPath(folder);
      const target = parent ? `${parent}/${name}` : name;
      try {
        const { files, folders: subfolders } = await adapter.list(folder);
        await this.store.mkdir(target);
        // The folders of Screenshot sequences move whole, each Frame counting as an Original.
        for (const record of await this.store.sequenceRecords(subfolders)) {
          const frames = parentPath(record);
          const destination = `${target}/${baseName(frames)}`;
          if (await adapter.exists(destination)) {
            result.conflicts++;
            continue;
          }
          result.moved += (await adapter.list(frames)).files.filter((path) => !path.endsWith('.json')).length;
          await adapter.rename(frames, destination);
        }
        for (const file of files) {
          const path = vaultPath(file);
          const destination = `${target}/${baseName(path)}`;
          if (await adapter.exists(destination)) {
            result.conflicts++;
            continue;
          }
          await adapter.rename(path, destination);
          if (!path.endsWith('.json')) result.moved++;
        }
        await this.store.pruneFolder(folder);
      } catch (error) {
        result.failed = true;
        console.error(`Editable Screenshots: Originals in ${folder} could not be moved`, error);
      }
    }
    return result;
  }
}
