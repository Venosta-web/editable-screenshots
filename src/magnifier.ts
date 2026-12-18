import type { Point, Rect } from './marks';
import { isColour } from './stepStyle';

/** Both positions are in Original pixels. Never keep a copy of the pixels under the source. */
export interface Magnifier extends Point {
  type: 'magnifier';
  source: Rect;
  zoom: number;
  colour: string;
  line: boolean;
  margin?: true;
}

export const minZoom = 1.5;
export const maxZoom = 6;

export function readMagnifier(value: Record<string, unknown>): Magnifier | null {
  const { x, y, source, zoom, colour, line, margin } = value;
  const pixel = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n);
  if (!pixel(x) || !pixel(y) || !source || typeof source !== 'object' ||
      typeof zoom !== 'number' || !(zoom >= minZoom && zoom <= maxZoom) ||
      !isColour(colour) || typeof line !== 'boolean' || (margin !== undefined && margin !== true)) return null;
  const { x: sx, y: sy, w, h } = source as Partial<Rect>;
  if (!pixel(sx) || !pixel(sy) || !pixel(w) || !pixel(h) || w < 1 || h < 1) return null;
  return { type: 'magnifier', x, y, source: { x: sx, y: sy, w, h }, zoom, colour, line, ...(margin ? { margin } : {}) };
}

export function magnifierBox({ x, y, source, zoom }: Magnifier): Rect {
  return { x, y, w: Math.round(source.w * zoom), h: Math.round(source.h * zoom) };
}

export function keepInside(box: Rect, view: Rect): Point {
  return {
    x: Math.round(Math.max(view.x, Math.min(box.x, view.x + view.w - box.w))),
    y: Math.round(Math.max(view.y, Math.min(box.y, view.y + view.h - box.h))),
  };
}

export function newMagnifier(source: Rect, crop: Rect, view: Rect, colour: string): Magnifier {
  const mark: Magnifier = { type: 'magnifier', x: 0, y: 0, source, zoom: 2, colour, line: true };
  return { ...mark, ...besideSource(magnifierBox(mark), source, view, crop) };
}

/** Prefer a margin that fits the callout. Extracted text can itself come from a margin. */
export function besideSource({ w, h }: Rect, source: Rect, view: Rect, crop: Rect): Point {
  const x = source.x + (source.w - w) / 2, y = source.y + (source.h - h) / 2;
  const beside = (rect: Rect, centre: boolean) => {
    const right = rect.x + rect.w, bottom = rect.y + rect.h;
    const gap = (space: number) => centre ? space / 2 : 16;
    const east = view.x + view.w - right - w, west = rect.x - view.x - w;
    const south = view.y + view.h - bottom - h, north = rect.y - view.y - h;
    return [
      { x: right + gap(east), y, room: east },
      { x: rect.x - w - gap(west), y, room: west },
      { x, y: bottom + gap(south), room: south },
      { x, y: rect.y - h - gap(north), room: north },
    ].sort((a, b) => b.room - a.room)[0]!;
  };
  const inside = source.x >= crop.x && source.y >= crop.y
    && source.x + source.w <= crop.x + crop.w && source.y + source.h <= crop.y + crop.h;
  const margin = beside(crop, true);
  const at = inside && margin.room >= 0 ? margin : beside(source, false);
  return keepInside({ ...at, w, h }, view);
}

/** Only whole pixels inside the Crop may be enlarged, even during a drag. */
export function visibleSource(source: Rect, crop: Rect): Rect | null {
  const x = Math.ceil(Math.max(source.x, crop.x)), y = Math.ceil(Math.max(source.y, crop.y));
  const w = Math.floor(Math.min(source.x + source.w, crop.x + crop.w)) - x;
  const h = Math.floor(Math.min(source.y + source.h, crop.y + crop.h)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
