// A Screenshot sequence: its Frames, their order and the interval, kept in `sequence.json` in the sequence's own
// folder beside the Originals (ADR 0014). Nothing here touches Obsidian or the DOM.
import { comparisonVersion, parseComparison } from './comparison';
import {
  clampRect, recordVersion, readAnnotations, screenshotTextAreas, supportsAnnotations,
  type Annotations, type Point, type Rect, type Size,
} from './marks';
import { defaultStepStyle, type StepStyle } from './stepStyle';
import { numbering, stepCount } from './stepNumbering';

/** How long each Frame shows, in milliseconds. */
export const defaultInterval = 2000;
export const minInterval = 500;
export const maxInterval = 10000;

const frameIdPattern = /^[0-9a-z]{1,16}$/;
const originalPattern = /^([0-9a-z]{1,16})\.(png|jpe?g|webp)$/;

export interface FrameRecord {
  /** Stable across reordering, so a Frame's Original keeps its file name. */
  id: string;
  /** The file name of the Frame's Original in the sequence's folder: its id and the image's own extension. */
  original: string;
  /** Crop and marks in pixels of the Frame's Original. The crop is checked against the image once it is loaded. */
  state: Annotations;
  /** Every pixelation is burned into the Frame's Original as well (Secure pixelation). */
  burned: boolean;
  /** The Fingerprint of the Note image the Frame was made from, or null (ADR 0018). */
  source: string | null;
}

export interface SequenceRecord {
  /** One Starting number for the entire Screenshot, independent of Frame order. */
  startingNumber?: number;
  interval: number;
  /** The Fingerprint of the animated Screenshot as the editor last saved it. */
  fingerprint: string | null;
  frames: FrameRecord[];
}

export function clampInterval(value: number): number {
  if (!Number.isFinite(value)) return defaultInterval;
  return Math.min(maxInterval, Math.max(minInterval, Math.round(value)));
}

// No crop is clamped yet: the Frame's image size is unknown until its Original is read.
const unbounded = { width: Infinity, height: Infinity };

/** A still or a whole sequence is protected if any Frame would lose an unfamiliar mark on save (ADR 25). */
export function supportsEditingFormat(text: string): boolean {
  let record: unknown;
  try {
    record = JSON.parse(text);
  } catch {
    return false;
  }
  if (record && typeof record === 'object' && ('comparison' in record || ('version' in record && record.version === comparisonVersion))) {
    return !!parseComparison(record);
  }
  if (!supportsAnnotations(record)) return false;
  const { frames } = record as { frames?: unknown };
  return frames === undefined || (Array.isArray(frames) && frames.every(supportsAnnotations));
}

function validFrame(frame: unknown): frame is { id: string; original: string; burned?: unknown; source?: unknown } {
  if (!frame || typeof frame !== 'object') return false;
  const { id, original } = frame as { id?: unknown; original?: unknown };
  return typeof id === 'string' && frameIdPattern.test(id)
    && typeof original === 'string' && originalPattern.exec(original)?.[1] === id;
}

/** Export checks every position in the record. Never silently drop a damaged Frame or import editing data. */
export function sequenceOriginals(text: string): string[] {
  const record = JSON.parse(text) as { frames?: unknown } | null;
  const frames = record?.frames;
  if (!Array.isArray(frames) || frames.length < 2 || !frames.every(validFrame)
    || new Set(frames.map(frame => frame.id)).size !== frames.length) throw new Error('Incomplete sequence record');
  return frames.map(frame => frame.original);
}

/**
 * Reads `sequence.json`. Frames it does not understand are dropped instead of failing, as with the marks of a
 * Screenshot, so a damaged file still opens with the Frames that survived. An Original's file name must be the
 * Frame's own id with an image extension: the JSON never points outside the sequence's folder. Null when nothing
 * usable is left.
 */
