// The Screenshot store: everything kept in an Originals folder. Stills and Comparisons use an
// Original with its marks JSON, sequences use Frames with their `sequence.json` (ADR 0014); callers
// never see which. It reads and writes only through a Storage and draws only through a Renderer.
import { baseName, fileNamePart, imageType, isScreenshotPath, isVaultFolderPath, parentPath, pastedExtensions } from '../files';
import { fingerprintOf } from '../fingerprint';
import {
  comparisonTextAreas, fitsImage, originalLayout, pair, readComparison, serializeComparison,
  type Comparison, type ComparisonSide, type Pair,
} from '../comparison';
import { marginProblem } from '../margins';
import {
  canvasOf, emptyAnnotations, pixelationKey, pixelations, readAnnotations, readRecord, redactions, screenshotTextAreas, serializeAnnotations,
  type Annotations, type Rect,
} from '../marks';
import {
  defaultInterval, firstStepNumbers, fitToImage, frameTextAreas, newFrameId, readSequence, sequenceLayout, serializeSequence,
  sequenceOriginals, supportsEditingFormat,
  type FrameRecord, type SequenceRecord,
} from '../sequence';
import { demuxFrames, isAnimatedImage, muxAnimated, screenshotMime } from '../webp';
import { DetailsChanged, ScreenshotDetailsStore, type ReviewStatus } from './details';
import { isStartingNumber, numbering, stepCount } from '../stepNumbering';
import {
  framesPaths, isInOriginalsFolder, isSequenceRecord, originalForMarks, originalPaths, originalPathsForFrames, screenshotForFrames, screenshotForOriginal,
  sequencePathFor, sequenceRecordIn, sequenceRecordName, versionsFolder, type FramesPaths, type OriginalPaths,
} from './layout';
import type { Renderer, Storage, StoreSettings } from './ports';
import { folderConflict, inspectOriginals, moveGroups, rejectedFormat, type FileIssue, type MoveResult, type OriginalGroup } from './originals';
import { compareOriginals, comparePaths, frameLabels, problem, ReviewError, type BurnInDetails } from './burnInDetails';

// How old the index of Fingerprints may get before a miss rebuilds it.
const indexMaxAge = 10_000;

declare const storedBrand: unique symbol;
/** Where a Frame's Original comes from and whether it is written yet. Only the store reads it. */
export interface StoredFrame {
  readonly [storedBrand]: true;
}

interface Stored {
  /** The Frame's id in its Screenshot sequence; null for a plain Screenshot's own Original and for a new Frame. */
  id: string | null;
  /** The Original is already where `id` says, so saving need not write it again. */
  written: boolean;
  /** The bytes of the Original, or of the image itself when it has none yet. */
  bytes: ArrayBuffer;
  /** The MIME type of `bytes`. */
  type: string;
  /** Masks already applied in memory during this save attempt, so retrying doesn't recompress a JPEG. */
  redacted?: string;
  /** Masks on disk when opened. The editor can mutate the Shot's annotations in place. */
  savedMasks?: string;
}

const storedFrame = (data: Stored) => data as unknown as StoredFrame;
const dataOf = (frame: StoredFrame) => frame as unknown as Stored;

/** One Frame as the store gives it to the editor; a plain Screenshot is a single Frame. */
export interface Shot {
  /** The Original, decoded. Whoever holds the Shot closes it. */
  image: ImageBitmap;
  /** The crop, marks and Text areas it was loaded with. */
  state: Annotations;
  /** The pixelation already burned into the Original, as `pixelationKey` gives it, or null. */
  burnedAreas: string | null;
  /** The Fingerprint of the Note image the Frame was made from, or null (ADR 0018). */
  source: string | null;
  readonly stored: StoredFrame;
}

/** A Screenshot ready for image text recognition; see `ScreenshotStore.screenshotToRead`. */
export interface ScreenshotToRead {
  bytes: ArrayBuffer;
  type: string;
  fingerprint: string;
  /** One entry per Frame, null for a Frame read whole; none at all reads the whole Screenshot. */
  textAreas: (Rect[] | null)[];
}

/** A Screenshot's Frames in order, a plain Screenshot's single one included, and how long each shows. */
export interface ScreenshotFrames<F = Shot> {
  frames: F[];
  /** Exactly two independent views composited into a static PNG. */
  comparison?: Comparison;
  /** Omitted for the default start at 1. This belongs to the Screenshot, not an individual Frame. */
  startingNumber?: number;
  /** How long each Frame shows, in milliseconds. */
  interval: number;
}

/** The still as opened, including edits that may not affect the visible image (e.g. Text areas). */
export interface StillTarget {
  path: string;
  fingerprint: string;
  original: string | null;
  marks: string | null;
}

export interface LoadedScreenshot extends ScreenshotFrames {
  still?: StillTarget;
}

export interface EditedScreenshot extends ScreenshotFrames<EditedFrame> {
  /** Present only while a Replacement is part of the edit, including after Redo. */
  replacement?: StillTarget;
}

/** A Frame as the editor leaves it: the Shot it was loaded as, with its crop, marks and Text areas now. */
export interface EditedFrame {
  shot: Shot;
  state: Annotations;
}

// Keep editor warnings and the earlier-version check in agreement, even after Undo or replacement.
export function hasNewRedactions(frames: readonly EditedFrame[], replacement: boolean): boolean {
  return frames.some(({ shot, state }) => {
    const masks = redactions(state);
    return masks.length > 0 && (replacement || JSON.stringify(masks) !== dataOf(shot.stored).savedMasks);
  });
}

/** What a save leaves: the Screenshot's path, which changes when it becomes a Screenshot sequence, and its Frames. */
export interface Saved {
  path: string;
  frames: Shot[];
  reviewVersions?: number;
}

/** What an Outside edit can be undone from: the Original of a plain Screenshot, or the Frames of a sequence. */
export type RestoreSource = 'original' | 'frames';

/** Whether the editor can open a Screenshot. */
export type Opened =
  | { kind: 'ready' }
  /** Changed by another program since the last save: keep the change and lose the marks, or restore. */
  | { kind: 'outside-edit'; restoreFrom: RestoreSource }
  /** The finished image remains usable, but this editor cannot safely rewrite its records. */
  | { kind: 'unsupported' }
  /** An animated image the plugin did not make, which the editor would flatten to its first frame. */
  | { kind: 'animated' };

const clearEntries = Symbol('reversible Originals');

function affectedImages(group: OriginalGroup): string[] {
  return group.clearFrames.length ? group.clearFrames.map(({ index }) => group.images[index]!) : group.images;
}

/** Visible paths can be checked again without reading every image or retaining a previous review. */
export interface ClearOriginals extends BurnInDetails {
  readonly count: number;
  readonly skipped: number;
  readonly locations: { folder: string; count: number; skipped: number }[];
  readonly pendingPaths: string[];
  readonly unverifiedPaths: string[];
  readonly [clearEntries]: OriginalGroup[];
}

export interface ReviewFolder {
  folder: string;
  previous: boolean;
  count: number;
  screenshots: {
    name: string;
    totalFrames: number;
    frames: { number: number; file: string }[];
  }[];
}

const burnTargets = Symbol('reviewed Originals');
/** Only this reviewed batch can be burned in. Never reconstruct file paths from UI labels. */
export interface BurnInReview extends BurnInDetails {
  readonly count: number;
  readonly folders: ReviewFolder[];
  readonly deferred: string[];
  readonly unchecked: string[];
  readonly [burnTargets]: { folder: string; group: OriginalGroup; fingerprints: Map<string, string> }[];
}

/** Narrow the checked inventory and the private write set together. Always start with the full review. */
export function deferPreviousFolders(review: BurnInReview, deferred: ReadonlySet<string>): BurnInReview {
  const omit = new Set(review.folders.filter((f) => f.previous && deferred.has(f.folder)).map((f) => f.folder));
  if (!omit.size) return review;
  return narrowReview(review, ({ folder }) => omit.has(folder));
}

/** A deferred frame represents its entire edit record. Never split the sequence's write set. */
export function deferScreenshots(review: BurnInReview, paths: ReadonlySet<string>): BurnInReview {
  if (!paths.size) return review;
  const current = new Set(review.folders.filter((f) => !f.previous).map((f) => f.folder));
  return narrowReview(review, ({ folder, fingerprints }) =>
    current.has(folder) && [...fingerprints.keys()].some((path) => paths.has(path)));
}

function narrowReview(review: BurnInReview, omit: (target: BurnInReview[typeof burnTargets][number]) => boolean): BurnInReview {
  const paths = new Set<string>();
  const targets = review[burnTargets].filter((target) => {
    if (!omit(target)) return true;
    for (const path of target.fingerprints.keys()) paths.add(path);
    return false;
  });
  if (!paths.size) return review;
  const folders: ReviewFolder[] = [];
  for (const location of review.folders) {
    const screenshots = location.screenshots.filter((shot) =>
      !paths.has(location.folder + '/' + (shot.frames[0]?.file ?? shot.name)));
    if (!screenshots.length) continue;
    const count = screenshots.reduce((sum, shot) => sum + (shot.frames.length || 1), 0);
    folders.push({ ...location, screenshots, count });
  }
  return {
    ...review, folders, count: review.count - paths.size,
    deferred: [...review.deferred, ...paths].sort(compareOriginals(review.frames)),
    [burnTargets]: targets,
  };
}

