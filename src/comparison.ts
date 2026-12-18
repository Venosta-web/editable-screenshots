import { fitsCanvas } from './margins';
import { canvasOf, readAnnotations, screenshotTextAreas, supportsAnnotations, type Annotations, type Point, type Rect, type Size } from './marks';
import { isStartingNumber } from './stepNumbering';

export type Pair<T> = [T, T];
export interface Comparison {
  layout: 'horizontal' | 'vertical';
  captions: Pair<string>;
}

export interface ComparisonSide extends Size {
  state: Annotations;
  burned: boolean;
}

export interface ComparisonView {
  image: ImageBitmap;
  state: Annotations;
  firstStep: number;
}

export function fitsImage(size: Size): boolean {
  return fitsCanvas({ x: 0, y: 0, w: size.width, h: size.height }, 'image/png');
}

export interface ComparisonRecord extends Comparison {
  sides: Pair<ComparisonSide>;
  /** Positions in the finished image, including the space occupied by wrapped captions. */
  offsets: Pair<Point>;
}

export const captionLimit = 100;
export const comparisonVersion = 8;

export function pair<T>(items: readonly T[]): Pair<T> {
  if (items.length !== 2) throw new Error('A Comparison needs two images');
  return [items[0]!, items[1]!];
}

export function suggestedLayout([a, b]: Pair<Size>): Comparison['layout'] {
  return a.width + b.width <= a.height + b.height ? 'horizontal' : 'vertical';
}

/** Pack both independent base images into one ordinary Original. Retain every pixel at 1:1. */
export function originalLayout([a, b]: Pair<Size>) {
  const across = { width: a.width + b.width, height: Math.max(a.height, b.height) };
  const down = { width: Math.max(a.width, b.width), height: a.height + b.height };
  const horizontal = fitsImage(across) && (!fitsImage(down)
    || across.width * across.height <= down.width * down.height);
  const size = horizontal ? across : down;
  const regions: Pair<Rect> = [
    { x: 0, y: 0, w: a.width, h: a.height },
    { x: horizontal ? a.width : 0, y: horizontal ? 0 : a.height, w: b.width, h: b.height },
  ];
  return { ...size, regions };
}

/** Keep header text readable at print width. Wrap long unbroken identifiers as well as prose. */
function wrap(text: string, width: number, measure: (line: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    if (line && measure(line + ' ' + word) > width) {
      lines.push(line);
      line = '';
    }
    if (line) line += ' ';
    for (const letter of word) {
      if (line && measure(line + letter) > width) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Exact output and preview geometry. Screenshots are never scaled to fit the other side. */
export function comparisonLayout(views: Pair<Size>, { captions, layout }: Comparison,
  measure: (text: string, fontSize: number) => number) {
  const [a, b] = views;
  const across = layout === 'horizontal';
  const contentWidth = Math.max(240, across ? a.width + b.width : Math.max(a.width, b.width));
  const fontSize = Math.max(14, Math.round(contentWidth / 44));
  const gap = Math.ceil(fontSize * 0.8);
  const lineHeight = Math.ceil(fontSize * 1.3);
  const columns = views.map(view => across ? Math.max(view.width, fontSize * 8) : contentWidth);
  const width = (across ? columns[0]! + columns[1]! + gap : contentWidth) + gap * 2;
  const lines = captions.map((text, i) => wrap(text, columns[i]!, line => measure(line, fontSize)));
  const headers = lines.map(lines => lines.length ? lines.length * lineHeight + Math.ceil(gap / 2) : 0);
  if (across) headers.fill(Math.max(...headers));
  const positions = pair(views.map((view, i) => {
    const left = gap + (i && across ? columns[0]! + gap : 0);
    const top = gap + (i && !across ? headers[0]! + a.height + gap : 0);
    return { x: left + Math.floor((columns[i]! - view.width) / 2), y: top + headers[i]!,
      left, top, lines: lines[i]!, ...view };
  }));
  const height = Math.max(...positions.map(p => p.y + p.height)) + gap;
  return { width, height, fontSize, lineHeight, positions };
}

export function serializeComparison(record: ComparisonRecord, fingerprint: string, startingNumber?: number): string {
  return JSON.stringify({ version: comparisonVersion, fingerprint, startingNumber, comparison: record }, null, 2) + '\n';
}

function validSide(side: ComparisonSide): boolean {
  return !!side && Number.isSafeInteger(side.width) && side.width > 0 && Number.isSafeInteger(side.height) && side.height > 0
    && fitsImage(side) && typeof side.burned === 'boolean'
    && supportsAnnotations(side.state) && Array.isArray(side.state.marks) && Array.isArray(side.state.textAreas);
}

/** Reject the whole record when either side cannot round-trip. No fallback to a single sheet. */
export function parseComparison(record: unknown): ComparisonRecord | null {
  if (!record || typeof record !== 'object') return null;
  const { version, comparison, fingerprint, startingNumber, frames } = record as {
    version?: unknown; comparison?: ComparisonRecord; fingerprint?: unknown; startingNumber?: unknown; frames?: unknown;
  };
  if (version !== comparisonVersion || !comparison || frames !== undefined
    || typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)
    || (startingNumber !== undefined && !isStartingNumber(startingNumber))) return null;
  const { layout, captions, sides, offsets } = comparison;
  if ((layout !== 'horizontal' && layout !== 'vertical')
    || !Array.isArray(captions) || captions.length !== 2 || !captions.every(c => typeof c === 'string' && c.length <= captionLimit)
    || !Array.isArray(offsets) || offsets.length !== 2 || !offsets.every(p => p && Number.isSafeInteger(p.x)
      && Number.isSafeInteger(p.y) && p.x >= 0 && p.y >= 0)
    || !Array.isArray(sides) || sides.length !== 2 || !sides.every(validSide)) return null;
  for (const side of sides) {
    const state = readAnnotations(JSON.stringify(side.state), side);
    const crop = side.state.crop;
    if (state.marks.length !== side.state.marks.length || state.textAreas.length !== side.state.textAreas.length
      || (crop && (!state.crop || crop.x !== state.crop.x || crop.y !== state.crop.y || crop.w !== state.crop.w || crop.h !== state.crop.h))
      || !fitsCanvas(canvasOf(state, side), 'image/png')) return null;
    side.state = state;
  }
  return { layout, captions, sides, offsets };
}

export function readComparison(text: string): ComparisonRecord | null {
  try { return parseComparison(JSON.parse(text)); }
  catch { return null; }
}

export function comparisonTextAreas({ sides, offsets }: ComparisonRecord): Rect[] | null {
  if (!sides.some(side => side.state.textAreas.length)) return null;
  return sides.flatMap(({ state }, i) => (screenshotTextAreas(state) ?? []).map(area =>
    ({ ...area, x: area.x + offsets[i]!.x, y: area.y + offsets[i]!.y })));
}
