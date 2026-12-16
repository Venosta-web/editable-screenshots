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
  /** Scale up so the longest side reaches this. */
  targetSide: number;
  /**
   * Scale up further where needed so the x-height of the text (`measureXHeight`) reaches this; larger text keeps its size.
   * Null scales by the size of the image alone.
   */
  xHeight: number | null;
  /** Never scale up more than this many times. */
  maxScale: number;
  /** Never let the longest side grow past this; larger images are scaled down to it. */
  maxSide: number;
  /** Never let the image grow past this many pixels, which bounds the memory and time recognition takes. */
  maxPixels: number;
  /** Turn a Screenshot that is mostly light text on a dark background into dark text on white (ADR 0018). */
  invertDark: boolean;
}

/**
 * Tesseract reads small interface text better from an image scaled up to about 2400 pixels, and from text with an
 * x-height of about 19 pixels, which a full-window Screenshot needs more enlarging to reach (ADR 0017).
 */
export const tesseractPrepare: PrepareOptions = {
  targetSide: 2400, xHeight: 19, maxScale: 3, maxSide: 6000, maxPixels: 16_000_000, invertDark: true,
};
/** Windows OCR reads best at twice the size; it refuses images over 10,000 pixels a side. */
export const windowsPrepare: PrepareOptions = {
  targetSide: 4000, xHeight: null, maxScale: 2, maxSide: 9000, maxPixels: Infinity, invertDark: false,
};

/** Tesseract words read with less confidence (0–100) are left out of Recognized text (ADR 0010). */
export const tesseractMinConfidence = 40;

/** The scale to read an image of this size at, whose text has an x-height of `measuredXHeight` (null without text). */
export function ocrScale(width: number, height: number, measuredXHeight: number | null, options: PrepareOptions): number {
  const longest = Math.max(width, height);
  const bySize = longest >= options.targetSide ? 1 : options.targetSide / longest;
  const byText = options.xHeight && measuredXHeight ? options.xHeight / measuredXHeight : 0;
  const scale = Math.min(options.maxScale, Math.max(bySize, byText));
  return Math.min(scale, options.maxSide / longest, Math.sqrt(options.maxPixels / (width * height)));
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

// Precompute the clamped source positions and weights for each output pixel on one axis.
function samples(from: number, to: number) {
  const ratio = from / to;
  const support = Math.max(1, ratio);
  return Array.from({ length: to }, (_, d) => {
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
    return { taps, weights, total };
  });
}

/** The image resized to `width` × `height`. */
export function resize(image: Gray, width: number, height: number): Gray {
  if (width === image.width && height === image.height) return image;
  const horizontal = samples(image.width, width);
  const vertical = samples(image.height, height);
  const data = new Uint8ClampedArray(width * height);
  // A cubic filter reads four rows when enlarging and a wider band when shrinking.
  // Cache that band instead of two full Float32 images (64 MB for the final pass alone).
  const capacity = Math.min(image.height, Math.ceil(4 * Math.max(1, image.height / height)));
  const cache = Array.from({ length: capacity }, () => ({ y: -1, pixels: new Float32Array(width) }));
  function resizedRow(y: number): Float32Array {
    const row = cache[y % capacity]!;
    if (row.y === y) return row.pixels;
    const offset = y * image.width;
    for (let x = 0; x < width; x++) {
      const { taps, weights, total } = horizontal[x]!;
      let sum = 0;
      for (let i = 0; i < taps.length; i++) sum += image.data[offset + taps[i]!]! * weights[i]!;
      row.pixels[x] = sum / total;
    }
    row.y = y;
    return row.pixels;
  }

  for (const [y, { taps, weights, total }] of vertical.entries()) {
    const rows = taps.map(resizedRow);
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = 0; k < rows.length; k++) sum += rows[k]![x]! * weights[k]!;
      // Preserve the old Float32 rounding before clamping to a byte.
      data[y * width + x] = Math.fround(sum / total);
    }
  }
  return { width, height, data };
}