export interface BurnInResult extends BurnInDetails {
  /** Count taken from the confirmation, including every approved frame. */
  readonly confirmed: number;
  /** Excluded by the user. Keep visible even if the automatic rescan fails. */
  readonly deferred: string[];
  /** An edit that became unreadable in this format after approval can account for several Originals. */
  readonly changedEdits: ReadonlyMap<string, readonly string[]>;
  burned: number;
  failed: number;
  skipped: number;
  /** Successful and failed Originals are image paths. Skipped edits are unverifiable records or folders. */
  paths: { burned: string[]; failed: string[]; skipped: string[] };
}

// Progress counts attempted Originals. Only the result can confirm permanent pixelation.
type BatchProgress = (processed: number, total: number) => void;

function batchProgress(total: number, notify?: BatchProgress) {
  let last = -1;
  return (processed: number) => {
    if (!notify || processed <= last) return;
    last = processed;
    try {
      notify(processed, total);
    } catch (error) {
      // A detached view must never interrupt a write or change how a file is classified.
      console.error('Editable Screenshots: could not display progress', error);
    }
  };
}

export type StoreErrorKind = 'animated' | 'unreadable' | 'render' | 'unsupported' | 'changed' | 'marks-conflict' | 'transparency' | 'canvas-size';

// Check the destination, not the encoding of the individual Originals. A JPEG Frame in a
// sequence can have transparent margins, but deleting all other Frames may change the output.
function checkCanvases(path: string, { frames, comparison }: ScreenshotFrames<EditedFrame>): void {
  if (comparison && (frames.length !== 2 || imageType(path) !== 'image/png'
    || !fitsImage(originalLayout(pair(frames.map(f => f.shot.image)))))) {
    throw new StoreError('canvas-size', 'Invalid Comparison dimensions or format');
  }
  const type = frames.length > 1 && !comparison ? 'image/webp' : imageType(path);
  for (const { state, shot } of frames) {
    const problem = marginProblem(state.margins, canvasOf(state, shot.image), type);
    if (problem) throw new StoreError(problem, 'Invalid Canvas margins for the output format');
  }
}

export class StoreError extends Error {
  override name = 'StoreError';

