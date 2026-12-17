// The marks of one screenshot, kept in the JSON file beside its Original. Coordinates are pixels of the
// Original, so moving the crop never moves a mark. Nothing here touches Obsidian or the DOM.
import { defaultStepStyle, isColour, isStepSize, stepRadii, type StepStyle } from './stepStyle';
import { isStartingNumber, numbering } from './stepNumbering';
import { readLabel, type TextLabel } from './textLabel';
import { magnifierBox, readMagnifier, type Magnifier } from './magnifier';
import { defaultDimming, readSpotlight, type Spotlight } from './spotlight';
import { itemView, usesMargin, validMargins, withMargins, type Margins } from './margins';
import { arrowHeadAngle, arrowHeads, defaultLineStyle, type LineStyle } from './lineStyle';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { width: number; height: number }

// Each Step marker keeps its own Step style (ADR 0004).
export interface StepMark extends StepStyle { type: 'step'; x: number; y: number; margin?: true }
export interface ArrowMark extends LineStyle { type: 'arrow'; x1: number; y1: number; x2: number; y2: number; margin?: true }
export interface HighlightMark extends Rect, LineStyle { type: 'highlight'; margin?: true }
export type LineMark = ArrowMark | HighlightMark;
export interface RedactionMark extends Rect { type: 'redact'; fill: string }
export type StyledMark = StepMark | LineMark | RedactionMark;
export interface PixelateMark extends Rect { type: 'pixelate' }
export type Mark = StyledMark | PixelateMark | TextLabel | Magnifier | Spotlight;
export type MarkType = Mark['type'];

// A Text area limits Recognized text to what the Screenshot shows inside it (ADR 0012). It is not a Mark: the
// Screenshot never shows it, only the editor does.
export interface TextArea extends Rect { type: 'text' }
// Anything the editor can select, move and resize.
export type Item = Mark | TextArea;

// Stills and sequences share the Editing format (ADR 25).
export const editingFormatVersion = 7;

export interface Annotations {
  version: 1 | 2;
  crop: Rect | null;
  margins?: Margins;
  marks: Mark[];
  textAreas: TextArea[];
}

// A Redaction covers everything underneath it, including other marks.
export const markOrder: MarkType[] = ['pixelate', 'spotlight', 'magnifier', 'highlight', 'arrow', 'step', 'label', 'redact'];

export const markFields: Record<MarkType, string[]> = {
  step: ['x', 'y'],
  arrow: ['x1', 'y1', 'x2', 'y2'],
  highlight: ['x', 'y', 'w', 'h'],
  pixelate: ['x', 'y', 'w', 'h'],
  spotlight: ['x', 'y', 'w', 'h'],
  magnifier: ['x', 'y'],
  label: ['x', 'y', 'w', 'h'],
  redact: ['x', 'y', 'w', 'h'],
};

// A screenshot rarely shows wider than a reading column. Marks are sized for that width, so they look the
// same in the note whatever the screen resolution was.
export const referenceWidth = 640;

// The radius of a Step marker in pixels of the Original.
export function stepRadius(mark: StepMark, unit: number): number {
  return stepRadii[mark.size] * unit;
}

export function emptyAnnotations(): Annotations {
  return { version: 1, crop: null, marks: [], textAreas: [] };
}

export function redactions(state: Annotations): RedactionMark[] {
  return state.marks.filter((mark): mark is RedactionMark => mark.type === 'redact');
}

// Keep ordinary edits compatible with the original format.
export function formatFor(state: Annotations): Annotations['version'] {
  return state.marks.some((mark) => mark.type === 'redact') ? 2 : 1;
}

export function recordVersion(state: Annotations, startingNumber?: number): number {
  if (state.marks.some((mark) => mark.type === 'spotlight')) return editingFormatVersion;
  if (state.marks.some((mark) => mark.type === 'magnifier')) return 6;
  if (state.marks.some((mark) => mark.type === 'label')) return 5;
  if (state.margins || state.marks.some(usesMargin)) return 4;
  return startingNumber ? 3 : formatFor(state);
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

export function canvasOf(state: Annotations, image: Size): Rect {
  return withMargins(cropOf(state, image), state.margins);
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
  return typeof value === 'string' && Object.hasOwn(markFields, value);
}

const markReaders = { label: readLabel, magnifier: readMagnifier, spotlight: readSpotlight };

// Check the raw record before the tolerant reader discards anything. Missing versions are legacy records,
// including individual Frames under the sequence's version. Missing fields on a known mark remain repairable.
export function supportsAnnotations(record: unknown): boolean {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  const { version, marks, startingNumber, margins } = record as Record<string, unknown>;
  if (margins !== undefined && !validMargins(margins)) return false;
  if (version !== undefined) {
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > editingFormatVersion) return false;
    if (version === 3 && !isStartingNumber(startingNumber)) return false;
    if (version >= 4 && startingNumber !== undefined && !isStartingNumber(startingNumber)) return false;
  }
  if (marks === undefined) return true;
  let intensity: number | undefined;
  return Array.isArray(marks) && marks.every((mark: unknown) => {
    if (!mark || typeof mark !== 'object') return false;
    const { type, margin } = mark as Record<string, unknown>;
    if (type === 'label' || type === 'magnifier' || type === 'spotlight') {
      const item = markReaders[type](mark as Record<string, unknown>);
      if (!item) return false;
      if (item.type !== 'spotlight') return true;
      intensity ??= item.intensity;
      return intensity === item.intensity;
    }
    return isMarkType(type) && (margin === undefined || (margin === true && (type === 'step' || type === 'arrow' || type === 'highlight')));
  });
}