export function readSequence(text: string, fallback: StepStyle = defaultStepStyle, legacyLineColour?: string): SequenceRecord | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const record = data as { interval?: unknown; fingerprint?: unknown; frames?: unknown; startingNumber?: unknown };
  const frames: FrameRecord[] = [];
  const ids = new Set<string>();
  for (const frame of Array.isArray(record.frames) ? record.frames as unknown[] : []) {
    if (!validFrame(frame) || ids.has(frame.id)) continue;
    const { id, original, burned, source } = frame;
    ids.add(id);
    const state = readAnnotations(JSON.stringify(frame), unbounded, fallback, legacyLineColour);
    frames.push({ id, original, state, burned: burned === true, source: isFingerprint(source) ? source : null });
  }
  if (!frames.length) return null;
  const fingerprint = isFingerprint(record.fingerprint) ? record.fingerprint : null;
  const interval = typeof record.interval === 'number' ? clampInterval(record.interval) : defaultInterval;
  return { interval, fingerprint, frames, ...numbering(record.startingNumber) };
}

function isFingerprint(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function serializeSequence(sequence: SequenceRecord): string {
  const start = numbering(sequence.startingNumber);
  const data = {
    version: Math.max(1, ...sequence.frames.map(({ state }) => recordVersion(state, start.startingNumber))),
    ...start,
    interval: sequence.interval,
    ...(sequence.fingerprint ? { fingerprint: sequence.fingerprint } : {}),
    frames: sequence.frames.map(({ id, original, state, burned, source }) => ({
      id, original, crop: state.crop, margins: state.margins, marks: state.marks,
      ...(state.textAreas.length ? { textAreas: state.textAreas.map(({ x, y, w, h }) => ({ x, y, w, h })) } : {}),
      ...(burned ? { burned: true } : {}),
      ...(source ? { source } : {}),
    })),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** The Frame's crop and Text areas, now that its image size is known, as `readAnnotations` would have read them. */
export function fitToImage(state: Annotations, image: Size): Annotations {
  const crop = state.crop ? clampRect(state.crop, image) : null;
  const textAreas = state.textAreas.flatMap((area) => {
    const clamped = clampRect(area, image);
    return clamped.w >= 1 && clamped.h >= 1 ? [{ type: 'text' as const, ...clamped }] : [];
  });
  return { ...state, crop: crop && crop.w >= 1 && crop.h >= 1 ? crop : null, textAreas };
}

/** A new Frame id, unlike any in `taken`. */
export function newFrameId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const id = Math.floor(random() * 36 ** 8).toString(36).padStart(8, '0');
    if (!used.has(id)) return id;
  }
}

export interface SequenceLayout {
  /** Wide and tall enough for every Frame. */
  canvas: Size;
  /** Where each Frame's crop sits on the canvas: centred, whole pixels. */
  offsets: Point[];
}

/**
 * The one canvas an animated image has, from the size each Frame shows at (its crop). Smaller Frames are centred,
 * never scaled, so their text stays sharp and their Step markers keep their size (ADR 0014).
 */
export function sequenceLayout(frames: Size[]): SequenceLayout {
  const canvas = {
    width: Math.max(1, ...frames.map((frame) => frame.width)),
    height: Math.max(1, ...frames.map((frame) => frame.height)),
  };
  return { canvas, offsets: frames.map((frame) => centred(frame, canvas)) };
}

function centred(frame: Size, canvas: Size): Point {
  return { x: Math.floor((canvas.width - frame.width) / 2), y: Math.floor((canvas.height - frame.height) / 2) };
}

/**
 * A Frame's Text areas in the pixels of the animated image: clipped to the Frame's crop, which shows at `shown`
 * size, and moved to where the Frame sits on the canvas. Null when the Frame has none and is read whole.
 */
export function frameTextAreas(state: Annotations, shown: Size, canvas: Size): Rect[] | null {
  const areas = screenshotTextAreas(state);
  if (!areas) return null;
  const offset = centred(shown, canvas);
  return areas.map((area) => ({ ...area, x: area.x + offset.x, y: area.y + offset.y }));
}

/** The number of each Frame's first Step marker: numbering continues from one Frame to the next. */
export function firstStepNumbers(frames: Annotations[], startingNumber = 1): number[] {
  let next = startingNumber;
  return frames.map((state) => {
    const first = next;
    next += stepCount(state);
    return first;
  });
}
