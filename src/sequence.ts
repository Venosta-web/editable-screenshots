// A Screenshot sequence: its Frames, their order and the interval, kept in `sequence.json` in the sequence's own
// folder beside the Originals (ADR 0012). Nothing here touches Obsidian or the DOM.
import { clampRect, readAnnotations, type Annotations, type Point, type Size } from './marks';
import { defaultStepStyle, type StepStyle } from './stepStyle';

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
}

export interface SequenceRecord {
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

/**
 * Reads `sequence.json`. Frames it does not understand are dropped instead of failing, as with the marks of a
 * Screenshot, so a damaged file still opens with the Frames that survived. An Original's file name must be the
 * Frame's own id with an image extension: the JSON never points outside the sequence's folder. Null when nothing
 * usable is left.
 */
export function readSequence(text: string, fallback: StepStyle = defaultStepStyle): SequenceRecord | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const record = data as { interval?: unknown; fingerprint?: unknown; frames?: unknown };
  const frames: FrameRecord[] = [];
  const ids = new Set<string>();
  for (const frame of Array.isArray(record.frames) ? record.frames as unknown[] : []) {
    if (!frame || typeof frame !== 'object') continue;
    const { id, original, burned } = frame as { id?: unknown; original?: unknown; burned?: unknown };
    if (typeof id !== 'string' || !frameIdPattern.test(id) || ids.has(id)) continue;
    if (typeof original !== 'string' || originalPattern.exec(original)?.[1] !== id) continue;
    ids.add(id);
    frames.push({ id, original, state: readAnnotations(JSON.stringify(frame), unbounded, fallback), burned: burned === true });
  }
  if (!frames.length) return null;
  const fingerprint = typeof record.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(record.fingerprint) ? record.fingerprint : null;
  const interval = typeof record.interval === 'number' ? clampInterval(record.interval) : defaultInterval;
  return { interval, fingerprint, frames };
}

export function serializeSequence(sequence: SequenceRecord): string {
  const data = {
    version: 1,
    interval: sequence.interval,
    ...(sequence.fingerprint ? { fingerprint: sequence.fingerprint } : {}),
    frames: sequence.frames.map(({ id, original, state, burned }) => ({
      id, original, crop: state.crop, marks: state.marks, ...(burned ? { burned: true } : {}),
    })),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** The Frame's crop, now that its image size is known, as `readAnnotations` would have read it. */
export function fitToImage(state: Annotations, image: Size): Annotations {
  if (!state.crop) return state;
  const crop = clampRect(state.crop, image);
  return { ...state, crop: crop.w >= 1 && crop.h >= 1 ? crop : null };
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
 * never scaled, so their text stays sharp and their Step markers keep their size (ADR 0012).
 */
export function sequenceLayout(frames: Size[]): SequenceLayout {
  const canvas = {
    width: Math.max(1, ...frames.map((frame) => frame.width)),
    height: Math.max(1, ...frames.map((frame) => frame.height)),
  };
  const offsets = frames.map((frame) => ({
    x: Math.floor((canvas.width - frame.width) / 2), y: Math.floor((canvas.height - frame.height) / 2),
  }));
  return { canvas, offsets };
}

/** The number of each Frame's first Step marker: numbering continues from one Frame to the next. */
export function firstStepNumbers(frames: Annotations[]): number[] {
  let next = 1;
  return frames.map((state) => {
    const first = next;
    next += state.marks.filter((mark) => mark.type === 'step').length;
    return first;
  });
}
