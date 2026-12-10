// Preparing a Screenshot's pixels for OCR, and turning recognized words into Recognized text. Pure functions on raw
// pixels, so the plugin and the OCR benchmark (scripts/ocr-benchmark.mjs) run exactly the same steps (ADR 0011).
// Nothing here touches Obsidian or the DOM.

/** An image as RGBA bytes, row by row, as in `ImageData`. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** A grayscale image, one byte per pixel. */
export interface Gray {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

export interface PrepareOptions {
  /** Scale up so the longest side reaches this, at most `maxScale` times. */
  targetSide: number;
  maxScale: number;
  /** Never let the longest side grow past this; larger images are scaled down to it. */
  maxSide: number;
}

/** Tesseract reads small interface text better from an image scaled up to about 2400 pixels. */
export const tesseractPrepare: PrepareOptions = { targetSide: 2400, maxScale: 3, maxSide: 4000 };
/** Windows OCR reads best at twice the size; it refuses images over 10,000 pixels a side. */
export const windowsPrepare: PrepareOptions = { targetSide: 4000, maxScale: 2, maxSide: 9000 };

/** Tesseract words read with less confidence (0–100) are left out of Recognized text (ADR 0010). */
export const tesseractMinConfidence = 40;

/** The scale to read an image of this size at. */
export function ocrScale(width: number, height: number, options: PrepareOptions): number {
  const longest = Math.max(width, height);
  if (longest >= options.targetSide) return Math.min(1, options.maxSide / longest);
  return Math.min(options.maxScale, options.targetSide / longest, options.maxSide / longest);
}

/** Grayscale, with transparent pixels white as they look in a light theme. */
export function toGray({ width, height, data }: Pixels): Gray {
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < gray.length; i += 4, p++) {
    const alpha = (data[i + 3] ?? 255) / 255;
    const luma = 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
    gray[p] = luma * alpha + 255 * (1 - alpha);
  }
  return { width, height, data: gray };
}

/** Back to RGBA, for encoding. */
export function toRgba({ width, height, data }: Gray): Pixels {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let p = 0, i = 0; p < data.length; p++, i += 4) {
    const value = data[p] ?? 0;
    rgba[i] = value;
    rgba[i + 1] = value;
    rgba[i + 2] = value;
    rgba[i + 3] = 255;
  }
  return { width, height, data: rgba };
}

// Catmull-Rom weights, sharp enough to keep small glyph edges crisp when enlarging.
function cubic(x: number): number {
  const t = Math.abs(x);
  if (t <= 1) return 1.5 * t * t * t - 2.5 * t * t + 1;
  if (t < 2) return -0.5 * t * t * t + 2.5 * t * t - 4 * t + 2;
  return 0;
}

// Resamples `lines` lines of `from` samples each to `to` samples. Sample k of line l sits at
// l * lineStride + k * stride, in the source and in the result alike (with `to` in place of `from`).
function resampleAxis(source: Float32Array, from: number, to: number, lines: number, stride: (length: number) => number, lineStride: (length: number) => number): Float32Array {
  const out = new Float32Array(lines * to);
  const ratio = from / to;
  // Shrinking widens the kernel, so every source pixel counts.
  const support = Math.max(1, ratio);
  for (let d = 0; d < to; d++) {
    const center = (d + 0.5) * ratio - 0.5;
    const taps: number[] = [];
    const weights: number[] = [];
    let total = 0;
    for (let s = Math.floor(center - 2 * support) + 1; s <= Math.floor(center + 2 * support); s++) {
      const weight = cubic((s - center) / support);
      if (weight === 0) continue;
      taps.push(Math.min(from - 1, Math.max(0, s)));
      weights.push(weight);
      total += weight;
    }
    for (let line = 0; line < lines; line++) {
      let sum = 0;
      for (let k = 0; k < taps.length; k++) sum += (source[line * lineStride(from) + (taps[k] ?? 0) * stride(from)] ?? 0) * (weights[k] ?? 0);
      out[line * lineStride(to) + d * stride(to)] = sum / total;
    }
  }
  return out;
}

/** The image resized to `width` × `height`. */
export function resize(image: Gray, width: number, height: number): Gray {
  if (width === image.width && height === image.height) return image;
  // Rows first, from image.width to width samples each; then columns, from image.height to height.
  const rows = resampleAxis(Float32Array.from(image.data), image.width, width, image.height, () => 1, (length) => length);
  const columns = resampleAxis(rows, image.height, height, width, () => width, () => 1);
  return { width, height, data: Uint8ClampedArray.from(columns) };
}

