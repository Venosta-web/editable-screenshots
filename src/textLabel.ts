import type { Point, Rect, Size } from './marks';

export const labelStyles = ['plain', 'warning', 'shortcut', 'code'] as const;
export type LabelStyle = (typeof labelStyles)[number];

export interface LabelContent {
  text: string;
  style: LabelStyle;
  background: boolean;
  monospace: boolean;
}

/** The box and the end of the optional connecting line are both in Original pixels. */
export interface TextLabel extends Rect, LabelContent {
  type: 'label';
  target: Point | null;
  margin?: true;
}

export function readLabel(value: Record<string, unknown>): TextLabel | null {
  const { x, y, w, h, style, text, monospace, background, target, margin } = value;
  const knownStyle = labelStyles.find((name) => name === style);
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || w <= 0 || h <= 0 ||
      typeof text !== 'string' || !text.trim() || typeof background !== 'boolean' || typeof monospace !== 'boolean' ||
      !knownStyle || (margin !== undefined && margin !== true)) return null;
  let point: Point | null = null;
  if (target !== null) {
    if (!target || typeof target !== 'object' || !('x' in target) || !('y' in target) || !finite(target.x) || !finite(target.y)) return null;
    point = { x: target.x, y: target.y };
  }
  return {
    type: 'label', x, y, w, h, text, style: knownStyle, background, monospace,
    target: point, ...(margin ? { margin } : {}),
  };
}

/** Grow with the text, keeping the author's chosen scale and top left when editing. */
export function labelBox(size: Size, scale: number, view: Rect, at?: Point): Rect {
  const fit = Math.min(scale, view.w / size.width, view.h / size.height);
  const w = Math.max(1, Math.round(size.width * fit));
  const h = Math.max(1, Math.round(size.height * fit));
  const x = at?.x ?? view.x + (view.w - w) / 2;
  const y = at?.y ?? view.y + (view.h - h) / 2;
  return {
    x: Math.round(Math.max(view.x, Math.min(x, view.x + view.w - w))),
    y: Math.round(Math.max(view.y, Math.min(y, view.y + view.h - h))), w, h,
  };
}

/** Point at the reviewed selection when visible, otherwise use the roomier side of the crop. */
export function labelTarget(box: Rect, crop: Rect, source?: Rect): Point {
  if (source) {
    const centre = { x: Math.round(source.x + source.w / 2), y: Math.round(source.y + source.h / 2) };
    if (lineStart(box, centre)) return centre;
  }
  const x = box.x + box.w / 2, y = box.y + box.h / 2;
  const tx = x < crop.x + crop.w / 2 ? crop.x + crop.w * 0.75 : crop.x + crop.w * 0.25;
  const ty = y < crop.y + crop.h / 2 ? crop.y + crop.h * 0.75 : crop.y + crop.h * 0.25;
  return { x: Math.round(tx), y: Math.round(ty) };
}

/** Intersect the ray from the centre with the edge. A line ending inside the box stays hidden. */
export function lineStart(box: Rect, target: Point): Point | null {
  const x = box.x + box.w / 2, y = box.y + box.h / 2;
  const dx = target.x - x, dy = target.y - y;
  const distance = Math.max(Math.abs(2 * dx / box.w), Math.abs(2 * dy / box.h));
  return distance > 1 ? { x: x + dx / distance, y: y + dy / distance } : null;
}
