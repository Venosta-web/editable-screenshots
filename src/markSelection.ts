// A selection holds references to the current Frame's items. It never becomes part of the editing format.
import { markBounds, moveMark, shotUnit, stepRadius, type Annotations, type Item, type Point, type Rect } from './marks';
import { itemView, type Margins } from './margins';
import { keepInside } from './magnifier';
import { spotlightIntensity } from './spotlight';

// Moving an inset or label alone leaves its source fixed. A group, duplicate or paste carries both.
function bounds(item: Item, unit: number, includeTarget = true): Rect {
  const box = markBounds(item, unit);
  if (!includeTarget) return box;
  const target = item.type === 'magnifier' ? item.source
    : item.type === 'label' && item.target ? { ...item.target, w: 0, h: 0 } : null;
  if (!target) return box;
  const x = Math.min(box.x, target.x), y = Math.min(box.y, target.y);
  return { x, y, w: Math.max(box.x + box.w, target.x + target.w) - x, h: Math.max(box.y + box.h, target.y + target.h) - y };
}

// Keep the same translation for every member, including both ends of each arrow. An item that
// already crosses the crop can move back in without forcing the rest of the group to jump.
function translation(items: readonly Item[], view: Rect, dx: number, dy: number, unit: number, duplicate = false): Point {
  let left = Infinity, right = Infinity, up = Infinity, down = Infinity;
  for (const item of items) {
    const { x, y, w, h } = bounds(item, unit, duplicate || items.length > 1);
    left = Math.min(left, x - view.x);
    right = Math.min(right, view.x + view.w - x - w);
    up = Math.min(up, y - view.y);
    down = Math.min(down, view.y + view.h - y - h);
  }
  const offset = (delta: number, before: number, after: number) => {
    const min = -Math.max(0, Math.floor(before));
    const max = Math.max(0, Math.floor(after));
    if (duplicate && after < delta && before > after) delta = -delta;
    return Math.max(min, Math.min(max, delta));
  };
  return { x: offset(dx, left, right), y: offset(dy, up, down) };
}

/** Round the displacement once, never the individual coordinates or sizes. */
export function moveSelection(items: readonly Item[], view: Rect, dx: number, dy: number, unit = shotUnit(view.w), constrain = false): Point {
  const x = Math.round(dx), y = Math.round(dy);
  const delta = items.length > 1 || constrain ? translation(items, view, x, y, unit) : { x, y };
  for (const item of items) moveMark(item, delta.x, delta.y, items.length > 1);
  return delta;
}

/** Source order is independent of click order. Step numbers follow that order. */
export function selectedItems(state: Annotations, items: readonly Item[]): Item[] {
  const selected = new Set(items);
  return [...state.marks, ...state.textAreas].filter((item) => selected.has(item));
}

export function appendItems(state: Annotations, items: readonly Item[]): void {
  // Pasted areas adopt the Frame's existing dimming level.
  let intensity = spotlightIntensity(state.marks);
  for (const item of items) {
    if (item.type === 'spotlight') {
      intensity ??= item.intensity;
      item.intensity = intensity;
    }
    if (item.type === 'text') state.textAreas.push(item);
    else state.marks.push(item);
  }
}

export function duplicateSelection(state: Annotations, items: readonly Item[], view: Rect, unit = shotUnit(view.w)): Item[] {
  const copies = structuredClone(selectedItems(state, items));
  const distance = Math.round(16 * unit);
  const delta = translation(copies, view, distance, distance, unit, true);
  for (const copy of copies) moveMark(copy, delta.x, delta.y);
  appendItems(state, copies);
  return copies;
}

/** Include fully hidden items and the radius of a step, even when its centre is visible. */
export function clippedItems(items: readonly Item[], crop: Rect, margins?: Margins): Map<Item['type'], number> {
  const clipped = new Map<Item['type'], number>();
  const unit = shotUnit(crop.w);
  for (const item of items) {
    const view = itemView(item, crop, margins);
    if (outside(bounds(item, unit), view) || (item.type === 'magnifier' && outside(item.source, crop))) {
      clipped.set(item.type, (clipped.get(item.type) ?? 0) + 1);
    }
  }
  return clipped;
}

function outside(box: Rect, view: Rect): boolean {
  return box.x < view.x || box.y < view.y || box.x + box.w > view.x + view.w || box.y + box.h > view.y + view.h;
}

/** Fit is explicit. Translate the group intact when possible, otherwise shrink it uniformly.
 * Step radii depend on the destination width and stay fixed when their centres move. */
export function fitSelection(items: readonly Item[], view: Rect, unit = shotUnit(view.w), crop = view): void {
  fitBounds(items, view, unit);
  // An inset can use the margin. Its source must still land on the capture.
  for (const item of items) {
    if (item.type !== 'magnifier') continue;
    const source = item.source;
    source.w = Math.min(source.w, crop.w);
    source.h = Math.min(source.h, crop.h);
    Object.assign(source, keepInside(source, crop));
  }
}

function fitBounds(items: readonly Item[], view: Rect, unit: number): void {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, radius = 0;
  for (const item of items) {
    const { x, y, w, h } = bounds(item, unit);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
    if (item.type === 'step') radius = Math.max(radius, Math.ceil(stepRadius(item, unit)));
  }
  const width = right - left, height = bottom - top;
  if (width <= view.w && height <= view.h) {
    const dx = Math.max(view.x - left, Math.min(0, view.x + view.w - right));
    const dy = Math.max(view.y - top, Math.min(0, view.y + view.h - bottom));
    for (const item of items) moveMark(item, dx, dy);
    return;
  }
  // Keep the outside edges of fixed-size markers inside the crop when scaling about the centre.
  const ratio = (space: number, span: number) => span <= space ? 1 :
    space > 2 * radius ? (space - 2 * radius) / (span - 2 * radius) : space / span;
  const scale = Math.min(ratio(view.w, width), ratio(view.h, height));
  const x = (px: number) => view.x + view.w / 2 + (px - (left + right) / 2) * scale;
  const y = (py: number) => view.y + view.h / 2 + (py - (top + bottom) / 2) * scale;
  for (const item of items) {
    if (item.type === 'step') {
      item.x = Math.round(x(item.x));
      item.y = Math.round(y(item.y));
    } else if (item.type === 'arrow') {
      item.x1 = Math.round(x(item.x1));
      item.y1 = Math.round(y(item.y1));
      item.x2 = Math.round(x(item.x2));
      item.y2 = Math.round(y(item.y2));
    } else if (item.type === 'magnifier') {
      item.x = Math.round(x(item.x));
      item.y = Math.round(y(item.y));
      item.source = {
        x: Math.round(x(item.source.x)), y: Math.round(y(item.source.y)),
        w: Math.max(1, Math.floor(item.source.w * scale)), h: Math.max(1, Math.floor(item.source.h * scale)),
      };
    } else {
      if (item.type === 'label' && item.target) {
        item.target = { x: Math.round(x(item.target.x)), y: Math.round(y(item.target.y)) };
      }
      // Round outwards so a thin Redaction still covers at least one pixel.
      const startX = Math.floor(x(item.x)), startY = Math.floor(y(item.y));
      item.w = Math.ceil(x(item.x + item.w)) - startX;
      item.h = Math.ceil(y(item.y + item.h)) - startY;
      item.x = startX;
      item.y = startY;
    }
  }
}