// Text height. Ink is any pixel that stands out from the background of its tile, the tile's most common shade, so
// dark text on light and light text on dark count alike. Each connected patch of ink is a glyph, or a few touching
// glyphs; most are lowercase letters without ascenders, so the median height of the glyphs is the x-height.
const tileSize = 32;
/** Gray levels are counted in this many shades of 8 levels each to find a tile's most common one. */
const shades = 32;
const inkContrast = 60;
/** Glyphs lower than this are specks; higher than this, pictures. */
const minGlyph = 4;
const maxGlyph = 200;
/**
 * Interface text has at least 43 pixels per run of ink in the benchmark fixtures. An image with more runs than one per
 * this many pixels is dithered or a photo, and measuring it would only take long and find noise.
 */
const minPixelsPerRun = 16;

/** The background of each `tileSize` square of the image, row by row. */
function tileBackgrounds({ width, height, data }: Gray): Uint8Array {
  const columns = Math.ceil(width / tileSize);
  const backgrounds = new Uint8Array(columns * Math.ceil(height / tileSize));
  const counts = new Uint32Array(shades);
  const sums = new Float64Array(shades);
  for (let tile = 0; tile < backgrounds.length; tile++) {
    counts.fill(0);
    sums.fill(0);
    const left = (tile % columns) * tileSize;
    const top = Math.floor(tile / columns) * tileSize;
    for (let y = top; y < Math.min(height, top + tileSize); y++) {
      for (let x = left; x < Math.min(width, left + tileSize); x++) {
        const value = data[y * width + x] ?? 0;
        const shade = Math.floor(value * shades / 256);
        counts[shade] = (counts[shade] ?? 0) + 1;
        sums[shade] = (sums[shade] ?? 0) + value;
      }
    }
    let common = 0;
    for (let shade = 1; shade < shades; shade++) if ((counts[shade] ?? 0) > (counts[common] ?? 0)) common = shade;
    backgrounds[tile] = Math.round((sums[common] ?? 0) / (counts[common] || 1));
  }
  return backgrounds;
}

/**
 * The typical height of the text in the image, in its pixels: the x-height of most interface text. Null when the
 * image shows nothing that looks like text.
 */
export function measureXHeight(image: Gray): number | null {
  const { width, height, data } = image;
  const columns = Math.ceil(width / tileSize);
  const backgrounds = tileBackgrounds(image);
  const isInk = (x: number, y: number) =>
    Math.abs((data[y * width + x] ?? 0) - (backgrounds[Math.floor(y / tileSize) * columns + Math.floor(x / tileSize)] ?? 0)) >= inkContrast;

  // Connected patches of ink, found as horizontal runs joined to the runs they touch in the row above. The runs of a
  // row are numbered left to right after those of the row above.
  const maxRuns = Math.floor((width * height) / minPixelsPerRun);
  const runLeft = new Int32Array(maxRuns);
  const runRight = new Int32Array(maxRuns);
  const runRow = new Int32Array(maxRuns);
  const parent = new Int32Array(maxRuns);
  const root = (run: number): number => {
    while ((parent[run] ?? run) !== run) {
      const up = parent[parent[run] ?? run] ?? run;
      parent[run] = up;
      run = up;
    }
    return run;
  };
  let runs = 0;
  let aboveStart = 0;
  let aboveEnd = 0;
  for (let y = 0; y < height; y++) {
    const rowStart = runs;
    let first = aboveStart;
    for (let x = 0; x < width; x++) {
      if (!isInk(x, y)) continue;
      const left = x;
      while (x + 1 < width && isInk(x + 1, y)) x++;
      if (runs === maxRuns) return null;
      runLeft[runs] = left;
      runRight[runs] = x;
      runRow[runs] = y;
      parent[runs] = runs;
      while (first < aboveEnd && (runRight[first] ?? 0) < left) first++;
      for (let k = first; k < aboveEnd && (runLeft[k] ?? 0) <= x; k++) parent[root(k)] = root(runs);
      runs++;
    }
    aboveStart = rowStart;
    aboveEnd = runs;
  }

  // The box around each patch, kept at the patch's root run. Runs come row by row, so a patch's first run is its top.
  const left = new Int32Array(runs);
  const right = new Int32Array(runs);
  const top = new Int32Array(runs);
  const bottom = new Int32Array(runs);
  const ink = new Int32Array(runs);
  for (let run = 0; run < runs; run++) {
    const id = root(run);
    const length = (runRight[run] ?? 0) - (runLeft[run] ?? 0) + 1;
    if (!ink[id]) {
      left[id] = runLeft[run] ?? 0;
      right[id] = runRight[run] ?? 0;
      top[id] = runRow[run] ?? 0;
    } else {
      left[id] = Math.min(left[id] ?? 0, runLeft[run] ?? 0);
      right[id] = Math.max(right[id] ?? 0, runRight[run] ?? 0);
    }
    bottom[id] = runRow[run] ?? 0;
    ink[id] = (ink[id] ?? 0) + length;
  }

  const heights: number[] = [];
  for (let id = 0; id < runs; id++) {
    if (parent[id] !== id) continue;
    const w = (right[id] ?? 0) - (left[id] ?? 0) + 1;
    const h = (bottom[id] ?? 0) - (top[id] ?? 0) + 1;
    // Rules and borders are long and thin, or hollow.
    if (h < minGlyph || h > maxGlyph || w > 20 * h || h > 12 * w || (ink[id] ?? 0) < 0.15 * w * h) continue;
    heights.push(h);
  }
  if (!heights.length) return null;
  heights.sort((a, b) => a - b);
  return heights[Math.floor((heights.length - 1) / 2)] ?? null;
}

