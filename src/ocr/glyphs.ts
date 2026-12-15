// Check ambiguous characters against the pixels Tesseract actually read. Symbol coordinates are local
// to one prepared page (or row), so references never cross Text recognition areas, Screenshots or indexing jobs.
import type { Bbox, Word } from 'tesseract.js';
import type { Gray, OcrWord } from './prepare';
import { strongConfidence, textStrip } from './textRows.ts';

type SymbolBox = Pick<Word['symbols'][number], 'text' | 'bbox' | 'confidence'>;
type Reading = OcrWord & { symbols: SymbolBox[] };

function aligned(word: Reading): boolean {
  return word.symbols.map(s => s.text).join('') === word.text;
}

/** Both dots must stand apart from the letter below and the text above, in either colour scheme. */
function hasUmlaut(image: Gray, { x0, x1, y0, y1 }: Bbox): boolean {
  const width = x1 - x0, height = y1 - y0;
  if (height < 8 || height > 96 || width < Math.max(5, height * 0.4) || width > Math.min(80, height * 1.3)) return false;

  // Estimate the background from the band around the top of the glyph.
  const top = Math.max(0, y0 - Math.ceil(height * 0.45));
  const counts = new Uint16Array(256);
  let background = 0;
  for (let y = top; y < y0 + Math.round(height * 0.38); y++) {
    for (let x = x0; x < x1; x++) {
      const shade = image.data[y * image.width + x]!;
      counts[shade]!++;
      if (counts[shade]! > counts[background]!) background = shade;
    }
  }
  const ink = (x: number, y: number) => Math.abs(image.data[y * image.width + x]! - background);
  for (let y = Math.max(top + 1, y0 - 1); y <= y0 + Math.ceil(height * 0.1); y++) {
    const peaks: number[] = [];
    for (let x = x0 + 1; x < x1 - 1; x++) {
      const value = ink(x, y);
      if (value >= 40 && value > ink(x - 1, y) && value >= ink(x + 1, y)) peaks.push(x);
    }
    const [left, right] = peaks;
    if (peaks.length !== 2 || left === undefined || right === undefined) continue;
    const distance = right - left;
    if (distance < Math.max(2, width * 0.22) || distance > width * 0.72) continue;
    const a = ink(left, y), b = ink(right, y);
    const weaker = Math.min(a, b);
    if (weaker < Math.max(a, b) * 0.55) continue;
    let valley = weaker;
    for (let x = left + 1; x < right; x++) valley = Math.min(valley, ink(x, y));
    if (valley >= weaker * 0.9) continue;

    const gap = (step: number) => {
      for (let k = 1; k <= Math.ceil(height * 0.23); k++) {
        const scan = y + step * k;
        if (scan < top) break;
        let strongest = 0;
        for (let x = x0; x < x1; x++) strongest = Math.max(strongest, ink(x, scan));
        if (strongest < Math.sqrt(a * b) * 0.68) return true;
      }
      return false;
    };
    if (gap(-1) && gap(1)) return true;
  }
  return false;
}

/** German only. Never remove an existing accent or insert one on the strength of a spelling alone. */
export function restoreUmlauts(image: Gray, words: Reading[]): void {
  const known = new Set(words.filter(w => w.confidence >= strongConfidence && /[äöü]/.test(w.text)).map(w => w.text));
  for (const word of words) {
    if (!/[aoui]/i.test(word.text) || !aligned(word)) continue;
    word.text = word.symbols.map(({ text, bbox }, index) => {
      if (/^[aou]$/i.test(text) && hasUmlaut(image, bbox)) return (text + '\u0308').normalize('NFC');
      // The dots can also look like the dot of an i. Only another occurrence can tell us which vowel it is.
      if (text !== 'i' || !known.size || word.text.length < 4 || word.symbols.length !== word.text.length) return text;
      const matches = ['ä', 'ö', 'ü'].filter(vowel => known.has(word.text.slice(0, index) + vowel + word.text.slice(index + 1)));
      return matches.length === 1 && hasUmlaut(image, bbox) ? matches[0]! : text;
    }).join('');
  }
}

