// A Replacement is prepared in memory. Only the editor's normal Save can publish it.
import { isScreenshotPath, pastedExtensions } from './files';
import { fingerprintOf } from './fingerprint';
import { redactions, type Annotations, type Rect, type Size } from './marks';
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

/** Coordinates belong to the full Original. Round rectangles outwards so a mask never shrinks to zero. */
export function transferAnnotations(previous: Annotations, from: Size, to: Size): Annotations {
  const state = structuredClone(previous);
  if (from.width === to.width && from.height === to.height) return state;
  const x = (px: number) => px * to.width / from.width;
  const y = (px: number) => px * to.height / from.height;
  function resize(rect: Rect): void {
    const left = Math.floor(x(rect.x));
    const top = Math.floor(y(rect.y));
    rect.w = Math.ceil(x(rect.x + rect.w)) - left;
    rect.h = Math.ceil(y(rect.y + rect.h)) - top;
    rect.x = left;
    rect.y = top;
  }
  if (state.crop) resize(state.crop);
  for (const area of state.textAreas) resize(area);
  for (const mark of state.marks) {
    if (mark.type === 'arrow') {
      mark.x1 = Math.round(x(mark.x1));
      mark.y1 = Math.round(y(mark.y1));
      mark.x2 = Math.round(x(mark.x2));
      mark.y2 = Math.round(y(mark.y2));
    } else if (mark.type === 'step') {
      mark.x = Math.round(x(mark.x));
      mark.y = Math.round(y(mark.y));
    } else resize(mark);
  }
  return state;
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