// Reads the JSON beside an Original, salvaging intact marks from damaged records. This is safe for editing
// only after checking the Editing format. Older marks inherit their legacy size and colours.
export function readAnnotations(text: string, image: Size, stepFallback = defaultStepStyle, legacyLineColour = defaultLineStyle.colour): Annotations {
  const state = emptyAnnotations();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return state;
  }
  if (!data || typeof data !== 'object') return state;
  const record = data as { crop?: Record<string, unknown>; marks?: unknown; textAreas?: unknown; margins?: unknown };
  if (validMargins(record.margins)) state.margins = record.margins;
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
    if (type === 'label' || type === 'magnifier' || type === 'spotlight') {
      const item = markReaders[type](values);
      if (item) state.marks.push(item);
      continue;
    }
    if (!fields.every((key) => finite(values[key]))) continue;
    const read = Object.fromEntries([['type', type], ...fields.map((key) => [key, values[key]])]) as Mark;
    if (read.type === 'step') {
      read.size = isStepSize(values.size) ? values.size : stepFallback.size;
      read.fill = isColour(values.fill) ? values.fill : stepFallback.fill;
      read.ink = isColour(values.ink) ? values.ink : stepFallback.ink;
    } else if (read.type === 'redact') {
      read.fill = isColour(values.fill) ? values.fill : '#000000';
    } else if (read.type === 'highlight' || read.type === 'arrow') {
      read.size = isStepSize(values.size) ? values.size : defaultLineStyle.size;
      read.colour = isColour(values.colour) ? values.colour : legacyLineColour;
    }
    if (values.margin === true && (read.type === 'step' || read.type === 'arrow' || read.type === 'highlight')) read.margin = true;
    state.marks.push(read);
  }
  for (const area of Array.isArray(record.textAreas) ? record.textAreas : []) {
    const values = (area && typeof area === 'object' ? area : {}) as Record<string, unknown>;
    if (!markFields.highlight.every((key) => finite(values[key]))) continue;
    const clamped = clampRect(values as unknown as Rect, image);
    if (clamped.w >= 1 && clamped.h >= 1) state.textAreas.push({ type: 'text', ...clamped });
  }
  return state;
}

// What the JSON knows about its Screenshot and Original besides the marks.
export interface MarksRecord {
  startingNumber?: number;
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
  const record = (data && typeof data === 'object' ? data : {}) as Partial<MarksRecord>;
  const fingerprint = typeof record.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(record.fingerprint) ? record.fingerprint : null;
  return { fingerprint, burned: record.burned === true, ...numbering(record.startingNumber) };
}