  constructor(readonly kind: StoreErrorKind, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

const ready: Opened = { kind: 'ready' };

function reversibleStill(text: string): boolean {
  const comparison = readComparison(text);
  if (comparison) return comparison.sides.some(side => !side.burned && pixelations(side.state).length);
  return !readRecord(text).burned && !!pixelations(readAnnotations(text, { width: Infinity, height: Infinity })).length;
}

/** Read-only details for a single attachment in the export preview. Frame numbers start at one. */
export interface ExportInspection {
  missing?: boolean;
  missingOriginal?: boolean;
  reversible?: true | number[];
  unchecked?: boolean;
  excluded: string[];
}

export interface CollectionInspection extends ReviewStatus {
  versionCount?: number;
  reviewVersions?: number;
  status: 'unedited' | 'saved' | 'missing' | 'unknown';
  outside: boolean;
  reversible: boolean;
  unchecked: boolean;
}

export class ScreenshotStore {
  readonly details: ScreenshotDetailsStore;
  // Marks JSON and `sequence.json` by Fingerprint, for finding the Original of a renamed Screenshot or a copy.
  private index: { built: number; entries: Map<string, string> } | null = null;

  constructor(
    private readonly storage: Storage,
    private readonly renderer: Renderer,
    private readonly settings: () => StoreSettings,
    private readonly now: () => number = Date.now,
  ) {
    this.details = new ScreenshotDetailsStore(storage, settings);
  }

  // Both records can coexist after an older editor has overwritten a sequence. Check both before allowing
  // an operation that can discard either, including conversion, restore and keeping an Outside edit.
  private async editable(path: string, comparison?: boolean): Promise<boolean> {
    const paths = this.originalPaths(path);
    for (const record of [paths.marks, framesPaths(paths)?.record]) {
      if (!record || !await this.storage.exists(record)) continue;
      const text = await this.storage.read(record);
      if (!supportsEditingFormat(text)) return false;
      const paired = !!readComparison(text);
      if (paired && (record !== paths.marks || imageType(path) !== 'image/png')) return false;
      if (comparison !== undefined && paired !== comparison) return false;
    }
    return true;
  }

  private async requireEditable(path: string, comparison?: boolean): Promise<void> {
    if (!(await this.editable(path, comparison))) throw new StoreError('unsupported', 'Unsupported editing format');
  }

  /**
   * Before the editor opens. A Screenshot without an Original may be renamed or copied, so it is paired with an
   * Original by Fingerprint, unless it was just pasted. Then says whether it changed outside the editor or is an
   * animated image the editor refuses.
   */
  async open(path: string, { pasted = false }: { pasted?: boolean } = {}): Promise<Opened> {
    if (!(await this.editable(path))) return { kind: 'unsupported' };
    if (!pasted && !(await this.hasOriginal(path))) {
      try {
        await this.pair(path);
      } catch (error) {
        if (error instanceof StoreError && error.kind === 'unsupported') return { kind: 'unsupported' };
        console.error('Editable Screenshots: the Original could not be paired', error);
      }
    }
    const bytes = await this.storage.readScreenshot(path);
    const fingerprint = await fingerprintOf(bytes);
    const saved = await this.sequenceOf(path);
    if (saved) {
      // Also what a plugin version without Screenshot sequences leaves behind when it saves Frame 1 over one.
      const changed = saved.record.fingerprint && saved.record.fingerprint !== fingerprint;
      return changed ? { kind: 'outside-edit', restoreFrom: 'frames' } : ready;
    }
    return this.openPlain(path, fingerprint, isAnimatedImage(new Uint8Array(bytes)));
  }

  private async openPlain(path: string, fingerprint: string, animated: boolean): Promise<Opened> {
    if (animated) return { kind: 'animated' };
    const paths = this.originalPaths(path);
    if (!(await this.storage.exists(paths.image)) || !(await this.storage.exists(paths.marks))) return ready;
    const record = readRecord(await this.storage.read(paths.marks));
    // Saved before Fingerprints existed: trusted to match, and fingerprinted on its next save.
    if (!record.fingerprint || fingerprint === record.fingerprint) return ready;
    return { kind: 'outside-edit', restoreFrom: 'original' };
  }

  /**
   * Keeps an Outside edit: the Original or the Frames go to the trash. Nothing goes while the Screenshot is an
   * animated image the editor refuses, so a later Restore still has them.
   */
  async keep(path: string, from: RestoreSource): Promise<Opened> {
    const bytes = await this.storage.readScreenshot(path);
    if (!(await this.editable(path))) return { kind: 'unsupported' };
    if (isAnimatedImage(new Uint8Array(bytes))) return { kind: 'animated' };
    if (from === 'original') {
      await this.trashOriginal(path);
      await this.details.trackUnedited(path, bytes);
      return ready;
    }
    const frames = framesPaths(this.originalPaths(path));
    if (frames) await this.storage.trash(frames.folder);
    await this.details.trackUnedited(path, bytes);
    return this.openPlain(path, await fingerprintOf(bytes), false);
  }

  /** Draws the Screenshot again from its Originals and marks, discarding an Outside edit. */
  async restore(path: string): Promise<void> {
    const loaded = await this.load(path);
    const images = new Set(loaded.frames.map((shot) => shot.image));
    try {
      await this.save(path, { ...loaded, frames: loaded.frames.map((shot) => ({ shot, state: shot.state })) });
    } finally {
      for (const shot of loaded.frames) images.add(shot.image);
      for (const image of images) image.close();
    }
  }

  /** A Screenshot's Frames, from its Originals when it has them. The caller closes their images. */
  async load(path: string): Promise<LoadedScreenshot> {
    await this.requireEditable(path);
    const sequence = await this.loadSequence(path);
    if (sequence) return sequence;
    const paths = this.originalPaths(path);
    const written = await this.storage.exists(paths.image);
    const bytes = written ? await this.storage.readBinary(paths.image) : await this.storage.readScreenshot(path);
    const marks = await this.storage.exists(paths.marks) ? await this.storage.read(paths.marks) : null;
    const record = written && marks ? readRecord(marks) : null;
    const comparison = marks && readComparison(marks);
    if (comparison) {
      if (!written) throw new StoreError('unreadable', 'Missing Comparison Original');
      const images = await this.renderer.unpack(bytes, comparison.sides);
      const frames = images.map((image, i) => {
        const { state, burned } = comparison.sides[i]!;
        const stored = storedFrame({ id: null, written: true, bytes, type: 'image/png', savedMasks: JSON.stringify(redactions(state)) });
        return { image, state, stored, burnedAreas: burned ? pixelationKey(state) : null, source: null };
      });
      const { layout, captions } = comparison;
      return { frames, comparison: { layout, captions }, interval: defaultInterval, ...numbering(record?.startingNumber) };
    }
    // open() has already matched a saved Fingerprint. Use the actual bytes for a legacy or unmarked still.
    const still: StillTarget = {
      path, marks, original: written ? await fingerprintOf(bytes) : null,
      fingerprint: record?.fingerprint || await fingerprintOf(written ? await this.storage.readScreenshot(path) : bytes),
    };
    const type = imageType(path);
    const image = await this.renderer.decode(bytes, type);
    let state = emptyAnnotations();
    let burnedAreas: string | null = null;
    if (written && marks !== null) {
      state = this.readMarks(marks, image);
      if (record?.burned) burnedAreas = pixelationKey(state);
    }
    const stored = storedFrame({ id: null, written, bytes, type, savedMasks: JSON.stringify(redactions(state)) });
    return { frames: [{ image, state, burnedAreas, source: null, stored }], interval: defaultInterval, still, ...numbering(record?.startingNumber) };
  }

  /** Read just the saved numbering for a suggestion. Never open, pair or repair the previous Screenshot. */
  async nextStepNumber(path: string): Promise<number | null> {
    const paths = this.originalPaths(path);
    const sequence = framesPaths(paths);
    let first: number;
    let count: number;
    let fingerprint: string | null;
    if (sequence && await this.storage.exists(sequence.record)) {
      const text = await this.storage.read(sequence.record);
      if (!supportsEditingFormat(text)) return null;
      const record = readSequence(text);
      if (!record) return null;
      first = record.startingNumber ?? 1;
      count = record.frames.reduce((total, { state }) => total + stepCount(state), 0);
      fingerprint = record.fingerprint;
    } else {
      if (!(await this.storage.exists(paths.image)) || !(await this.storage.exists(paths.marks))) return 1;
      const text = await this.storage.read(paths.marks);
      if (!supportsEditingFormat(text)) return null;
      const record = readRecord(text);
      first = record.startingNumber ?? 1;
      const comparison = readComparison(text);
      count = comparison ? comparison.sides.reduce((n, side) => n + stepCount(side.state), 0)
        : stepCount(readAnnotations(text, { width: Infinity, height: Infinity }));
      fingerprint = record.fingerprint;
    }
    if (fingerprint && await fingerprintOf(await this.storage.readScreenshot(path)) !== fingerprint) return null;
    return isStartingNumber(first + count) ? first + count : null;
  }

  /** Check again after rendering, before the first write or redirecting a local embed. */
  async checkReplacement(path: string, target: StillTarget): Promise<void> {
    const paths = this.originalPaths(path);
    const changed = new StoreError('changed', 'The Screenshot changed during replacement');
    if (target.path !== path || !(await this.storage.exists(path)) || await this.isSequence(path)) throw changed;
    const marks = await this.storage.exists(paths.marks) ? await this.storage.read(paths.marks) : null;
    const original = await this.storage.exists(paths.image) ? await fingerprintOf(await this.storage.readBinary(paths.image)) : null;
    if (marks !== target.marks || original !== target.original
      || await fingerprintOf(await this.storage.readScreenshot(path)) !== target.fingerprint) throw changed;
  }

  // The Frames of a Screenshot sequence, or null when the Screenshot is not one. A Frame whose Original is missing is
  // left out.
  private async loadSequence(path: string): Promise<ScreenshotFrames | null> {
    const saved = await this.sequenceOf(path);
    if (!saved) return null;
    const frames: Shot[] = [];
    try {
      for (const frame of saved.record.frames) {
        const original = `${saved.frames.folder}/${frame.original}`;
        if (!(await this.storage.exists(original))) {
          console.warn(`Editable Screenshots: the Original of a Frame is missing: ${original}`);
          continue;
        }
        const bytes = await this.storage.readBinary(original);
        const type = imageType(frame.original);
        const image = await this.renderer.decode(bytes, type);
        const state = fitToImage(frame.state, image);
        const burnedAreas = frame.burned ? pixelationKey(state) : null;
        const stored = storedFrame({ id: frame.id, written: true, bytes, type, savedMasks: JSON.stringify(redactions(state)) });
        frames.push({ image, state, burnedAreas, source: frame.source, stored });
      }
    } catch (error) {
      for (const frame of frames) frame.image.close();
      throw error;
    }
    return frames.length ? { frames, interval: saved.record.interval, ...numbering(saved.record.startingNumber) } : null;
  }

  // Replace the source of each affected Frame before cropping, sampling blocks, changing formats or writing
  // anything. A retry or an Undo after a partial write must also start from the covered pixels (ADR 0020).
  // Duplicates may share the old bitmap, so only replace the affected Shot. The session owns both bitmaps.
  private async redactOriginals(edited: ScreenshotFrames<EditedFrame>): Promise<void> {
    for (const { shot, state } of edited.frames) {
      const masks = redactions(state);
      if (!masks.length) continue;
      const data = dataOf(shot.stored);
      const key = JSON.stringify(masks);
      if (key === data.redacted) continue;
      // Comparison sides may have started as JPEGs. Avoid another lossy encode before packing the PNG.
      const type = edited.comparison ? 'image/png' : data.type;
      const bytes = await this.renderer.renderShot(shot.image, { ...emptyAnnotations(), marks: masks }, type);
      shot.image = await this.decode(bytes, type);
      data.type = type;
      data.bytes = bytes;
      data.written = false;
      data.redacted = key;
    }
  }

  /**
   * Saves edited Frames. Two Frames or more make a Screenshot sequence, renamed to `.webp` if it was not one; one
   * Frame is a plain Screenshot, whatever it was before. Everything is drawn before anything is written, and the
   * marks JSON or `sequence.json` with its Fingerprint is written last, so a save that fails partway shows up as an
   * Outside edit instead of marks that disagree with the image (ADR 0002). Saving the same Frames again after a failure
   * is safe.
   */
  async save(path: string, edited: EditedScreenshot): Promise<Saved> {
    const [first] = edited.frames;
    if (!first) return { path, frames: [] };
    await this.requireEditable(path, !!edited.comparison);
    checkCanvases(path, edited);
    // Earlier captures can show the same secret somewhere else. Mark them before any pixels change.
    const newMasks = hasNewRedactions(edited.frames, !!edited.replacement);
    if (newMasks && edited.replacement) await this.checkReplacement(path, edited.replacement);
    const reviewVersions = newMasks ? await this.details.flagEarlier(path) : 0;
    await this.redactOriginals(edited);
    if (edited.comparison) {
      const result = await this.renderComparison(edited, edited.comparison);
      const paths = this.originalPaths(path);
      await this.requireEditable(path, true);
      await this.ensureFolder(paths.folder);
      await this.storage.writeBinary(paths.image, result.original);
      await this.storage.modifyScreenshot(path, result.rendered);
      await this.requireEditable(path, true);
      await this.storage.write(paths.marks, result.marks);
      this.index?.entries.set(result.fingerprint, paths.marks);
      return { path, frames: result.saved, reviewVersions };
    }
    if (edited.frames.length > 1) return { ...await this.saveSequence(path, edited), reviewVersions };
    const { shot, state } = first;
    const data = dataOf(shot.stored);
    // The last Frame may also be a new paste or a duplicate with no id of its own.
    const type = imageType(path);
    const bytes = data.type === type ? data.bytes : await this.renderer.reencode(shot.image, type);
    const source = data.id === null && data.type === type ? data : { id: null, written: false, bytes, type };
    const saved = await this.savePlain(path, shot, source, state, edited.startingNumber, edited.replacement);
    const frames = framesPaths(this.originalPaths(path));
    if (frames && await this.storage.exists(frames.record)) await this.storage.trash(frames.folder);
    return { path, frames: [saved], reviewVersions };
  }

  private async savePlain(path: string, shot: Shot, data: Stored, state: Annotations, startingNumber = 1, replacement?: StillTarget): Promise<Shot> {
    if (state.crop || state.margins || state.marks.length || state.textAreas.length || startingNumber !== 1) {
      // Panel.jpg and Panel.webp share Panel.json. A still with no Original does not own that record.
      if (replacement?.original === null && replacement.marks !== null) {
        throw new StoreError('marks-conflict', 'Another Original may own this marks file');
      }
      return this.writeScreenshot(path, shot, data, state, startingNumber, replacement);
    }
    // Nothing left to keep apart: the Original becomes the embedded image again.
    await this.requireEditable(path);
    if (replacement) await this.checkReplacement(path, replacement);
    await this.storage.modifyScreenshot(path, data.bytes);
    if (!replacement || replacement.original !== null) await this.removeOriginal(path);
    await this.details.trackUnedited(path, data.bytes);
    return { ...shot, state, burnedAreas: null, stored: storedFrame({ ...data, id: null, written: false }) };
  }

  private async renderStill(shot: Shot, data: Stored, state: Annotations, startingNumber = 1) {
    const type = data.type;
    const rendered = await this.renderer.renderShot(shot.image, state, type, startingNumber);
    let original = data.written ? null : data.bytes;
    let burned = !pixelations(state).length || shot.burnedAreas === pixelationKey(state);
    if (this.settings().pixelation === 'secure' && !burned) {
      original = await this.renderer.burnPixelation(shot.image, state, type);
      burned = true;
    }
    return { rendered, original, burned };
  }

  private async writeScreenshot(path: string, shot: Shot, data: Stored, state: Annotations, startingNumber: number, replacement?: StillTarget): Promise<Shot> {
    const paths = this.originalPaths(path);
    const { rendered, original, burned } = await this.renderStill(shot, data, state, startingNumber);
    // A newer edit may have arrived through sync while the editor was open or while rendering.
    await this.requireEditable(path);
    if (replacement) await this.checkReplacement(path, replacement);
    await this.ensureFolder(paths.folder);
    if (original) await this.storage.writeBinary(paths.image, original);
    await this.storage.modifyScreenshot(path, rendered);
    const fingerprint = await fingerprintOf(rendered);
    await this.requireEditable(path);
    await this.storage.write(paths.marks, serializeAnnotations(state, { fingerprint, burned, startingNumber }));
    this.index?.entries.set(fingerprint, paths.marks);
    const stored = storedFrame({ id: null, written: true, bytes: original ?? data.bytes, type: data.type,
      savedMasks: JSON.stringify(redactions(state)) });
    return { ...shot, state, burnedAreas: burned ? pixelationKey(state) : null, stored };
  }

  private async renderComparison(edited: ScreenshotFrames<EditedFrame>, comparison: Comparison) {
    const numbers = firstStepNumbers(edited.frames.map(f => f.state), edited.startingNumber);
    const views = pair(edited.frames.map(({ shot, state }, i) => ({ image: shot.image, state, firstStep: numbers[i]! })));
    const { bytes: rendered, offsets } = await this.renderer.renderComparison(views, comparison);
    const sides = pair(edited.frames.map(({ shot, state }) => ({
      width: shot.image.width, height: shot.image.height, state,
      burned: !pixelations(state).length || shot.burnedAreas === pixelationKey(state),
    })));
    const original = await this.packComparison(pair(views.map(view => view.image)), sides, this.settings().pixelation === 'secure');
    const fingerprint = await fingerprintOf(rendered);
    const marks = serializeComparison({ ...comparison, sides, offsets }, fingerprint, edited.startingNumber);
    const saved = edited.frames.map(({ shot, state }, i) => ({
      ...shot, state, burnedAreas: sides[i]!.burned ? pixelationKey(state) : null,
      stored: storedFrame({ id: null, written: true, bytes: original, type: 'image/png', savedMasks: JSON.stringify(redactions(state)) }),
    }));
    return { original, rendered, marks, fingerprint, saved };
  }

  /** Redactions were applied before rendering. Burn Secure pixelation separately for each side. */
  private async packComparison(images: Pair<ImageBitmap>, sides: Pair<ComparisonSide>, secure: boolean): Promise<ArrayBuffer> {
    const ready = pair(images);
    try {
      for (const [i, side] of sides.entries()) {
        if (!secure || side.burned) continue;
        const bytes = await this.renderer.burnPixelation(images[i]!, side.state, 'image/png');
        ready[i] = await this.decode(bytes, 'image/png');
        side.burned = true;
      }
      return await this.renderer.pack(ready);
    } finally {
      for (const [i, image] of ready.entries()) if (image !== images[i]) image.close();
    }
  }

  private async renderSequence(edited: ScreenshotFrames<EditedFrame>) {
    const secure = this.settings().pixelation === 'secure';
    const layout = sequenceLayout(edited.frames.map(({ shot, state }) => {
      const view = canvasOf(state, shot.image);
      return { width: view.w, height: view.h };
    }));
    const firstSteps = firstStepNumbers(edited.frames.map(({ state }) => state), edited.startingNumber);
    const taken = new Set(edited.frames.flatMap(({ shot }) => dataOf(shot.stored).id ?? []));
    const records: FrameRecord[] = [];
    const originals: (ArrayBuffer | null)[] = [];
    const stills: Uint8Array[] = [];
    for (const [index, { shot, state }] of edited.frames.entries()) {
      const data = dataOf(shot.stored);
      const id = data.id ?? newFrameId(taken);
      taken.add(id);
      // A Frame of this sequence already has its Original here; a new one, or the Screenshot's own, does not.
      let bytes = data.id !== null && data.written ? null : data.bytes;
      let burned = !pixelations(state).length || shot.burnedAreas === pixelationKey(state);
      if (secure && !burned) {
        bytes = await this.renderer.burnPixelation(shot.image, state, data.type);
        burned = true;
      }
      originals.push(bytes);
      const placement = { canvas: layout.canvas, offset: layout.offsets[index] ?? { x: 0, y: 0 }, firstStep: firstSteps[index] ?? 1 };
      stills.push(new Uint8Array(await this.renderer.renderFrame(shot.image, state, placement)));
      records.push({ id, original: `${id}.${pastedExtensions.get(data.type) ?? 'png'}`, state, burned, source: shot.source });
    }
    const rendered = muxAnimated(stills, layout.canvas, edited.interval);
    return { rendered, records, originals };
  }

  // A sequence is rendered in full before any rename or write. The record goes last (ADR 0002, 0014).
  private async saveSequence(path: string, edited: EditedScreenshot): Promise<Saved> {
    const { rendered, records, originals } = await this.renderSequence(edited);
    await this.requireEditable(path);
    if (edited.replacement) await this.checkReplacement(path, edited.replacement);
    let target = path;
    if (!/\.webp$/i.test(path)) {
      target = await sequencePathFor(parentPath(path), baseName(path).replace(/\.[^.]+$/, ''), async taken =>
        await this.storage.exists(taken) || await this.storage.exists(versionsFolder(this.originalPaths(taken))));
      await this.requireEditable(target);
      await this.storage.renameScreenshot(path, target);
      await this.moveDetails(this.originalPaths(path), this.originalPaths(target));
    }
    const paths = this.originalPaths(target);
    const frames = framesPaths(paths);
    if (!frames) throw new Error(`${target} is not a WebP image`);
    await this.ensureFolder(paths.folder);
    await this.ensureFolder(frames.folder);
    const saved: Shot[] = [];
    for (const [index, { shot, state }] of edited.frames.entries()) {
      const record = records[index]!;
      const bytes = originals[index];
      if (bytes) await this.storage.writeBinary(`${frames.folder}/${record.original}`, bytes);
      const { type, bytes: before } = dataOf(shot.stored);
      const stored = storedFrame({ id: record.id, written: true, bytes: bytes ?? before, type, savedMasks: JSON.stringify(redactions(state)) });
      saved.push({ ...shot, state, burnedAreas: record.burned ? pixelationKey(state) : null, stored });
    }
    await this.storage.modifyScreenshot(target, rendered.buffer);
    const fingerprint = await fingerprintOf(rendered.buffer);
    await this.requireEditable(target);
    await this.storage.write(frames.record, serializeSequence({ interval: edited.interval, startingNumber: edited.startingNumber, fingerprint, frames: records }));
    this.index?.entries.set(fingerprint, frames.record);
    // Frames removed in the editor, and the Screenshot's own Original now that it is a Frame. An Original a plugin
    // version without Screenshot sequences wrote beside a restored one goes too.
    await this.trashUnusedFrames(frames.folder, new Set(records.map((record) => record.original)));
    if (!edited.replacement || edited.replacement.original !== null) await this.removeOriginal(path);
    if (target !== path && !edited.replacement) await this.removeOriginal(target);
    return { path: target, frames: saved };
  }

  /** An available attachment name can still collide with an orphaned Original or another extension's marks. */
  async canCreateDraft(path: string): Promise<boolean> {
    const paths = this.originalPaths(path);
    const frames = framesPaths(paths);
    return this.isScreenshot(path) && !(await this.storage.exists(path)) && !(await this.storage.exists(paths.image))
      && !(await this.storage.exists(paths.marks)) && (!frames || !(await this.storage.exists(frames.folder)))
      && !(await this.storage.exists(versionsFolder(paths)));
  }

  /** Retrieve a finished version as a new attachment. Never overwrite the present capture or its marks. */
  async copyVersion(path: string, id: string): Promise<string> {
    const { versions, revision } = await this.details.read(path);
    const version = versions.find(v => v.id === id);
    if (!version) throw new DetailsChanged();
    const bytes = await this.details.version(path, id);
    const extension = pastedExtensions.get(screenshotMime(new Uint8Array(bytes)) ?? '');
    if (!extension) throw new Error('Unsupported version image');
    const stem = path.slice(0, path.lastIndexOf('.')) + ' - ' + (fileNamePart(version.name).slice(0, 60) || version.id);
    let copy = `${stem}.${extension}`;
    for (let i = 2; !await this.canCreateDraft(copy); i++) copy = `${stem} ${i}.${extension}`;
    if ((await this.details.read(path)).revision !== revision) throw new DetailsChanged();
    await this.storage.createScreenshot(copy, bytes, () => {});
    return copy;
  }

  /** Render a paste or local copy before writing, create the attachment last, then update the note (ADRs 0020, 0023). */
  async saveDraft(path: string, edited: ScreenshotFrames<EditedFrame>, insert: () => void | Promise<void>,
    beforeWrite?: () => Promise<void>): Promise<void> {
    const first = edited.frames[0];
    if (!first) throw new Error('Empty screenshot draft');
    checkCanvases(path, edited);
    await this.redactOriginals(edited);
    const paths = this.originalPaths(path);
    const files = new Map<string, ArrayBuffer | string>();
    let rendered: ArrayBuffer;
    if (edited.comparison) {
      const result = await this.renderComparison(edited, edited.comparison);
      files.set(paths.image, result.original);
      files.set(paths.marks, result.marks);
      rendered = result.rendered;
    } else if (edited.frames.length > 1) {
      const frames = framesPaths(paths);
      if (!frames) throw new Error('A screenshot sequence needs a WebP attachment');
      const result = await this.renderSequence(edited);
      rendered = result.rendered.buffer;
      for (const [i, record] of result.records.entries()) {
        files.set(`${frames.folder}/${record.original}`, result.originals[i] ?? dataOf(edited.frames[i]!.shot.stored).bytes);
      }
      files.set(frames.record, serializeSequence({
        interval: edited.interval, startingNumber: edited.startingNumber, fingerprint: await fingerprintOf(rendered), frames: result.records,
      }));
    } else {
      const { shot, state } = first;
      const data = dataOf(shot.stored);
      // The author may have deleted the first Frame in favour of one of a different type.
      const type = imageType(path);
      const bytes = data.type === type ? data.bytes : await this.renderer.reencode(shot.image, type);
      if (state.crop || state.margins || state.marks.length || state.textAreas.length || (edited.startingNumber ?? 1) !== 1) {
        const result = await this.renderStill(shot, { id: null, written: false, bytes, type }, state, edited.startingNumber);
        rendered = result.rendered;
        files.set(paths.image, result.original ?? bytes);
        files.set(paths.marks, serializeAnnotations(state, {
          fingerprint: await fingerprintOf(rendered), burned: result.burned, startingNumber: edited.startingNumber,
        }));
      } else {
        rendered = bytes;
      }
    }

    // Recheck after rendering. Never adopt or clean up someone else's attachment or Originals.
    await beforeWrite?.();
    if (!(await this.canCreateDraft(path))) throw new Error(`The draft path is no longer available: ${path}`);
    const written: string[] = [];
    const created: string[] = [];
    try {
      const folders = files.size ? [paths.folder] : [];
      if (!edited.comparison && edited.frames.length > 1) folders.push(framesPaths(paths)!.folder);
      for (const folder of folders) {
        if (await this.storage.exists(folder)) continue;
        await this.storage.mkdir(folder);
        created.push(folder);
      }
      for (const [file, content] of files) {
        if (await this.storage.exists(file)) throw new Error(`The draft file already exists: ${file}`);
        if (typeof content === 'string') await this.storage.write(file, content);
        else await this.storage.writeBinary(file, content);
        written.push(file);
      }
      await this.storage.createScreenshot(path, rendered, insert);
    } catch (error) {
      for (const file of written.reverse()) await this.storage.remove(file);
      for (const folder of created.reverse()) await this.pruneFolder(folder);
      throw error;
    }
    // A copy outside Obsidian may now match this new Screenshot.
    if (files.size) this.index = null;
  }

  private async trashUnusedFrames(folder: string, keep: Set<string>): Promise<void> {
    for (const path of (await this.storage.list(folder)).files) {
      const name = baseName(path);
      if (name !== sequenceRecordName && !keep.has(name)) await this.storage.trash(path);
    }
  }

  /** A new Frame from image bytes, such as an image pasted into the editor. Refuses an animated image. */
  async frameFromBytes(bytes: ArrayBuffer, type: string): Promise<Shot> {
    if (isAnimatedImage(new Uint8Array(bytes))) throw new StoreError('animated', 'An animated image can\'t be a Frame');
    const image = await this.decode(bytes, type);
    return { image, state: emptyAnnotations(), burnedAreas: null, source: null, stored: storedFrame({ id: null, written: false, bytes, type }) };
  }

  /**
   * A new Frame made from a Note image the way a Screenshot copy is made: from its Original, marks, Crop and Text
   * areas, so they stay editable. Without an Original that still matches it (none, or an Outside edit), from the image
   * as the note shows it. The Frame remembers the Note image's Fingerprint (ADR 0018). Nothing is written until the
   * save.
   */
  async frameFromNoteImage(path: string, fingerprint: string): Promise<Shot> {
    const original = await this.matchingOriginal(path, fingerprint);
    const bytes = original ? await this.storage.readBinary(original.image) : await this.storage.readScreenshot(path);
    const type = imageType(original ? original.image : path);
    const image = await this.decode(bytes, type);
    let state = emptyAnnotations();
    let burnedAreas: string | null = null;
    if (original?.text) {
      state = this.readMarks(original.text, image);
      if (readRecord(original.text).burned) burnedAreas = pixelationKey(state);
    }
    return { image, state, burnedAreas, source: fingerprint, stored: storedFrame({ id: null, written: false, bytes, type }) };
  }

  /** A copy of a Frame that saving gives an Original of its own. It shares the image, so closing either closes both. */
  copyOf(shot: Shot): Shot {
    return { ...shot, stored: storedFrame({ ...dataOf(shot.stored), id: null, written: false }) };
  }

  private async decode(bytes: ArrayBuffer, type: string): Promise<ImageBitmap> {
    try {
      return await this.renderer.decode(bytes, type);
    } catch (error) {
      throw new StoreError('unreadable', 'The image could not be read', { cause: error });
    }
  }

  // The Original of a still Screenshot and its marks JSON text, when they still describe the image with this
  // Fingerprint: beside the Screenshot, or found by Fingerprint for a renamed one or a Screenshot copy not edited yet.
  private async matchingOriginal(path: string, fingerprint: string): Promise<{ image: string; text: string | null } | null> {
    const own = this.originalPaths(path);
    let paths: OriginalPaths | null = await this.storage.exists(own.image) ? own : null;
    if (!paths) {
      const marks = await this.findByFingerprint(fingerprint);
      if (!marks || isSequenceRecord(marks)) return null;
      const image = await this.originalBeside(marks);
      if (!image) return null;
      paths = { folder: parentPath(marks), image, marks };
    }
    const text = await this.storage.exists(paths.marks) ? await this.storage.read(paths.marks) : null;
    // An unsupported Note image is safe to use as rendered, never reconstructed from a subset of its marks.
    // A Comparison's Original contains both uncropped sides. A new Frame uses only the finished PNG.
    if (text !== null && (!supportsEditingFormat(text) || readComparison(text))) return null;
    // Saved before Fingerprints existed: trusted to match, as when the editor opens the Screenshot itself.
    const saved = text ? readRecord(text).fingerprint : null;
    if (saved && saved !== fingerprint) return null;
    return { image: paths.image, text };
  }

  /**
   * A Screenshot as image text recognition reads it: the bytes the note shows, their type and Fingerprint, and the
   * Text areas to read within. Null when nothing is there, or for an animated image the plugin did not make, which is
   * not read (ADR 0014).
   */
  async screenshotToRead(path: string): Promise<ScreenshotToRead | null> {
    if (!this.isScreenshot(path) || !(await this.storage.exists(path))) return null;
    const bytes = await this.storage.readScreenshot(path);
    if (isAnimatedImage(new Uint8Array(bytes)) && !(await this.isSequence(path))) return null;
    const fingerprint = await fingerprintOf(bytes);
    return { bytes, type: imageType(path), fingerprint, textAreas: await this.textAreas(path, fingerprint) };
  }

  /**
   * The Text areas a Screenshot's text is read from, one entry per Frame (a plain Screenshot has one), in the pixels
   * of the image the note shows; null for a Frame read whole. After an Outside edit the marks no longer describe the
   * image, so it is read whole too, as it is with no entries at all.
   */
  async textAreas(path: string, fingerprint: string): Promise<(Rect[] | null)[]> {
    const sequence = await this.sequenceOf(path);
    if (sequence) return this.sequenceTextAreas(path, sequence.frames.folder, sequence.record, fingerprint);
    const paths = this.originalPaths(path);
    if (!(await this.storage.exists(paths.marks))) return [];
    const text = await this.storage.read(paths.marks);
    const saved = readRecord(text).fingerprint;
    if (saved && saved !== fingerprint) return [];
    const comparison = readComparison(text);
    if (comparison) return [comparisonTextAreas(comparison)];
    return [screenshotTextAreas(readAnnotations(text, { width: Infinity, height: Infinity }))];
  }

  // Each Frame's Text areas, moved to where the Frame sits on the sequence's canvas. A Frame's Original is decoded only
  // for its size, never read for text (ADR 0007).
  private async sequenceTextAreas(path: string, folder: string, sequence: SequenceRecord, fingerprint: string): Promise<(Rect[] | null)[]> {
    if (sequence.fingerprint && sequence.fingerprint !== fingerprint) return [];
    if (!sequence.frames.some((frame) => frame.state.textAreas.length)) return [];
    const [first] = demuxFrames(new Uint8Array(await this.storage.readScreenshot(path)));
    if (!first) return [];
    const canvas = { width: first.width, height: first.height };
    const areas: (Rect[] | null)[] = [];
    for (const frame of sequence.frames) {
      if (!frame.state.textAreas.length) {
        areas.push(null);
        continue;
      }
      const { crop } = frame.state;
      const image = crop ? { width: crop.w, height: crop.h } : await this.imageSize(`${folder}/${frame.original}`);
      const shown = canvasOf(frame.state, image);
      areas.push(frameTextAreas(frame.state, { width: shown.w, height: shown.h }, canvas));
    }
    return areas;
  }

  private async imageSize(path: string): Promise<{ width: number; height: number }> {
    const image = await this.renderer.decode(await this.storage.readBinary(path), imageType(path));
    const size = { width: image.width, height: image.height };
    image.close();
    return size;
  }

  /**
   * Whether the image at a path is a Screenshot the editor can open: a PNG, JPEG or WebP image anywhere except in an
   * Originals folder, where it is an Original or a Frame.
   */
  isScreenshot(path: string): boolean {
    if (!isScreenshotPath(path)) return false;
    const { originalsFolder, previousOriginalsFolders } = this.settings();
    return !isInOriginalsFolder(path, originalsFolder, previousOriginalsFolders);
  }

  async finishedImage(path: string): Promise<ArrayBuffer> {
    if (!this.isScreenshot(path)) throw new StoreError('unreadable', 'Invalid screenshot path');
    return this.storage.readScreenshot(path);
  }

  /** Whether a Screenshot is a Screenshot sequence the editor made, rather than an animated image from elsewhere. */
  async isSequence(path: string): Promise<boolean> {
    const frames = framesPaths(this.originalPaths(path));
    return Boolean(frames && await this.storage.exists(frames.record));
  }

  /** Check the expected Frame count and missing files without reading any Original pixels. */
  async sequenceInventory(path: string): Promise<{ count: number; missing: number[] } | null> {
    const frames = framesPaths(this.originalPaths(path));
    if (!frames || !await this.storage.exists(frames.record)) return null;
    const originals = sequenceOriginals(await this.storage.read(frames.record));
    return { count: originals.length, missing: await this.missingFrames(frames, originals) };
  }

  private async missingFrames(frames: FramesPaths, originals: string[], signal?: AbortSignal): Promise<number[]> {
    const missing: number[] = [];
    for (const [index, file] of originals.entries()) {
      signal?.throwIfAborted();
      if (!await this.storage.exists(frames.folder + '/' + file)) missing.push(index + 1);
    }
    return missing;
  }

  /** Only a saved Fingerprint warrants reading the finished image. Never open, pair or decode Originals. */
  async inspectForCollection(path: string, signal?: AbortSignal): Promise<CollectionInspection> {
    signal?.throwIfAborted();
    const record = await this.inspectRecords(path, undefined, signal);
    const status = record.missingOriginal ? 'missing' : record.unchecked ? 'unknown'
      : record.excluded.length ? 'saved' : 'unedited';
    signal?.throwIfAborted();
    const inspection: CollectionInspection = {
      status, outside: false, reversible: !!record.reversible, unchecked: !!record.unchecked,
    };
    try {
      const details = await this.details.read(path);
      if (details.reviewedOn) inspection.reviewedOn = details.reviewedOn;
      if (details.outdated) inspection.outdated = true;
      if (details.versions.length) {
        inspection.versionCount = details.versions.length;
        inspection.reviewVersions = details.versions.filter(version => version.needsReview).length;
      }
    } catch {
      inspection.unchecked = true;
    }
    signal?.throwIfAborted();
    if (record.fingerprint) {
      try {
        const bytes = await this.storage.readScreenshot(path);
        signal?.throwIfAborted();
        inspection.outside = record.fingerprint !== await fingerprintOf(bytes);
      } catch {
        signal?.throwIfAborted();
        inspection.unchecked = true;
      }
    }
    return inspection;
  }

  /** Inspect only the records for this attachment. Opening it for editing could pair or move Originals. */
  async inspectForExport(path: string, missingFrames: readonly number[] = []): Promise<ExportInspection> {
    if (!await this.storage.exists(path)) return { missing: true, excluded: [] };
    const { fingerprint: _fingerprint, ...inspection } = await this.inspectRecords(path, missingFrames);
    return inspection;
  }

  /** Export already has a Frame inventory. The sidebar checks it here while the record is in memory. */
  private async inspectRecords(path: string, missingFrames?: readonly number[], signal?: AbortSignal)
    : Promise<ExportInspection & { fingerprint?: string | null }> {
    const result: ExportInspection = { excluded: [] };
    const paths = this.originalPaths(path);
    const frames = framesPaths(paths);
    if (frames && await this.storage.exists(frames.record)) {
      signal?.throwIfAborted();
      result.excluded.push(frames.record);
      const text = await this.storage.read(frames.record).catch(() => null);
      if (!text || !supportsEditingFormat(text)) return { ...result, unchecked: true };
      const sequence = readSequence(text);
      if (!sequence) return { ...result, unchecked: true };
      const originals = sequenceOriginals(text);
      if (sequence.frames.length !== originals.length) return { ...result, unchecked: true };
      const reversible: number[] = [];
      const missing = new Set(missingFrames ?? await this.missingFrames(frames, originals, signal));
      if (!missingFrames && missing.size) result.missingOriginal = true;
      for (const [index, frame] of sequence.frames.entries()) {
        if (!missing.has(index + 1)) result.excluded.push(frames.folder + '/' + frame.original);
        if (!frame.burned && pixelations(frame.state).length) reversible.push(index + 1);
      }
      if (reversible.length) result.reversible = reversible;
      return { ...result, fingerprint: sequence.fingerprint };
    }
    signal?.throwIfAborted();
    const original = await this.storage.exists(paths.image);
    if (original) result.excluded.push(paths.image);
    signal?.throwIfAborted();
    if (!await this.storage.exists(paths.marks)) return result;
    if (!original) result.missingOriginal = true;
    result.excluded.push(paths.marks);
    signal?.throwIfAborted();
    const text = await this.storage.read(paths.marks).catch(() => null);
    if (!text || !supportsEditingFormat(text)) return { ...result, unchecked: true };
    const { fingerprint } = readRecord(text);
    if (reversibleStill(text)) result.reversible = true;
    return { ...result, fingerprint };
  }

  /** Whether a Screenshot already has an Original of its own, as a plain Screenshot or a Screenshot sequence. */
  async hasOriginal(path: string): Promise<boolean> {
    return await this.storage.exists(this.originalPaths(path).image) || await this.isSequence(path);
  }

  /**
   * The Fingerprint a Screenshot's Original was last saved for, null when it was saved before Fingerprints existed;
   * null in place of the whole answer when the Screenshot has no Original.
   */
  async savedFingerprint(path: string): Promise<{ fingerprint: string | null } | null> {
    const sequence = await this.sequenceOf(path);
    if (sequence) return { fingerprint: sequence.record.fingerprint };
    const paths = this.originalPaths(path);
    const marks = await this.storage.exists(paths.marks);
    if (!marks && !(await this.storage.exists(paths.image))) return null;
    return { fingerprint: marks ? readRecord(await this.storage.read(paths.marks)).fingerprint : null };
  }

  /** The Fingerprint of the Screenshot at a path as it is now, or null when there is none. */
  async screenshotFingerprint(path: string): Promise<string | null> {
    if (!(await this.storage.exists(path))) return null;
    return fingerprintOf(await this.storage.readScreenshot(path));
  }

  /** Moves a Screenshot's Original, marks and Frames to follow the Screenshot to a new path. Throws when one can't. */
  async moveOriginal(from: string, to: string): Promise<void> {
    const target = this.originalPaths(to);
    await this.relocate(this.originalPaths(from), target, 'move');
    await this.reindex(target);
  }

  /** A Screenshot's Original, marks and Frames into the trash, so a deleted Screenshot's marks can still be recovered. */
  async trashOriginal(path: string, deleted = false): Promise<void> {
    const paths = this.originalPaths(path);
    try {
      for (const target of [paths.image, paths.marks, framesPaths(paths)?.folder]) if (target) await this.storage.trash(target);
      if (deleted && await this.details.ownsFolder(versionsFolder(paths))) {
        await this.storage.trash(versionsFolder(paths));
      }
      await this.pruneFolder(paths.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved to the trash', error);
    }
  }

  /** Each Original whose pixelation is not burned in yet, a Frame's of a Screenshot sequence included. */
  async clearOriginals(previous: readonly string[] = []): Promise<ClearOriginals> {
    const remembered = new Set(previous.filter(path => isVaultFolderPath(path) && !this.storage.skippedFolders.has(path.split('/')[0]!)));
    const folders = new Set(await this.originalsFolders(this.settings().originalsFolder, remembered));
    for (const path of remembered) {
      if (!folders.has(path) && await this.storage.exists(path).catch(() => true)) folders.add(path);
    }
    const entries: OriginalGroup[] = [];
    const locations: ClearOriginals['locations'] = [];
    let count = 0;
    const issues = new Map<string, FileIssue>();
    for (const folder of folders) {
      // A previous folder can now be an ordinary file or inaccessible. Keep other locations reviewable.
      const inventory = await inspectOriginals(this.storage, folder).catch(() => null);
      if (!inventory) {
        issues.set(folder, { reason: 'access', file: folder });
        locations.push({ folder, count: 0, skipped: 1 });
        continue;
      }
      let found = 0;
      for (const group of inventory.groups) {
        if (!group.count) continue;
        entries.push(group);
        found += group.count;
      }
      locations.push({ folder, count: found, skipped: inventory.issues.size });
      for (const [path, issue] of inventory.issues) issues.set(path, issue);
      count += found;
    }
    const frames = await frameLabels(this.storage, entries);
    return {
      count, locations, skipped: issues.size, [clearEntries]: entries, issues, frames,
      pendingPaths: entries.flatMap(affectedImages).sort(compareOriginals(frames)), unverifiedPaths: [...issues.keys()].sort(comparePaths),
    };
  }

  /** Render only the selected pending Original with its latest marks. Never pair, restore or save a file here. */
  async loadPixelationPreview(source: ClearOriginals | BurnInReview, path: string) {
    // Inside confirmation, use the same narrowed targets and image checks as the pending write.
    const target = burnTargets in source ? source[burnTargets].find(({ fingerprints }) => fingerprints.has(path)) : undefined;
    const group = clearEntries in source ? source[clearEntries].find((entry) => affectedImages(entry).includes(path)) : target?.group;
    const frame = source.frames.get(path);
    const folder = frame ? parentPath(parentPath(path)) : parentPath(path);
    if (!group || baseName(folder) !== this.settings().originalsFolder) throw new ReviewError({ reason: 'changed' });
    const bytes = target ? await this.reviewedImage(path, target.fingerprints) : await this.readReviewImage(path);
    const text = await this.burnInRecord(group.record, group.text);
    const comparison = readComparison(text);
    const start = readRecord(text).startingNumber ?? 1;
    if (comparison) {
      const [left, right] = comparison.sides;
      const [image, second] = await this.renderer.unpack(bytes, comparison.sides);
      return {
        image, state: left.state, firstStep: start, comparison,
        second: { image: second, state: right.state, firstStep: start + stepCount(left.state) },
      };
    }
    const image = await this.renderer.decode(bytes, imageType(path));
    try {
      let state: Annotations;
      let firstStep = start;
      if (frame) {
        const { stepFallback, legacyLineColour } = this.settings();
        const sequence = readSequence(text, stepFallback, legacyLineColour);
        const selected = sequence?.frames[frame.number - 1];
        if (!sequence || !selected || parentPath(group.record) + '/' + selected.original !== path) {
          throw new ReviewError({ reason: 'changed' });
        }
        state = fitToImage(selected.state, image);
        firstStep = firstStepNumbers(sequence.frames.map((f) => f.state), sequence.startingNumber)[frame.number - 1]!;
      } else {
        state = this.readMarks(text, image);
      }
      if (!pixelations(state).length) throw new ReviewError({ reason: 'changed' });
      return { image, state, firstStep };
    } catch (error) {
      image.close();
      throw error;
    }
  }

  /** Only read image bytes on explicit review. Capture the precise files and order behind the confirmation. */
  async reviewBurnIn(clear: ClearOriginals, onProgress?: BatchProgress): Promise<BurnInReview> {
    const progress = batchProgress(clear.count, onProgress);
    let checked = 0;
    progress(0);
    const targets: BurnInReview[typeof burnTargets] = [];
    const folders = new Map<string, ReviewFolder>();
    const issues = new Map(clear.issues);
    const current = this.settings().originalsFolder;
    let count = 0;
    for (const group of clear[clearEntries]) {
      const sequence = group.clearFrames.length > 0;
      const parent = parentPath(group.record);
      const folder = sequence ? parentPath(parent) : parent;
      const images = affectedImages(group);
      const fingerprints = new Map<string, string>();
      const name = clear.frames.get(images[0]!)?.name ?? baseName(images[0]!);
      try {
        await this.burnInRecord(group.record, group.text);
        for (const path of images) {
          fingerprints.set(path, await fingerprintOf(await this.readReviewImage(path)));
          progress(checked + fingerprints.size);
        }
      } catch (error) {
        // If a file disappeared or a sequence changed, do not offer the stale edit.
        issues.set(group.record, problem(error, 'access'));
        continue;
      } finally {
        checked += images.length;
        progress(checked);
      }
      targets.push({ folder, group, fingerprints });
      let location = folders.get(folder);
      if (!location) {
        location = { folder, previous: baseName(folder) !== current, count: 0, screenshots: [] };
        folders.set(folder, location);
      }
      location.screenshots.push({
        name,
        totalFrames: sequence ? group.images.length : 0,
        frames: group.clearFrames.map(({ index }) => ({
          number: index + 1, file: group.images[index]!.slice(folder.length + 1),
        })),
      });
      location.count += images.length;
      count += images.length;
    }
    const ordered = [...folders.values()].sort((a, b) => Number(a.previous) - Number(b.previous) || comparePaths(a.folder, b.folder));
    for (const location of ordered) location.screenshots.sort((a, b) => comparePaths(a.name, b.name));
    return {
      count, folders: ordered, deferred: [], unchecked: [...issues.keys()].sort(comparePaths), issues, frames: clear.frames, [burnTargets]: targets,
    };
  }

  /**
   * Burns the pixelation into these Originals (Secure pixelation). The Screenshots themselves do not change, so their
   * Fingerprints stay. One Original that fails does not stop the others; it is logged and counted.
   */
  async burnIn(review: BurnInReview, onProgress?: BatchProgress): Promise<BurnInResult> {
    const progress = batchProgress(review.count, onProgress);
    let processed = 0;
    progress(0);
    const issues = new Map(review.issues);
    const changedEdits = new Map<string, string[]>();
    const paths: BurnInResult['paths'] = { burned: [], failed: [], skipped: [...review.unchecked] };
    for (const { group, fingerprints } of review[burnTargets]) {
      const path = group.record;
      const ids = new Set(group.clearFrames.map(({ id }) => id));
      try {
        const text = await this.burnInRecord(path, group.text);
        if (ids.size) {
          let frames = 0;
          const saved = await this.burnInFrames(path, ids, text, fingerprints, issues, () => {
            // Hold the final step until the shared sequence record has been written.
            if (++frames < fingerprints.size) progress(processed + frames);
          });
          for (const image of fingerprints.keys()) {
            (saved.has(image) ? paths.burned : paths.failed).push(image);
          }
        } else {
          const image = group.images[0]!;
          await this.burnInOriginal(path, image, text, fingerprints);
          paths.burned.push(image);
        }
      } catch (error) {
        const issue = problem(error, 'render');
        if (issue.reason === 'newer' || issue.reason === 'unsupported' || issue.reason === 'invalid') {
          issues.set(path, issue);
          changedEdits.set(path, [...fingerprints.keys()]);
          paths.skipped.push(path);
          continue;
        }
        // An unsuccessful record write can follow a successful image write. Only report confirmed completions.
        for (const image of fingerprints.keys()) {
          if (!issues.has(image)) issues.set(image, issue);
          paths.failed.push(image);
        }
        console.error(`Editable Screenshots: the pixelation of ${path} could not be burned in`, error);
      } finally {
        // A changed record can rule out several frames at once.
        processed += fingerprints.size;
        progress(processed);
      }
    }
    const { frames } = review;
    for (const list of Object.values(paths)) list.sort(compareOriginals(frames));
    return {
      confirmed: review.count, deferred: review.deferred, changedEdits, burned: paths.burned.length, failed: paths.failed.length,
      skipped: paths.skipped.length, paths, issues, frames,
    };
  }

  // Sync may have replaced a record since the batch preview or even during rendering.
  private async burnInRecord(path: string, expected: string): Promise<string> {
    const text = await this.storage.read(path).catch((error: unknown) => {
      throw new ReviewError({ reason: 'access', file: path }, error);
    });
    if (text === expected) return text;
    if (!supportsEditingFormat(text)) throw new ReviewError(rejectedFormat(text));
    throw new ReviewError({ reason: 'changed', file: path });
  }

  private async readReviewImage(path: string): Promise<ArrayBuffer> {
    try {
      return await this.storage.readBinary(path);
    } catch (error) {
      const exists = await this.storage.exists(path).catch(() => true);
      throw new ReviewError({ reason: exists ? 'access' : 'missingImage', file: path }, error);
    }
  }

  private async reviewedImage(path: string, fingerprints: ReadonlyMap<string, string>): Promise<ArrayBuffer> {
    const bytes = await this.readReviewImage(path);
    if (await fingerprintOf(bytes) !== fingerprints.get(path)) throw new ReviewError({ reason: 'changed', file: path });
    return bytes;
  }

  private async verifyBurnedImage(path: string, expected: ArrayBuffer): Promise<void> {
    const actual = await this.storage.readBinary(path).catch((error: unknown) => {
      throw new ReviewError({ reason: 'unconfirmed', file: path }, error);
    });
    const rendered = new Uint8Array(expected);
    const saved = new Uint8Array(actual);
    if (rendered.length !== saved.length) throw new ReviewError({ reason: 'changed', file: path });
    for (let i = 0; i < rendered.length; i++) {
      if (rendered[i] !== saved[i]) throw new ReviewError({ reason: 'changed', file: path });
    }
  }

  // The image may already be written when the editing record fails. Avoid claiming those pixels are still clear.
  private async confirmBurnIn(path: string, expected: string, updated: string): Promise<void> {
    try {
      await this.burnInRecord(path, expected);
      await this.storage.write(path, updated);
    } catch (error) {
      throw new ReviewError({ reason: 'unconfirmed', file: path }, error);
    }
  }

  private async burnInOriginal(marks: string, original: string, text: string, fingerprints: ReadonlyMap<string, string>): Promise<void> {
    const comparison = readComparison(text);
    if (comparison) {
      const images = await this.renderer.unpack(await this.reviewedImage(original, fingerprints), comparison.sides);
      try {
        const bytes = await this.packComparison(images, comparison.sides, true);
        const record = readRecord(text);
        await this.reviewedImage(original, fingerprints);
        await this.burnInRecord(marks, text);
        await this.storage.writeBinary(original, bytes).catch((error: unknown) => {
          throw new ReviewError({ reason: 'write' }, error);
        });
        await this.verifyBurnedImage(original, bytes);
        await this.confirmBurnIn(marks, text, serializeComparison(comparison, record.fingerprint!, record.startingNumber));
        return;
      } finally {
        for (const image of images) image.close();
      }
    }
    const type = imageType(original);
    const image = await this.renderer.decode(await this.reviewedImage(original, fingerprints), type);
    try {
      const state = this.readMarks(text, image);
      const bytes = await this.renderer.burnPixelation(image, state, type);
      await this.reviewedImage(original, fingerprints);
      await this.burnInRecord(marks, text);
      await this.storage.writeBinary(original, bytes).catch((error: unknown) => {
        throw new ReviewError({ reason: 'write' }, error);
      });
      await this.verifyBurnedImage(original, bytes);
      await this.confirmBurnIn(marks, text, serializeAnnotations(state, { ...readRecord(text), burned: true }));
    } finally {
      image.close();
    }
  }

  // The Frames of one Screenshot sequence; `sequence.json` is written once, for every Frame that was burned in.
  private async burnInFrames(
    path: string, ids: Set<string>, text: string, fingerprints: ReadonlyMap<string, string>,
    issues: Map<string, FileIssue>, frameProcessed: () => void,
  ): Promise<Set<string>> {
    const { stepFallback, legacyLineColour } = this.settings();
    const sequence = readSequence(text, stepFallback, legacyLineColour);
    const saved = new Set<string>();
    if (!sequence) return saved;
    const folder = parentPath(path);
    // Finish rendering all Frames before writing any Original so a newer edit protects the whole sequence.
    const pending: { original: string; frame: FrameRecord; state: Annotations; bytes: ArrayBuffer }[] = [];
    for (const frame of sequence.frames) {
      const original = `${folder}/${frame.original}`;
      if (!ids.has(frame.id) || frame.burned) continue;
      try {
        const type = imageType(frame.original);
        const image = await this.renderer.decode(await this.reviewedImage(original, fingerprints), type);
        try {
          const state = fitToImage(frame.state, image);
          pending.push({ original, frame, state, bytes: await this.renderer.burnPixelation(image, state, type) });
        } finally {
          image.close();
        }
      } catch (error) {
        issues.set(original, problem(error, 'render'));
        frameProcessed();
        console.error(`Editable Screenshots: the pixelation of a Frame in ${path} could not be burned in`, error);
      }
    }
    if (pending.length) await this.burnInRecord(path, text);
    const written: typeof pending = [];
    for (const item of pending) {
      const { original, bytes } = item;
      try {
        await this.reviewedImage(original, fingerprints);
        await this.burnInRecord(path, text);
        await this.storage.writeBinary(original, bytes);
        written.push(item);
      } catch (error) {
        issues.set(original, problem(error, 'write'));
        console.error(`Editable Screenshots: the pixelation of ${original} could not be burned in`, error);
      }
      frameProcessed();
    }
    // Sync can replace an earlier Frame during a later write. Verify the whole batch before certifying any Frame.
    for (const { original, frame, state, bytes } of written) {
      try {
        await this.verifyBurnedImage(original, bytes);
        frame.state = state;
        frame.burned = true;
        saved.add(original);
      } catch (error) {
        issues.set(original, problem(error, 'unconfirmed'));
      }
    }
    if (saved.size) await this.confirmBurnIn(path, text, serializeSequence(sequence));
    return saved;
  }

  originalsFolderConflict(name: string): Promise<string | null> {
    return folderConflict(this.storage, name);
  }

  /** Move verified edits only. Leave unrelated and conflicting paths available for review. */
  async moveOriginalsFolders(from: string, to: string, reviewed?: string[]): Promise<MoveResult> {
    try {
      const folders = reviewed ?? await this.originalsFolders(from);
      return await moveGroups(this.storage, folders, to);
    } finally {
      this.index = null;
    }
  }

  /** Every Originals folder with this name, hidden ones included, outside the folders the Storage skips. */
  async originalsFolders(name: string, remembered?: ReadonlySet<string>): Promise<string[]> {
    const found: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      const contents = await this.storage.list(folder).catch((error: unknown) => {
        // The privacy check inspects remembered paths individually and reports access failures there.
        if (remembered?.has(folder)) return null;
        throw error;
      });
      for (const path of contents?.folders ?? []) {
        const name_ = baseName(path);
        if (!parentPath(path) && this.storage.skippedFolders.has(name_)) continue;
        if (name_ === name) found.push(path);
        else await walk(path);
      }
    };
    await walk('');
    return found;
  }

  // A Screenshot without an Original may be a renamed or copied one: an Original whose Fingerprint matches its bytes
  // is moved to it when its own Screenshot is gone, or copied when that still exists (a Screenshot copy).
  private async pair(path: string): Promise<void> {
    const fingerprint = await fingerprintOf(await this.storage.readScreenshot(path));
    const marks = await this.findByFingerprint(fingerprint);
    if (!marks) return;
    let from: OriginalPaths;
    let source: string;
    if (isSequenceRecord(marks)) {
      source = screenshotForFrames(marks);
      from = originalPathsForFrames(marks);
    } else {
      const image = await this.originalBeside(marks);
      if (!image) return;
      source = screenshotForOriginal(image);
      from = { folder: parentPath(marks), image, marks };
    }
    await this.requireEditable(source);
    const copy = source !== path && await this.storage.exists(source);
    const to = this.originalPaths(path);
    await this.relocate(from, to, copy ? 'copy' : 'move');
    await this.reindex(to);
  }

  private async relocate(from: OriginalPaths, to: OriginalPaths, how: 'move' | 'copy'): Promise<void> {
    for (const key of ['image', 'marks'] as const) {
      if (from[key] === to[key] || !(await this.storage.exists(from[key]))) continue;
      await this.ensureFolder(to.folder);
      if (how === 'copy') await this.storage.copy(from[key], to[key]);
      else await this.storage.rename(from[key], to[key]);
    }
    const frames = { from: framesPaths(from)?.folder, to: framesPaths(to)?.folder };
    if (frames.from && frames.to && frames.from !== frames.to && await this.storage.exists(frames.from)) {
      await this.ensureFolder(to.folder);
      if (how === 'copy') await this.copyFolder(frames.from, frames.to);
      else await this.storage.rename(frames.from, frames.to);
    }
    if (how === 'move') {
      await this.moveDetails(from, to);
      await this.pruneFolder(from.folder);
    }
  }

  private async moveDetails(from: OriginalPaths, to: OriginalPaths): Promise<void> {
    const source = versionsFolder(from), target = versionsFolder(to);
    if (source === target || !await this.details.ownsFolder(source)) return;
    if (await this.storage.exists(target)) throw new Error('Review or version files already exist');
    await this.ensureFolder(to.folder);
    await this.storage.rename(source, target);
  }

  private async copyFolder(from: string, to: string): Promise<void> {
    await this.ensureFolder(to);
    for (const path of (await this.storage.list(from)).files) await this.storage.copy(path, `${to}/${baseName(path)}`);
  }

  // Records where the Original now is under its Fingerprint: a Screenshot sequence's `sequence.json`, or marks JSON.
  private async reindex(paths: OriginalPaths): Promise<void> {
    if (!this.index) return;
    const frames = framesPaths(paths);
    if (frames && await this.storage.exists(frames.record)) {
      const fingerprint = readSequence(await this.storage.read(frames.record))?.fingerprint;
      if (fingerprint) this.index.entries.set(fingerprint, frames.record);
    } else if (await this.storage.exists(paths.marks)) {
      const { fingerprint } = readRecord(await this.storage.read(paths.marks));
      if (fingerprint) this.index.entries.set(fingerprint, paths.marks);
    }
  }

  private async findByFingerprint(fingerprint: string): Promise<string | null> {
    let index = this.index ?? await this.buildIndex();
    let marks = index.entries.get(fingerprint);
    if (marks && !(await this.storage.exists(marks))) marks = undefined;
    if (!marks && this.now() - index.built > indexMaxAge) {
      index = await this.buildIndex();
      marks = index.entries.get(fingerprint);
    }
    return marks ?? null;
  }

  private async buildIndex(): Promise<{ built: number; entries: Map<string, string> }> {
    const entries = new Map<string, string>();
    for (const folder of await this.originalsFolders(this.settings().originalsFolder)) {
      const { files, folders } = await this.storage.list(folder);
      for (const path of files) {
        if (!path.endsWith('.json')) continue;
        const { fingerprint } = readRecord(await this.storage.read(path));
        if (fingerprint) entries.set(fingerprint, path);
      }
      for (const record of await this.sequenceRecords(folders)) {
        const fingerprint = readSequence(await this.storage.read(record))?.fingerprint;
        if (fingerprint) entries.set(fingerprint, record);
      }
    }
    this.index = { built: this.now(), entries };
    return this.index;
  }

  // The `sequence.json` of each Screenshot sequence among the subfolders of an Originals folder.
  private async sequenceRecords(folders: string[]): Promise<string[]> {
    const records: string[] = [];
    for (const folder of folders) {
      const record = sequenceRecordIn(folder);
      if (isSequenceRecord(record) && await this.storage.exists(record)) records.push(record);
    }
    return records;
  }

  // The Original among the files beside a marks JSON: same name, an image extension.
  private async originalBeside(marks: string): Promise<string | null> {
    return originalForMarks(marks, (await this.storage.list(parentPath(marks))).files);
  }

  // The Screenshot sequence a Screenshot is, from its `sequence.json`; null for a plain Screenshot.
  private async sequenceOf(path: string): Promise<{ frames: FramesPaths; record: SequenceRecord } | null> {
    const frames = framesPaths(this.originalPaths(path));
    if (!frames || !(await this.storage.exists(frames.record))) return null;
    const { stepFallback, legacyLineColour } = this.settings();
    const record = readSequence(await this.storage.read(frames.record), stepFallback, legacyLineColour);
    return record ? { frames, record } : null;
  }

  private readMarks(text: string, image: ImageBitmap): Annotations {
    const { stepFallback, legacyLineColour } = this.settings();
    return readAnnotations(text, image, stepFallback, legacyLineColour);
  }

  private originalPaths(path: string): OriginalPaths {
    return originalPaths(path, this.settings().originalsFolder);
  }

  private async ensureFolder(folder: string): Promise<void> {
    if (!(await this.storage.exists(folder))) await this.storage.mkdir(folder);
  }

  private async removeOriginal(path: string): Promise<void> {
    const paths = this.originalPaths(path);
    try {
      for (const key of ['image', 'marks'] as const) if (await this.storage.exists(paths[key])) await this.storage.remove(paths[key]);
      await this.pruneFolder(paths.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be deleted', error);
    }
  }

  private async pruneFolder(folder: string): Promise<void> {
    if (!(await this.storage.exists(folder))) return;
    const { files, folders } = await this.storage.list(folder);
    if (!files.length && !folders.length) await this.storage.removeFolder(folder);
  }
}
