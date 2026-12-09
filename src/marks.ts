// The marks of one screenshot, kept in the JSON file beside its Original. Coordinates are pixels of the
// Original, so moving the crop never moves a mark. Nothing here touches Obsidian or the DOM.
import { defaultStepStyle, isColour, isStepSize, stepRadii, type StepStyle } from './stepStyle';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { width: number; height: number }

// Each Step marker keeps its own Step style (ADR 0004).
export interface StepMark extends StepStyle { type: 'step'; x: number; y: number }
export interface ArrowMark { type: 'arrow'; x1: number; y1: number; x2: number; y2: number }
export interface HighlightMark extends Rect { type: 'highlight' }
export interface PixelateMark extends Rect { type: 'pixelate' }
export type Mark = StepMark | ArrowMark | HighlightMark | PixelateMark;
export type MarkType = Mark['type'];

export interface Annotations {
  version: 1;
  crop: Rect | null;
  marks: Mark[];
}

// Marks are drawn in this order, so steps and arrows always sit on top of highlights and pixelation.
export const markOrder: MarkType[] = ['pixelate', 'highlight', 'arrow', 'step'];

export const markFields: Record<MarkType, string[]> = {
  step: ['x', 'y'],
  arrow: ['x1', 'y1', 'x2', 'y2'],
  highlight: ['x', 'y', 'w', 'h'],
  pixelate: ['x', 'y', 'w', 'h'],
};

// A screenshot rarely shows wider than a reading column. Marks are sized for that width, so they look the
// same in the note whatever the screen resolution was.
export const referenceWidth = 640;

// The radius of a Step marker in pixels of the Original.
export function stepRadius(mark: StepMark, unit: number): number {
  return stepRadii[mark.size] * unit;
}

export function emptyAnnotations(): Annotations {
  return { version: 1, crop: null, marks: [] };
}

export function shotUnit(width: number): number {
  return Math.max(width, referenceWidth) / referenceWidth;
}

export function fullCrop(image: Size): Rect {
  return { x: 0, y: 0, w: image.width, h: image.height };
}

export function cropOf(state: Annotations, image: Size): Rect {
  return state.crop ?? fullCrop(image);
}

export function rectBetween(start: Point, end: Point): Rect {
  return {
    x: Math.round(Math.min(start.x, end.x)), y: Math.round(Math.min(start.y, end.y)),
    w: Math.round(Math.abs(end.x - start.x)), h: Math.round(Math.abs(end.y - start.y)),
  };
}

export function clampRect(rect: Rect, image: Size): Rect {
  const x = Math.min(Math.max(rect.x, 0), image.width);
  const y = Math.min(Math.max(rect.y, 0), image.height);
  return {
    x, y,
    w: Math.max(0, Math.min(rect.x + rect.w, image.width) - x),
    h: Math.max(0, Math.min(rect.y + rect.h, image.height) - y),
  };
}

function isMarkType(value: unknown): value is MarkType {
  return typeof value === 'string' && value in markFields;
}

// Reads the JSON beside an Original. Anything it does not understand is dropped instead of failing,
// so a damaged file still opens with the marks that survived. A Step marker without a Step style of its own,
// saved before 0.4, gets `fallback` and keeps it from then on.
export function readAnnotations(text: string, image: Size, fallback: StepStyle = defaultStepStyle): Annotations {
  const state = emptyAnnotations();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return state;
  }
  if (!data || typeof data !== 'object') return state;
  const record = data as { crop?: Record<string, unknown>; marks?: unknown };
  const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
  const crop = record.crop;
  if (crop && markFields.highlight.every((key) => finite(crop[key]))) {
    const clamped = clampRect(crop as unknown as Rect, image);
    if (clamped.w >= 1 && clamped.h >= 1) state.crop = clamped;
  }
  for (const mark of Array.isArray(record.marks) ? record.marks : []) {
    const type = (mark as { type?: unknown } | null)?.type;
    if (!isMarkType(type)) continue;
    const fields = markFields[type];
    const values = mark as Record<string, unknown>;
    if (!fields.every((key) => finite(values[key]))) continue;
    const read = Object.fromEntries([['type', type], ...fields.map((key) => [key, values[key]])]) as Mark;
    if (read.type === 'step') {
      read.size = isStepSize(values.size) ? values.size : fallback.size;
      read.fill = isColour(values.fill) ? values.fill : fallback.fill;
      read.ink = isColour(values.ink) ? values.ink : fallback.ink;
    }
    state.marks.push(read);
  }
  return state;
}

