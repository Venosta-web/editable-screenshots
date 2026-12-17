import type { Item, Rect } from './marks';
import { isColour } from './stepStyle';

/** Output pixels around the Crop. A null fill leaves the added space transparent. */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
  fill: string | null;
}

export const sides = ['top', 'right', 'bottom', 'left'] as const;

export function validMargins(value: unknown): value is Margins {
  if (!value || typeof value !== 'object') return false;
  const margins = value as Margins;
  return (margins.fill === null || isColour(margins.fill)) &&
    sides.every((side) => Number.isSafeInteger(margins[side]) && margins[side] >= 0 && margins[side] <= 32767);
}

/** Stay in Original coordinates. Only the viewport moves when a margin changes. */
export function withMargins(crop: Rect, margins?: Margins): Rect {
  if (!margins) return crop;
  const { top, right, bottom, left } = margins;
  return { x: crop.x - left, y: crop.y - top, w: crop.w + left + right, h: crop.h + top + bottom };
}

export function usesMargin(item: Item): boolean {
  return 'margin' in item && item.margin === true;
}

export function itemView(item: Item, crop: Rect, margins?: Margins): Rect {
  return usesMargin(item) ? withMargins(crop, margins) : crop;
}

// Each animated Frame is first encoded as a full-size still WebP.
export function fitsCanvas(view: Rect, type: string): boolean {
  const limit = type === 'image/webp' ? 16383 : 32767;
  return view.w <= limit && view.h <= limit && view.w * view.h <= 268435456;
}

export function marginProblem(margins: Margins | undefined, view: Rect, type: string): 'canvas-size' | 'transparency' | undefined {
  if (!margins) return;
  if (!validMargins(margins) || !fitsCanvas(view, type)) return 'canvas-size';
  if (type === 'image/jpeg' && margins.fill === null) return 'transparency';
}

/** Only an explicit placement or movement into the margin opts a mark in. Widening the Canvas
 * must never make an existing mark under the Crop visible on the blank background. */
export function placeInMargin(item: Item, crop: Rect): void {
  if (item.type !== 'step' && item.type !== 'arrow' && item.type !== 'highlight' && item.type !== 'label') return;
  const outside = (x: number, y: number) => x < crop.x || y < crop.y || x > crop.x + crop.w || y > crop.y + crop.h;
  const over = item.type === 'arrow' ? outside(item.x1, item.y1) || outside(item.x2, item.y2)
    : outside(item.x, item.y) || (item.type !== 'step' && outside(item.x + item.w, item.y + item.h))
      || (item.type === 'label' && item.target && outside(item.target.x, item.target.y));
  if (over) item.margin = true;
  else delete item.margin;
}