/** The image as OCR should read it: grayscale, scaled for the engine. */
export function prepareForOcr(pixels: Pixels, options: PrepareOptions): Gray {
  const scale = ocrScale(pixels.width, pixels.height, options);
  const width = Math.max(1, Math.round(pixels.width * scale));
  const height = Math.max(1, Math.round(pixels.height * scale));
  return resize(toGray(pixels), width, height);
}

/** A rectangle of an image, in its pixels. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How far the pixels at the edge of a Text area are repeated around it: OCR misses text that touches the border. */
export const areaMargin = 12;

/**
 * The pixels of one Text area (ADR 0012), with its edge pixels repeated `margin` pixels outward, so text right at the
 * border is still read while nothing beyond the area is. Null when the area lies outside the image.
 */
export function areaPixels(image: Pixels, area: Area, margin = areaMargin): Pixels | null {
  const left = Math.max(0, Math.round(area.x));
  const top = Math.max(0, Math.round(area.y));
  const right = Math.min(image.width, Math.round(area.x + area.w));
  const bottom = Math.min(image.height, Math.round(area.y + area.h));
  if (right - left < 1 || bottom - top < 1) return null;
  const width = right - left + margin * 2;
  const height = bottom - top + margin * 2;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.min(bottom - 1, Math.max(top, top + y - margin));
    for (let x = 0; x < width; x++) {
      const sx = Math.min(right - 1, Math.max(left, left + x - margin));
      const from = (sy * image.width + sx) * 4;
      data.set(image.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

/** A recognized word. */
export interface OcrWord {
  text: string;
  /** 0–100. */
  confidence: number;
}

/**
 * The least average confidence a line's words need to stay in Recognized text (ADR 0016). OCR reads lines below it
 * from icons, checkboxes and blurry areas; on the benchmark, lines of real words average 80 or more.
 */
const minLineConfidence = 65;

/**
 * The least average confidence a line of three words or more needs when most of its letters and digits stand in
 * fragments of one or two (ADR 0016): blurry areas and avatars read as runs such as `ms Mae Gn rr mt be soa vee`.
 * Shorter lines, such as `12 GB` or `OK`, are labels.
 */
const minFragmentLineConfidence = 75;

const average = (words: OcrWord[]): number => words.reduce((sum, word) => sum + word.confidence, 0) / words.length;

const lettersAndDigits = (word: OcrWord): number => word.text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

function mostlyFragments(words: OcrWord[]): boolean {
  const counts = words.map(lettersAndDigits);
  const inFragments = counts.filter((count) => count <= 2).reduce((sum, count) => sum + count, 0);
  return words.length >= 3 && inFragments > counts.reduce((sum, count) => sum + count, 0) / 2;
}

function isNoise(words: OcrWord[]): boolean {
  const confidence = average(words);
  return confidence < minLineConfidence || (confidence < minFragmentLineConfidence && mostlyFragments(words));
}

// The words a line keeps: those read with at least `minConfidence`, from the first with a letter or digit on. OCR reads
// tree arrows and checkboxes before a label as symbols such as » or |. Symbols after it stay, such as % or €.
function keptWords(line: OcrWord[], minConfidence: number): OcrWord[] {
  const words = line
    .map((word) => ({ text: word.text.trim(), confidence: word.confidence }))
    .filter((word) => word.text && word.confidence >= minConfidence);
  const first = words.findIndex((word) => lettersAndDigits(word) > 0);
  return first < 0 ? [] : words.slice(first);
}

/**
 * Recognized text from lines of words, leaving out words read with less than `minConfidence` and lines that are noise
 * (ADR 0016). A line's confidence is the average of the words kept, not Tesseract's own figure for the line, which
 * counts the words already left out too.
 */
export function textFromLines(lines: OcrWord[][], minConfidence: number): string {
  return lines
    .map((line) => keptWords(line, minConfidence))
    .filter((words) => words.length && !isNoise(words))
    .map((words) => words.map((word) => word.text).join(' '))
    .join('\n');
}

const letterAndDigitCount = (text: string): number => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;

/**
 * Of several readings of one image, the one whose Recognized text holds the most letters and digits; the earlier one
 * when they tie (ADR 0017).
 */
export function fullestReading(readings: OcrWord[][][], minConfidence: number): OcrWord[][] {
  let fullest: OcrWord[][] = [];
  let fullestCount = -1;
  for (const reading of readings) {
    const count = letterAndDigitCount(textFromLines(reading, minConfidence));
    if (count > fullestCount) {
      fullest = reading;
      fullestCount = count;
    }
  }
  return fullest;
}