// What the JSON knows about its Screenshot and Original besides the marks.
export interface MarksRecord {
  /** The Fingerprint of the Screenshot as the editor last saved it, or null when written before 0.4. */
  fingerprint: string | null;
  /** Every pixelation is burned into the Original as well (Secure pixelation). */
  burned: boolean;
}

export function readRecord(text: string): MarksRecord {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { fingerprint: null, burned: false };
  }
  const record = (data && typeof data === 'object' ? data : {}) as { fingerprint?: unknown; burned?: unknown };
  const fingerprint = typeof record.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(record.fingerprint) ? record.fingerprint : null;
  return { fingerprint, burned: record.burned === true };
}

export function serializeAnnotations(state: Annotations, record?: MarksRecord): string {
  const data = record
    ? { ...state, ...(record.fingerprint ? { fingerprint: record.fingerprint } : {}), ...(record.burned ? { burned: true } : {}) }
    : state;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function pixelations(state: Annotations): PixelateMark[] {
  return state.marks.filter((mark): mark is PixelateMark => mark.type === 'pixelate');
}

// The area one pixelation hides, as a comparable value.
export function pixelationArea(mark: PixelateMark): string {
  return `${mark.x},${mark.y},${mark.w},${mark.h}`;
}

// The areas the pixelation of these marks hides, as one comparable value whatever the order of the marks.
export function pixelationKey(state: Annotations): string {
  return pixelations(state).map(pixelationArea).sort().join(';');
}

// A mark outside the crop is kept but not drawn, so widening the crop brings it back.
export function markVisible(mark: Mark, crop: Rect): boolean {
  const inside = (x: number, y: number) => x >= crop.x && x <= crop.x + crop.w && y >= crop.y && y <= crop.y + crop.h;
  if (mark.type === 'step') return inside(mark.x, mark.y);
  if (mark.type === 'arrow') return inside(mark.x2, mark.y2);
  return mark.x < crop.x + crop.w && mark.x + mark.w > crop.x && mark.y < crop.y + crop.h && mark.y + mark.h > crop.y;
}

// Step markers are numbered in the order they were placed, so deleting one closes the gap. In a Screenshot sequence
// a Frame's numbers start where the Frame before it stopped (`firstStepNumbers`).
export function stepNumbers(marks: Mark[], first = 1): Map<Mark, number> {
  const numbers = new Map<Mark, number>();
  for (const mark of marks) if (mark.type === 'step') numbers.set(mark, numbers.size + first);
  return numbers;
}

export function markBounds(mark: Mark, unit: number): Rect {
  if (mark.type === 'step') {
    const radius = stepRadius(mark, unit);
    return { x: mark.x - radius, y: mark.y - radius, w: radius * 2, h: radius * 2 };
  }
  if (mark.type === 'arrow') return rectBetween({ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 });
  return mark;
}

// The topmost mark at a point, in drawing order reversed.
export function hitMark(marks: Mark[], point: Point, unit: number): Mark | null {
  const reach = 7 * unit;
  for (const type of [...markOrder].reverse()) {
    for (const mark of [...marks].reverse()) {
      if (mark.type !== type) continue;
      if (mark.type === 'step') {
        if (Math.hypot(point.x - mark.x, point.y - mark.y) <= stepRadius(mark, unit) + reach / 2) return mark;
        continue;
      }
      if (mark.type === 'arrow') {
        const dx = mark.x2 - mark.x1;
        const dy = mark.y2 - mark.y1;
        const t = Math.max(0, Math.min(1, ((point.x - mark.x1) * dx + (point.y - mark.y1) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(point.x - (mark.x1 + t * dx), point.y - (mark.y1 + t * dy)) <= reach) return mark;
        continue;
      }
      const inside = (pad: number) => point.x >= mark.x - pad && point.x <= mark.x + mark.w + pad
        && point.y >= mark.y - pad && point.y <= mark.y + mark.h + pad;
      // A highlight is picked at its outline, so the steps inside it stay clickable.
      if (mark.type === 'highlight' && inside(reach) && !(mark.w > reach * 2 && mark.h > reach * 2 && inside(-reach))) return mark;
      if (mark.type === 'pixelate' && inside(0)) return mark;
    }
  }
  return null;
}

// The grips of a selected mark or of the crop: corners and edge middles of a rectangle, both ends of an arrow.
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'start' | 'end';
export interface HandlePoint extends Point { handle: Handle }

export function rectHandles({ x, y, w, h }: Rect): HandlePoint[] {
  const cx = x + w / 2;
  const cy = y + h / 2;
  return [
    { handle: 'nw', x, y }, { handle: 'n', x: cx, y }, { handle: 'ne', x: x + w, y }, { handle: 'e', x: x + w, y: cy },
    { handle: 'se', x: x + w, y: y + h }, { handle: 's', x: cx, y: y + h }, { handle: 'sw', x, y: y + h }, { handle: 'w', x, y: cy },
  ];
}

export function markHandles(mark: Mark): HandlePoint[] {
  if (mark.type === 'step') return [];
  if (mark.type === 'arrow') return [{ handle: 'start', x: mark.x1, y: mark.y1 }, { handle: 'end', x: mark.x2, y: mark.y2 }];
  return rectHandles(mark);
}

// The handle nearest to a point, if one lies within reach.
export function handleAt(handles: HandlePoint[], point: Point, reach: number): Handle | null {
  let best: Handle | null = null;
  let distance = reach;
  for (const handle of handles) {
    const d = Math.hypot(point.x - handle.x, point.y - handle.y);
    if (d <= distance) {
      best = handle.handle;
      distance = d;
    }
  }
  return best;
}

// Moves the edges a handle stands for to a point. An edge stops short of the opposite one, so the rectangle never flips.
export function resizeRect(rect: Rect, handle: Handle, point: Point, minimum: number): Rect {
  let left = rect.x;
  let top = rect.y;
  let right = rect.x + rect.w;
  let bottom = rect.y + rect.h;
  if (handle.includes('w')) left = Math.min(point.x, right - minimum);
  if (handle.includes('e')) right = Math.max(point.x, left + minimum);
  if (handle.startsWith('n')) top = Math.min(point.y, bottom - minimum);
  if (handle.startsWith('s')) bottom = Math.max(point.y, top + minimum);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

// Drags one handle of a mark to a point: an end of an arrow, or the edges of a rectangle.
export function dragHandle(mark: Mark, handle: Handle, point: Point, minimum: number): void {
  if (mark.type === 'step') return;
  if (mark.type === 'arrow') {
    if (handle === 'start') { mark.x1 = point.x; mark.y1 = point.y; }
    if (handle === 'end') { mark.x2 = point.x; mark.y2 = point.y; }
    return;
  }
  Object.assign(mark, resizeRect(mark, handle, point, minimum));
}

// Resizes a mark from the keyboard: a rectangle by its bottom-right corner, an arrow by its tip. A step marker keeps its size.
export function resizeMark(mark: Mark, dx: number, dy: number, minimum: number): void {
  if (mark.type === 'arrow') {
    mark.x2 += dx; mark.y2 += dy;
  } else if (mark.type !== 'step') {
    mark.w = Math.max(minimum, mark.w + dx);
    mark.h = Math.max(minimum, mark.h + dy);
  }
}

// A mark placed from the keyboard, in the middle of what is visible, to be moved and resized from there.
export function placedMark(type: Mark['type'], view: Rect, stepStyle: StepStyle = defaultStepStyle): Mark {
  const cx = Math.round(view.x + view.w / 2);
  const cy = Math.round(view.y + view.h / 2);
  if (type === 'step') return { type, x: cx, y: cy, ...stepStyle };
  if (type === 'arrow') return { type, x1: Math.round(cx - view.w * 0.12), y1: Math.round(cy + view.h * 0.12), x2: cx, y2: cy };
  const w = Math.round(view.w * 0.2);
  const h = Math.round(view.h * 0.12);
  return { type, x: cx - Math.round(w / 2), y: cy - Math.round(h / 2), w, h };
}

export function moveMark(mark: Mark, dx: number, dy: number): void {
  if (mark.type === 'arrow') {
    mark.x1 += dx; mark.x2 += dx; mark.y1 += dy; mark.y2 += dy;
  } else {
    mark.x += dx; mark.y += dy;
  }
}

export function roundMark(mark: Mark): void {
  const values = mark as unknown as Record<string, number>;
  for (const key of markFields[mark.type]) values[key] = Math.round(values[key] ?? 0);
}
