// A selection holds references to the current Frame's items. It never becomes part of the editing format.
import { markBounds, moveMark, shotUnit, type Annotations, type Item, type Point, type Rect } from './marks';

// Keep the same translation for every member, including both ends of each arrow. An item that
// already crosses the crop can move back in without forcing the rest of the group to jump.
function translation(items: readonly Item[], view: Rect, dx: number, dy: number, duplicate = false): Point {
  const unit = shotUnit(view.w);
  let left = Infinity, right = Infinity, up = Infinity, down = Infinity;
  for (const item of items) {
    const { x, y, w, h } = markBounds(item, unit);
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
export function moveSelection(items: readonly Item[], view: Rect, dx: number, dy: number): Point {
  const x = Math.round(dx), y = Math.round(dy);
  const delta = items.length > 1 ? translation(items, view, x, y) : { x, y };
  for (const item of items) moveMark(item, delta.x, delta.y);
  return delta;
}

/** Append in the original order, independent of click order. Step numbers follow that order. */
export function duplicateSelection(state: Annotations, items: readonly Item[], view: Rect): Item[] {
  const selected = new Set(items);
  const marks = structuredClone(state.marks.filter((mark) => selected.has(mark)));
  const areas = structuredClone(state.textAreas.filter((area) => selected.has(area)));
  const copies = [...marks, ...areas];
  const distance = Math.round(16 * shotUnit(view.w));
  const delta = translation(copies, view, distance, distance, true);
  for (const copy of copies) moveMark(copy, delta.x, delta.y);
  state.marks.push(...marks);
  state.textAreas.push(...areas);
  return copies;
}