export function serializeAnnotations(state: Annotations, record?: MarksRecord): string {
  const { crop, marks, textAreas } = state;
  // Without Text areas the file stays as plugin versions before them wrote it.
  const areas = textAreas.map(({ x, y, w, h }) => ({ x, y, w, h }));
  const start = numbering(record?.startingNumber);
  const data = {
    version: recordVersion(state, start.startingNumber), ...start, crop, margins: state.margins, marks,
    ...(areas.length ? { textAreas: areas } : {}),
    ...(record?.fingerprint ? { fingerprint: record.fingerprint } : {}),
    ...(record?.burned ? { burned: true } : {}),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * The Text areas as they lie in the Screenshot, in its pixels, top to bottom: each clipped to the crop and moved
 * with it. Null when there are none, which means the whole Screenshot is read. An empty list means every Text area
 * lies outside the crop, so nothing is read.
 */
export function screenshotTextAreas(state: Annotations): Rect[] | null {
  if (!state.textAreas.length) return null;
  const crop = state.crop;
  const areas: Rect[] = [];
  for (const area of state.textAreas) {
    if (!crop) {
      areas.push({ x: area.x, y: area.y, w: area.w, h: area.h });
      continue;
    }
    const left = Math.max(area.x, crop.x);
    const top = Math.max(area.y, crop.y);
    const right = Math.min(area.x + area.w, crop.x + crop.w);
    const bottom = Math.min(area.y + area.h, crop.y + crop.h);
    if (right - left >= 1 && bottom - top >= 1) areas.push({ x: left - crop.x, y: top - crop.y, w: right - left, h: bottom - top });
  }
  if (state.margins) for (const area of areas) {
    area.x += state.margins.left;
    area.y += state.margins.top;
  }
  return areas.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Text areas as one comparable value: empty for the whole Screenshot, `none` when nothing is to be read. */
export function textAreaKey(areas: Rect[] | null): string {
  if (!areas) return '';
  return areas.length ? areas.map(({ x, y, w, h }) => `${x},${y},${w},${h}`).join(';') : 'none';
}

/**
 * The Text areas of every Frame as one comparable value. A plain Screenshot, and a Screenshot sequence where no
 * Frame has any, keep `textAreaKey`'s form. Otherwise each Frame's key, `all` for a Frame read whole, joined by `/`.
 */
export function framesTextAreaKey(frames: (Rect[] | null)[]): string {
  if (frames.length <= 1) return textAreaKey(frames[0] ?? null);
  if (frames.every((areas) => areas === null)) return '';
  return frames.map((areas) => (areas ? textAreaKey(areas) : 'all')).join('/');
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
export function markVisible(mark: Item, capture: Rect, margins?: Margins): boolean {
  const crop = itemView(mark, capture, margins);
  const inside = (x: number, y: number) => x >= crop.x && x <= crop.x + crop.w && y >= crop.y && y <= crop.y + crop.h;
  if (mark.type === 'step') return inside(mark.x, mark.y);
  if (mark.type === 'arrow') return inside(mark.x2, mark.y2);
  const box = mark.type === 'magnifier' ? magnifierBox(mark) : mark;
  return box.x < crop.x + crop.w && box.x + box.w > crop.x && box.y < crop.y + crop.h && box.y + box.h > crop.y;
}

// Step markers follow their order in the marks array, so deleting one closes the gap. In a Screenshot sequence
// a Frame's numbers start where the Frame before it stopped (`firstStepNumbers`).
export function stepNumbers(marks: Mark[], first = 1): Map<Mark, number> {
  const numbers = new Map<Mark, number>();
  for (const mark of marks) if (mark.type === 'step') numbers.set(mark, numbers.size + first);
  return numbers;
}

export function markBounds(mark: Item, unit: number): Rect {
  if (mark.type === 'step') {
    const radius = stepRadius(mark, unit);
    return { x: mark.x - radius, y: mark.y - radius, w: radius * 2, h: radius * 2 };
  }
  if (mark.type === 'arrow') return rectBetween({ x: mark.x1, y: mark.y1 }, { x: mark.x2, y: mark.y2 });
  if (mark.type === 'magnifier') return magnifierBox(mark);
  return mark;
}

// The topmost Text area at a point. Like a highlight it is picked at its outline, so the marks inside stay clickable.
export function hitTextArea(areas: TextArea[], point: Point, unit: number): TextArea | null {
  const reach = 7 * unit;
  for (const area of [...areas].reverse()) if (onOutline(area, point, reach)) return area;
  return null;
}

function onOutline(rect: Rect, point: Point, reach: number): boolean {
  const inside = (pad: number) => point.x >= rect.x - pad && point.x <= rect.x + rect.w + pad
    && point.y >= rect.y - pad && point.y <= rect.y + rect.h + pad;
  return inside(reach) && !(rect.w > reach * 2 && rect.h > reach * 2 && inside(-reach));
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
        const head = Math.min(arrowHeads[mark.size] * unit, Math.hypot(dx, dy));
        const arrowReach = Math.max(reach, head * Math.sin(arrowHeadAngle));
        if (Math.hypot(point.x - (mark.x1 + t * dx), point.y - (mark.y1 + t * dy)) <= arrowReach) return mark;
        continue;
      }
      // A highlight is picked at its outline, so the steps inside it stay clickable.
      if (mark.type === 'highlight' && onOutline(mark, point, reach)) return mark;
      const box = mark.type === 'magnifier' ? magnifierBox(mark) : mark;
      const inside = point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h;
      if (mark.type !== 'highlight' && inside) return mark;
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

export function markHandles(mark: Item): HandlePoint[] {
  if (mark.type === 'step') return [];
  if (mark.type === 'magnifier') {
    const { x, y, w, h } = mark.source;
    return [...rectHandles(mark.source), { handle: 'start', x: x + w / 2, y: y + h / 2 }];
  }
  if (mark.type === 'arrow') return [{ handle: 'start', x: mark.x1, y: mark.y1 }, { handle: 'end', x: mark.x2, y: mark.y2 }];
  const handles = rectHandles(mark);
  if (mark.type === 'label' && mark.target) handles.push({ handle: 'end', ...mark.target });
  return handles;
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

// Drag a line endpoint or one of the handles on a rectangle.
export function dragHandle(mark: Item, handle: Handle, point: Point, minimum: number): void {
  if (mark.type === 'step') return;
  if (mark.type === 'magnifier') {
    const source = mark.source;
    if (handle === 'start') {
      source.x = Math.round(point.x - source.w / 2);
      source.y = Math.round(point.y - source.h / 2);
    } else {
      mark.source = resizeRect(source, handle, point, minimum);
    }
    return;
  }
  if (mark.type === 'label' && handle === 'end') {
    mark.target = { x: Math.round(point.x), y: Math.round(point.y) };
    return;
  }
  if (mark.type === 'arrow') {
    if (handle === 'start') { mark.x1 = point.x; mark.y1 = point.y; }
    if (handle === 'end') { mark.x2 = point.x; mark.y2 = point.y; }
    return;
  }
  Object.assign(mark, resizeRect(mark, handle, point, minimum));
}

// The keyboard moves a line endpoint or the bottom right corner of a rectangle. A step marker keeps its size.
export function resizeMark(mark: Item, dx: number, dy: number, minimum: number): void {
  if (mark.type === 'magnifier') {
    mark.source.x += dx;
    mark.source.y += dy;
  } else if (mark.type === 'label' && mark.target) {
    mark.target.x += dx;
    mark.target.y += dy;
  } else if (mark.type === 'arrow') {
    mark.x2 += dx; mark.y2 += dy;
  } else if (mark.type !== 'step') {
    mark.w = Math.max(minimum, mark.w + dx);
    mark.h = Math.max(minimum, mark.h + dy);
  }
}

// A mark placed from the keyboard, in the middle of what is visible, to be moved and resized from there.
type SimplePlacement = Exclude<Item['type'], 'label' | 'magnifier'>;
export function placedMark<T extends SimplePlacement>(type: T, view: Rect, stepStyle?: StepStyle, lineStyle?: LineStyle): Extract<Item, { type: T }>;
export function placedMark(type: SimplePlacement, view: Rect, stepStyle = defaultStepStyle, lineStyle = defaultLineStyle): Item {
  const cx = Math.round(view.x + view.w / 2);
  const cy = Math.round(view.y + view.h / 2);
  if (type === 'step') return { type, x: cx, y: cy, ...stepStyle };
  if (type === 'arrow') return { type, x1: Math.round(cx - view.w * 0.12), y1: Math.round(cy + view.h * 0.12), x2: cx, y2: cy, ...lineStyle };
  const w = Math.max(1, Math.round(view.w * 0.2));
  const h = Math.max(1, Math.round(view.h * 0.12));
  const rect = { x: cx - Math.round(w / 2), y: cy - Math.round(h / 2), w, h };
  if (type === 'spotlight') return { type, ...rect, intensity: defaultDimming };
  if (type === 'redact') return { type, ...rect, fill: '#000000' };
  return type === 'highlight' ? { type, ...rect, ...lineStyle } : { type, ...rect };
}

export function moveMark(mark: Item, dx: number, dy: number, moveTarget = true): void {
  if (mark.type === 'magnifier') {
    dx = Math.round(dx);
    dy = Math.round(dy);
    if (moveTarget) {
      mark.source.x += dx;
      mark.source.y += dy;
    }
  }
  if (mark.type === 'label' && mark.target && moveTarget) {
    mark.target.x += dx;
    mark.target.y += dy;
  }
  if (mark.type === 'arrow') {
    mark.x1 += dx; mark.x2 += dx; mark.y1 += dy; mark.y2 += dy;
  } else {
    mark.x += dx; mark.y += dy;
  }
}

export function roundMark(mark: Item): void {
  if (mark.type === 'magnifier') {
    for (const key of ['x', 'y', 'w', 'h'] as const) mark.source[key] = Math.round(mark.source[key]);
  }
  const values = mark as unknown as Record<string, number>;
  for (const key of mark.type === 'text' ? markFields.highlight : markFields[mark.type]) values[key] = Math.round(values[key] ?? 0);
}
