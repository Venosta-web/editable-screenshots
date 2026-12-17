// A Replacement is prepared in memory. Only the editor's normal Save can publish it.
import { pastedExtensions } from './files';
import { redactions, type Annotations, type Rect, type Size } from './marks';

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
