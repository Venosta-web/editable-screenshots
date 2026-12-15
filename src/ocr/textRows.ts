// Look for small horizontal labels independently of Tesseract's page layout. Work in the pixels of the
// Screenshot or one already-clipped Text recognition area. A retry can never look outside that image.
import { resize, type Gray, type OcrWord } from './prepare.ts';

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LocatedWord extends OcrWord {
  bbox: Bounds;
}

// Bound the work on photos, very large Screenshots and dense tables, even if the first pass finds nothing.
export const maxRetries = 12;
const maxRowWidth = 720;
export const strongConfidence = 85;
const newWordConfidence = 80;

/** Several close changes of brightness across a scanline suggest letter strokes, unlike a box or a rule. */
function strokes({ width, data }: Gray, y: number): Bounds[] {
  const runs: Bounds[] = [];
  const offset = y * width;
  let start = 0, end = 0, edges = 0;
  for (let x = 1; x <= width; x++) {
    if (x < width && Math.abs(data[offset + x]! - data[offset + x - 1]!) >= 35) {
      if (!edges) start = x;
      end = x;
      edges++;
    }
    if (!edges || (x < width && x - end <= 9)) continue;
    if (edges >= 5 && end - start >= 7) runs.push({ x0: start, x1: end, y0: y, y1: y + 1 });
    edges = 0;
  }
  return runs;
}

/** Join overlapping runs on successive scanlines, keeping controls separated by whitespace apart. */
export function textRows(image: Gray): Bounds[] {
  const rows: Bounds[] = [];
  function finish(row: Bounds): void {
    const height = row.y1 - row.y0, width = row.x1 - row.x0;
    if (height >= 4 && height <= 22 && width >= Math.max(13, 1.5 * height) && width <= maxRowWidth) rows.push(row);
  }
  let active: Bounds[] = [];
  for (let y = 0; y <= image.height; y++) {
    const next: Bounds[] = [];
    let index = 0;
    for (const run of y < image.height ? strokes(image, y) : []) {
      const last = next[next.length - 1];
      if (last && last.x1 >= run.x0) {
        next.pop();
        run.x0 = last.x0;
        run.x1 = Math.max(run.x1, last.x1);
        run.y0 = last.y0;
      }
      while (index < active.length && active[index]!.x0 < run.x1) {
        const previous = active[index++]!;
        if (previous.x1 <= run.x0) {
          finish(previous);
          continue;
        }
        run.x0 = Math.min(previous.x0, run.x0);
        run.x1 = Math.max(previous.x1, run.x1);
        run.y0 = Math.min(previous.y0, run.y0);
      }
      next.push(run);
    }
    while (index < active.length) finish(active[index++]!);
    if (rows.length > 512) return [];
    active = next;
  }
  return rows;
}

// Include accents, descenders and punctuation. Treat the most common shade as the background, so a
// white label on a dark button and dark text on a light panel both get a clean white border.
function rowImage(image: Gray, row: Bounds): Gray {
  const scale = Math.min(5, Math.round(36 / (row.y1 - row.y0)));
  return textStrip(image, {
    x0: Math.max(0, row.x0 - 4), x1: Math.min(image.width, row.x1 + 4),
    y0: Math.max(0, row.y0 - 3), y1: Math.min(image.height, row.y1 + 3),
  }, scale, 20);
}

export function textStrip(image: Gray, { x0: left, x1: right, y0: top, y1: bottom }: Bounds, scale: number, pad: number): Gray {
  const width = right - left, height = bottom - top;
  const data = new Uint8ClampedArray(width * height);
  for (let y = top; y < bottom; y++) {
    data.set(image.data.subarray(y * image.width + left, y * image.width + right), (y - top) * width);
  }
  const counts = new Uint32Array(256);
  let background = 0;
  for (const shade of data) {
    counts[shade]!++;
    if (counts[shade]! > counts[background]!) background = shade;
  }
  for (let i = 0; i < data.length; i++) data[i] = 255 - Math.abs(data[i]! - background);

  const scaled = resize({ width, height, data }, width * scale, height * scale);
  const stride = scaled.width + 2 * pad;
  const padded = new Uint8ClampedArray(stride * (scaled.height + 2 * pad)).fill(255);
  for (let y = 0; y < scaled.height; y++) {
    padded.set(scaled.data.subarray(y * scaled.width, (y + 1) * scaled.width), (y + pad) * stride + pad);
  }
  return { width: stride, height: scaled.height + 2 * pad, data: padded };
}

function overlaps(a: Bounds, b: Bounds): boolean {
  const height = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  const width = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  return height * 2 >= Math.min(a.y1 - a.y0, b.y1 - b.y0) && width * 2 >= Math.min(a.x1 - a.x0, b.x1 - b.x0);
}

// Tesseract sometimes treats large background shapes as initials, or a column of checkboxes as
// sideways numbers. Only suppress weak fragments with these geometries, never a normal row of digits.
function isDecoration(words: LocatedWord[], typicalHeight: number): boolean {
  if (!words.length || words.some(({ text, confidence }) => text.length > 3 || confidence >= strongConfidence)) return false;
  if (words.every(({ bbox, text }) => bbox.y1 - bbox.y0 > Math.max(100, 4 * typicalHeight) && /^\p{L}+$/u.test(text))) return true;
  if (words.length < 3) return false;
  const first = words[0]!.bbox;
  return words.slice(1).every(({ bbox }) => bbox.x0 < first.x1 && bbox.x1 > first.x0 && (bbox.y1 <= first.y0 || bbox.y0 >= first.y1));
}