// Dark themes. Tesseract reads dark text on a light background best, and reads an inverted dark theme worse than the
// same Screenshot in a light theme: the panels of a dark theme come out in several light grays, with less contrast
// than black on white (ADR 0018). So a Screenshot whose tiles are mostly dark is inverted, and each pixel is then
// divided by the background around it, which turns every panel white and keeps the text dark.

/** Tiles whose background is darker than this are dark. */
const darkBackground = 128;

/**
 * The background around one pixel, interpolated between the backgrounds of the four tiles whose centres surround it,
 * so it changes smoothly instead of in steps at tile borders.
 */
function backgroundAt(backgrounds: Uint8Array, columns: number, rows: number, x: number, y: number): number {
  const tx = Math.min(columns - 1, Math.max(0, (x + 0.5) / tileSize - 0.5));
  const ty = Math.min(rows - 1, Math.max(0, (y + 0.5) / tileSize - 0.5));
  const x0 = Math.floor(tx);
  const y0 = Math.floor(ty);
  const x1 = Math.min(columns - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const fx = tx - x0;
  const fy = ty - y0;
  const tile = (column: number, row: number) => backgrounds[row * columns + column] ?? 0;
  return (tile(x0, y0) * (1 - fx) + tile(x1, y0) * fx) * (1 - fy) + (tile(x0, y1) * (1 - fx) + tile(x1, y1) * fx) * fy;
}

/**
 * Dark text on a white background: a Screenshot that is mostly a dark background, as in a dark theme, inverted and
 * with every dark panel turned white. A light panel in it, such as a dialog, comes out as light text on dark. Any other Screenshot is returned as it is, so light Screenshots and light pages with
 * a dark sidebar are read exactly as before.
 */
function darkOnLight(image: Gray): Gray {
  const backgrounds = tileBackgrounds(image);
  if (backgrounds.filter((background) => background < darkBackground).length * 2 <= backgrounds.length) return image;
  const { width, height, data } = image;
  const columns = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A light panel's inverted background is dark; dividing by it would wash out its text, so it stays inverted.
      const background = Math.max(darkBackground, 255 - backgroundAt(backgrounds, columns, rows, x, y));
      out[y * width + x] = (255 - (data[y * width + x] ?? 0)) * 255 / background;
    }
  }
  return { width, height, data: out };
}

/** The image as OCR should read it: grayscale, dark text on white where the engine needs it, scaled for the engine. */
export function prepareForOcr(pixels: Pixels, options: PrepareOptions): Gray {
  return scaleForOcr(toGray(pixels), options);
}

export function scaleForOcr(source: Gray, options: PrepareOptions): Gray {
  const gray = options.invertDark ? darkOnLight(source) : source;
  const scale = ocrScale(gray.width, gray.height, options.xHeight ? measureXHeight(gray) : null, options);
  const width = Math.max(1, Math.round(gray.width * scale));
  const height = Math.max(1, Math.round(gray.height * scale));
  return resize(gray, width, height);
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
