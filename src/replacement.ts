// A Replacement is prepared in memory. Only the editor's normal Save can publish it.
import { isScreenshotPath, pastedExtensions } from './files';
import { fingerprintOf } from './fingerprint';
import { clampRect, fullCrop, redactions, type Annotations, type Item, type Rect, type Size } from './marks';
import type { StillTarget } from './store/store';
import { screenshotMime } from './webp';

/** A local File or a read-only view of the bytes displayed in the vault. */
export interface ReplacementFile {
  name: string;
  vaultPath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export class CurrentScreenshot extends Error {}

export async function readReplacementFile(file: ReplacementFile, target: StillTarget) {
  if (file.vaultPath === target.path) throw new CurrentScreenshot();
  if (!isScreenshotPath(file.name)) throw new Error('Unsupported image extension');
  const bytes = await file.arrayBuffer();
  // The local file chooser supplies no absolute path. It can select the target or its Original too.
  if (!file.vaultPath) {
    const fingerprint = await fingerprintOf(bytes);
    if (fingerprint === target.fingerprint || fingerprint === target.original) throw new CurrentScreenshot();
  }
  const type = screenshotMime(new Uint8Array(bytes));
  if (!type) throw new Error('Unsupported image data');
  return { bytes, type };
}

/** Read only on a clipboard action. Ordinary paste in the editor still adds a Frame. */
export async function clipboardImage(clipboard: Pick<Clipboard, 'read'>): Promise<Blob | null> {
  for (const item of await clipboard.read()) {
    const type = item.types.find((candidate) => pastedExtensions.has(candidate));
    if (!type) continue;
    const blob = await item.getType(type);
    if (blob.size && pastedExtensions.has(blob.type)) return blob;
  }
  return null;
}

export type Placement = 'pixels' | 'scale';

export function suggestedPlacement(from: Size, to: Size): Placement {
  return from.width === to.width && from.height === to.height ? 'pixels' : 'scale';
}

/** The destination of the full previous Original, shared by the overlay and all its annotations. */
export function placementBounds(from: Size, to: Size, placement: Placement, percent: number): Rect {
  const base = placement === 'pixels' ? from : to;
  return {
    x: 0, y: 0,
    w: Math.max(1, Math.round(base.width * percent / 100)),
    h: Math.max(1, Math.round(base.height * percent / 100)),
  };
}

/** Always project from the unmodified edit so repeated adjustments never accumulate rounding errors. */
export function transferAnnotations(previous: Annotations, from: Size, to: Size, bounds = fullCrop(to)) {
  const state = structuredClone(previous);
  type Kind = Item['type'] | 'crop';
  const outside = new Map<Kind, number>();
  let missing = false;
  function report(kind: Kind, lost: boolean) {
    outside.set(kind, (outside.get(kind) ?? 0) + 1);
    missing ||= lost;
  }
  const x = (px: number, round = Math.round) => bounds.x + (bounds.w === from.width ? px : round(px * bounds.w / from.width));
  const y = (px: number, round = Math.round) => bounds.y + (bounds.h === from.height ? px : round(px * bounds.h / from.height));
  const off = (px: number, py: number) => px < 0 || px > to.width || py < 0 || py > to.height;
  function resize(rect: Rect, kind: Kind): Rect {
    // Round outwards on a scaled axis so even a one-pixel Redaction survives a downscale.
    const left = x(rect.x, Math.floor);
    const top = y(rect.y, Math.floor);
    const w = bounds.w === from.width ? rect.w : x(rect.x + rect.w, Math.ceil) - left;
    const h = bounds.h === from.height ? rect.h : y(rect.y + rect.h, Math.ceil) - top;
    const result = { x: left, y: top, w, h };
    if (!off(left, top) && !off(left + w, top + h)) return result;
    const clipped = clampRect(result, to);
    report(kind, clipped.w < 1 || clipped.h < 1);
    return clipped;
  }
  if (state.crop) {
    const crop = resize(state.crop, 'crop');
    state.crop = crop.w && crop.h ? crop : null;
  }
  for (const area of state.textAreas) Object.assign(area, resize(area, area.type));
  for (const mark of state.marks) {
    if (mark.type === 'arrow') {
      mark.x1 = x(mark.x1);
      mark.y1 = y(mark.y1);
      mark.x2 = x(mark.x2);
      mark.y2 = y(mark.y2);
      if (off(mark.x1, mark.y1) || off(mark.x2, mark.y2)) report(mark.type, true);
    } else if (mark.type === 'step') {
      mark.x = x(mark.x);
      mark.y = y(mark.y);
      if (off(mark.x, mark.y)) report(mark.type, true);
    } else Object.assign(mark, resize(mark, mark.type));
  }
  return { state, outside, missing };
}

/** A Crop can conceal all or part of a mask that will still be burned into the Original. */
export function redactionOutsideCrop(state: Annotations): boolean {
  const { crop } = state;
  return crop !== null && redactions(state).some(({ x, y, w, h }) =>
    x < crop.x || y < crop.y || x + w > crop.x + crop.w || y + h > crop.y + crop.h);
}

/** A visual check applies only to this capture, its current Crop and the positions of its Redactions. */
export class ReplacementReview {
  private checked: string | null = null;
  private readonly required: boolean;

  constructor(state: Annotations) {
    this.required = redactions(state).length > 0;
  }

  confirmed(state: Annotations): boolean | null {
    return this.required ? this.checked === this.key(state) : null;
  }

  confirm(state: Annotations, checked: boolean): void {
    this.checked = checked ? this.key(state) : null;
  }

  private key(state: Annotations): string {
    return JSON.stringify([state.crop, redactions(state)]);
  }
}