// Normalized cross-correlation tolerates different foreground brightness. Align on the bottom right:
// Tesseract sometimes includes part of the preceding letter in the box. Allow for rounding at resize.
function similarity(image: Gray, candidate: Bbox, reference: Bbox): number {
  const width = reference.x1 - reference.x0, height = reference.y1 - reference.y0;
  if (width < 5 || width > 40 || height < 8 || height > 64 || Math.abs(height - (candidate.y1 - candidate.y0)) > 2
    || candidate.x1 - candidate.x0 < width - 2 || candidate.x1 - candidate.x0 > width * 2) return 0;
  const count = width * height;
  let best = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const left = candidate.x1 - width + dx, top = candidate.y1 - height + dy;
      if (left < 0 || top < 0 || left + width > image.width || top + height > image.height) continue;
      let sumA = 0, sumB = 0, squaresA = 0, squaresB = 0, product = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const a = image.data[(top + y) * image.width + left + x]!;
          const b = image.data[(reference.y0 + y) * image.width + reference.x0 + x]!;
          sumA += a;
          sumB += b;
          squaresA += a * a;
          squaresB += b * b;
          product += a * b;
        }
      }
      const spread = Math.sqrt((squaresA - sumA * sumA / count) * (squaresB - sumB * sumB / count));
      if (spread > 0) best = Math.max(best, (product - sumA * sumB / count) / spread);
    }
  }
  return best;
}

/** Check a possible numeric suffix against digits in visible numbers such as IP addresses. */
export function verifyNumericSuffixes(image: Gray, words: Reading[]): void {
  const examples = new Map<string, Bbox[]>();
  const prefixes = new Set<string>();
  for (const word of words) {
    // A word ending in letters alone needs a second reading of the same stem with a non-letter ending.
    if (/[\d@®]/.test(word.text.slice(-2))) prefixes.add(word.text.slice(0, -2));
    if (word.confidence < 50 || !/^[\d.:-]+$/.test(word.text) || !aligned(word)) continue;
    for (const symbol of word.symbols) {
      if (symbol.confidence < 96 || !/^\d$/.test(symbol.text)) continue;
      const boxes = examples.get(symbol.text) ?? [];
      if (boxes.length < 8) boxes.push(symbol.bbox);
      examples.set(symbol.text, boxes);
    }
  }
  if (!examples.size) return;
  function match(symbol: SymbolBox, digit: string): number {
    const boxes = examples.get(digit) ?? [];
    return Math.max(0, ...boxes.map(box => similarity(image, symbol.bbox, box)));
  }
  let remaining = 32;
  for (const word of words) {
    if (word.confidence >= 90 || !/^[a-zA-Z][\w-]{2,}[\doOe@®Il]{2}$/.test(word.text)) continue;
    const prefix = word.text.slice(0, -2);
    if (!prefixes.has(prefix)) continue;
    const tail = word.text.slice(-2);
    const suffix = tail.replace(/[oOe@®]/g, '0').replace(/[Il]/g, '1');
    if (suffix === tail || !aligned(word)) continue;
    if (remaining-- === 0) break;
    const [first, second] = word.symbols.slice(-2);
    if (!first || !second) continue;
    const a = match(first, suffix[0]!);
    const b = match(second, suffix[1]!);
    if (Math.min(a, b) >= 0.86 && (a + b) / 2 >= 0.9) word.text = prefix + suffix;
  }
}

// An isolated capital I among lowercase letters in an extension can be a lowercase L. Check just
// the extension at page scale, with no neighbouring punctuation. Require an independent reading.
export async function verifyExtensions(
  page: Gray, words: (Reading & { bbox: Bbox })[], minimum: number, read: (image: Gray) => Promise<OcrWord[]>,
): Promise<number> {
  let attempts = 0;
  for (const word of words) {
    if (word.confidence < minimum || word.confidence >= strongConfidence) continue;
    const match = /\.([a-z]+I[a-z]+)["'”».),]*$/.exec(word.text);
    const extension = match?.[1];
    if (!match || !extension || extension.length > 8 || !aligned(word)) continue;
    const start = match.index + 1;
    const symbols = word.symbols.slice(start, start + extension.length);
    if (symbols.map(s => s.text).join('') !== extension) continue;
    const first = symbols[0]!, last = symbols[symbols.length - 1]!;
    const left = Math.max(0, first.bbox.x0 - 2), right = Math.min(page.width, last.bbox.x1 + 2);
    const top = Math.max(0, word.bbox.y0 - 2), bottom = Math.min(page.height, word.bbox.y1 + 2);
    if (right <= left || bottom <= top || right - left > 512 || bottom - top > 128) continue;
    const result = await read(textStrip(page, { x0: left, x1: right, y0: top, y1: bottom }, 1, 12));
    const check = result[0];
    if (result.length === 1 && check && check.confidence >= Math.max(60, minimum) && check.text === extension.replace('I', 'l')) {
      word.text = word.text.slice(0, start) + check.text + word.text.slice(start + extension.length);
    }
    if (++attempts >= 3) break;
  }
  return attempts;
}