function letters(words: OcrWord[]): string {
  return words.map(word => word.text).join('').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

// Two dots over a small u can lead the page read to split ü into ii or misread it as i.
// Only accept that exact substitution. Keep every other character, including punctuation.
function confirmsUmlaut(before: OcrWord, after: OcrWord): boolean {
  if (before.text === after.text) return true;
  const index = after.text.indexOf('ü');
  if (index < 0 || before.confidence >= strongConfidence || after.confidence < newWordConfidence) return false;
  return ['i', 'ii'].some(part => before.text === after.text.slice(0, index) + part + after.text.slice(index + 1));
}

// A row can confirm the dot between two words but mistake a lowercase l for I in the extension.
// Take only the separator from the retry and retain the page's original characters and punctuation.
function confirmExtension(before: LocatedWord[], after: OcrWord[], minimum: number): void {
  if (before.length !== after.length + 1) return;
  for (const [i, word] of after.entries()) {
    const stem = before[i]!, ending = before[i + 1]!;
    if (stem.confidence < minimum || ending.confidence < minimum || word.confidence < minimum) continue;
    const match = /^([\w-]+)\.([a-z]+I[a-z]+)["'”».),]*$/.exec(word.text);
    if (!match || match[1] !== stem.text || match[2]!.length > 8) continue;
    if (match[2]!.replace('I', 'l') !== ending.text.match(/^([a-z]+)["'”».),]*$/)?.[1]) continue;
    word.text = stem.text + '.' + ending.text;
  }
}

function improves(before: LocatedWord[], after: OcrWord[], minimum: number, german: boolean): boolean {
  const visible = before.filter(word => word.confidence >= minimum);
  const original = letters(visible);
  const reading = letters(after);
  if (reading.length < 2 || after.some(word => word.confidence < minimum)) return false;
  if (german && reading !== original && visible.length === before.length && before.length === after.length
    && before.every((word, i) => confirmsUmlaut(word, after[i]!))) return true;
  // Preserve punctuation in reliable paths, commands and error codes, even when the letters match.
  if (before.some(word => word.confidence >= strongConfidence && !after.some(other => other.text.includes(word.text)))) return false;
  // A second reading can confirm a filtered word or restore a separator in a filename. It still has
  // to clear the usual confidence floor, even when both readings agree on the letters and digits.
  if (reading === letters(before)) {
    return reading !== original || (after.length < visible.length && after.some(word => /[./\\@_-]/u.test(word.text)));
  }
  // Avoid speculative substitutions (e.g. Änderungen → Anderungen) and losing existing terms to a shorter crop.
  if (reading.length <= original.length && visible.some(word => letters([word]).length > 1 && !after.some(other => other.text.includes(word.text)))) return false;
  return after.every(word => word.confidence >= newWordConfidence);
}

function covered(row: Bounds, words: LocatedWord[], gap: number): boolean {
  let end = row.x0;
  for (const word of words) {
    if (word.confidence < strongConfidence || word.bbox.x0 > end + gap) return false;
    end = Math.max(end, word.bbox.x1);
  }
  return words.length > 0 && end + gap >= row.x1;
}

/** Re-read only gaps and uncertain rows. Replace words by position so repeated labels elsewhere survive. */
export async function recoverTextRows(
  image: Gray, page: Gray, lines: LocatedWord[][], minimum: number, readLine: (row: Gray) => Promise<OcrWord[]>,
  { attempts = 0, german = false } = {},
): Promise<OcrWord[][]> {
  const heights = lines.flat().map(({ bbox }) => bbox.y1 - bbox.y0).sort((a, b) => a - b);
  const typicalHeight = heights[Math.floor(heights.length / 2)] ?? 0;
  const kept = lines.filter(line => !isDecoration(line, typicalHeight));
  const words = kept.flat();
  if (attempts >= maxRetries || image.width < 13 || image.height < 4 || image.data.length > 16_000_000 || words.length > 4000) return kept;
  const sx = page.width / image.width, sy = page.height / image.height;
  const replacements = new Map<LocatedWord, OcrWord[]>();
  const extra: OcrWord[][] = [];
  for (const row of textRows(image)) {
    const box = { x0: row.x0 * sx, x1: row.x1 * sx, y0: row.y0 * sy, y1: row.y1 * sy };
    const previous = words.filter(word => overlaps(box, word.bbox)).sort((a, b) => a.bbox.x0 - b.bbox.x0);
    if (previous.some(word => replacements.has(word))) continue;
    if (covered(box, previous, 12 * sx)) continue;

    let retry: OcrWord[];
    try {
      retry = await readLine(rowImage(image, row));
    } catch (error) {
      // The page succeeded. A failed optional retry needn't leave stale Image text in the note.
      console.warn('Editable Screenshots: skipping remaining OCR retries', error);
      break;
    }
    confirmExtension(previous, retry, minimum);
    if (improves(previous, retry, minimum, german)) {
      if (previous.length) {
        for (const word of previous) replacements.set(word, []);
        replacements.set(previous[0]!, retry);
      } else {
        extra.push(retry);
      }
    }
    if (++attempts >= maxRetries) break;
  }
  return [...kept.map(line => line.flatMap(word => replacements.get(word) ?? [word])), ...extra];
}
