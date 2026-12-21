// Draws an image with its marks onto a canvas, both in the editor and for the saved image.
import { comparisonLayout, fitsImage, pair, type Comparison, type ComparisonView, type Pair } from './comparison';
import {
  canvasOf, clampRect, cropOf, fullCrop, markBounds, markHandles, markOrder, markVisible, rectHandles, shotUnit, stepNumbers, stepRadius,
  type Annotations, type HandlePoint, type Item, type LineMark, type Mark, type Rect, type TextArea,
} from './marks';
import { arrowHeadAngle, arrowHeads, lineWidths } from './lineStyle';
import { usesMargin } from './margins';
import { drawLabel } from './drawLabel';
import { drawMagnifier } from './drawMagnifier';
import type { Spotlight } from './spotlight';
import { isColour, type StepColours } from './stepStyle';

export interface MarkStyle {
  font: string;
}

export interface DrawOptions {
  view: Rect;
  showHidden?: boolean;
  draft?: Item | null;
  selected?: readonly Item[];
  /** Show the individual boundaries when drawing overlapping Spotlight areas. */
  spotlightGuides?: boolean;
  /** The number of the first Step marker: in a Screenshot sequence, numbering continues across Frames. */
  firstStep?: number;
  /** Outline the Text areas, which only the editor shows (ADR 0012). */
  textAreas?: boolean;
  /** Previous capture in the alignment dialog only. Never part of a Shot or its annotations. */
  overlay?: { image: ImageBitmap; bounds: Rect; opacity: number };
}

type Canvas2D = CanvasRenderingContext2D;

// White grips with a dark rim, so they show on light and dark screenshots alike. Arrow ends are round.
function drawHandles(ctx: Canvas2D, handles: HandlePoint[], unit: number): void {
  const size = 8 * unit;
  ctx.setLineDash([]);
  ctx.lineWidth = 1.5 * unit;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#000000';
  for (const { handle, x, y } of handles) {
    ctx.beginPath();
    if (handle === 'start' || handle === 'end') ctx.arc(x, y, size / 2 + unit, 0, Math.PI * 2);
    else ctx.rect(x - size / 2, y - size / 2, size, size);
    ctx.fill();
    ctx.stroke();
  }
}

function drawMark(ctx: Canvas2D, image: CanvasImageSource, mark: Exclude<Mark, { type: 'magnifier' }>,
  unit: number, number: number | undefined, style: MarkStyle, origin?: Rect) {
  ctx.save();
  if (mark.type === 'redact') {
    // Cover every touched source pixel. Fractional edges would blend in the very pixels being removed.
    const x = Math.floor(mark.x);
    const y = Math.floor(mark.y);
    ctx.fillStyle = isColour(mark.fill) ? mark.fill : '#000000';
    ctx.fillRect(x, y, Math.ceil(mark.x + mark.w) - x, Math.ceil(mark.y + mark.h) - y);
  } else if (mark.type === 'pixelate') {
    const block = Math.max(8, Math.round(10 * unit));
    const { x, y, w, h } = mark;
    if (w >= 1 && h >= 1) {
      // The global helper: a detached canvas. createEl() on a Document would append it there and throw.
      const small = createEl('canvas');
      small.width = Math.max(1, Math.ceil(w / block));
      small.height = Math.max(1, Math.ceil(h / block));
      const smallCtx = small.getContext('2d');
      if (!smallCtx) throw new Error('Could not draw the pixelation');
      smallCtx.imageSmoothingQuality = 'high';
      smallCtx.drawImage(image, x - (origin?.x ?? 0), y - (origin?.y ?? 0), w, h, 0, 0, small.width, small.height);
      ctx.imageSmoothingEnabled = false;
      // Transparent blocks must replace the underlying pixels instead of blending with them.
      if (origin) ctx.clearRect(x, y, w, h);
      ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
    }
  } else if (mark.type === 'label') {
    drawLabel(ctx, mark, style.font);
  } else if (mark.type === 'highlight' || mark.type === 'arrow') {
    drawLineMark(ctx, mark, unit);
  } else if (mark.type === 'step') {
    drawStep(ctx, mark.x, mark.y, stepRadius(mark, unit), unit, String(number ?? ''), mark, style.font);
  }
  ctx.restore();
}

// Draws a highlight or arrow on the screenshot and in the custom colour preview.
export function drawLineMark(ctx: Canvas2D, mark: LineMark, unit: number): void {
  ctx.save();
  ctx.strokeStyle = mark.colour;
  ctx.lineWidth = lineWidths[mark.size] * unit;
  if (mark.type === 'highlight') {
    ctx.lineJoin = 'round';
    ctx.strokeRect(mark.x, mark.y, mark.w, mark.h);
  } else {
    const { x1, y1, x2, y2 } = mark;
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const head = Math.min(arrowHeads[mark.size] * unit, Math.hypot(x2 - x1, y2 - y1));
    ctx.fillStyle = mark.colour;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - Math.cos(angle) * head * 0.7, y2 - Math.sin(angle) * head * 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(angle - arrowHeadAngle), y2 - head * Math.sin(angle - arrowHeadAngle));
    ctx.lineTo(x2 - head * Math.cos(angle + arrowHeadAngle), y2 - head * Math.sin(angle + arrowHeadAngle));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// One Step marker: a filled circle with its number. Also draws the preview in the colour dialog.
export function drawStep(ctx: Canvas2D, x: number, y: number, radius: number, unit: number, label: string, colours: StepColours, font: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = colours.fill;
  ctx.fill();
  // The ring in the number's colour keeps the circle visible on a background of the same colour.
  ctx.lineWidth = 1.5 * unit;
  ctx.strokeStyle = colours.ink;
  ctx.stroke();
  ctx.fillStyle = colours.ink;
  ctx.font = `650 ${(label.length >= 2 ? 0.95 : 1.2) * radius}px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + radius * 0.06, radius * 1.65);
  ctx.restore();
}

// A Text area: a dashed outline in white and blue, so it shows on any Screenshot and never looks like a Highlight,
// with a small "T" in its corner.
function drawTextArea(ctx: Canvas2D, area: Rect, unit: number): void {
  ctx.save();
  ctx.lineWidth = 2 * unit;
  ctx.setLineDash([8 * unit, 5 * unit]);
  for (const [colour, offset] of [['#ffffff', 0], ['#1c7ed6', 8 * unit]] as const) {
    ctx.strokeStyle = colour;
    ctx.lineDashOffset = offset;
    ctx.strokeRect(area.x, area.y, area.w, area.h);
  }
  const size = 14 * unit;
  if (area.w >= size && area.h >= size) {
    ctx.fillStyle = '#1c7ed6';
    ctx.fillRect(area.x, area.y, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${size * 0.8}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('T', area.x + size / 2, area.y + size / 2 + unit * 0.5);
  }
  ctx.restore();
}

function clip(ctx: Canvas2D, rect: Rect): void {
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
}

function drawSpotlight(ctx: Canvas2D, areas: Spotlight[], crop: Rect, unit: number, showHidden: boolean, guides: boolean): void {
  const first = areas[0];
  if (!first) return;
  if (!showHidden) {
    ctx.save();
    // Intersect the complements one at a time. A single even-odd path would darken overlaps.
    for (const area of areas) {
      ctx.beginPath();
      ctx.rect(crop.x, crop.y, crop.w, crop.h);
      ctx.rect(area.x, area.y, area.w, area.h);
      ctx.clip('evenodd');
    }
    // Darken the capture once, preserving its alpha and leaving every margin untouched.
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = `rgba(0, 0, 0, ${first.intensity / 100})`;
    ctx.fillRect(crop.x, crop.y, crop.w, crop.h);
    ctx.restore();
  }
  if (guides || showHidden) {
    ctx.save();
    if (!showHidden) clip(ctx, crop);
    ctx.lineWidth = 1.5 * unit;
    ctx.setLineDash([5 * unit, 4 * unit]);
    for (const area of areas) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineDashOffset = 0;
      ctx.strokeRect(area.x, area.y, area.w, area.h);
      ctx.strokeStyle = '#654008';
      ctx.lineDashOffset = 4.5 * unit;
      ctx.strokeRect(area.x, area.y, area.w, area.h);
    }
    ctx.restore();
  }
}

// Build one native-resolution layer per paint, shared by every Magnifier. Exclude hidden pixels
// before downsampling, then restore solid Redactions wherever a pixelation crosses one.
function visiblePixels(image: ImageBitmap, crop: Rect, marks: Mark[], unit: number, style: MarkStyle): HTMLCanvasElement {
  const { ctx, canvas } = newCanvas(crop.w, crop.h, 'Could not draw the visible image');
  ctx.translate(-crop.x, -crop.y);
  ctx.drawImage(image, 0, 0);
  const cover = () => {
    for (const mark of marks) if (mark.type === 'redact') drawMark(ctx, image, mark, unit, undefined, style);
  };
  cover();
  for (const mark of marks) if (mark.type === 'pixelate') drawMark(ctx, canvas, mark, unit, undefined, style, crop);
  cover();
  return canvas;
}

export function drawShot(ctx: Canvas2D, image: ImageBitmap, state: Annotations, style: MarkStyle, options: DrawOptions): void {
  const { view, showHidden = false, draft = null, selected = [], firstStep = 1, textAreas = false } = options;
  const crop = cropOf(state, image);
  const unit = shotUnit(crop.w);
  const numbers = stepNumbers(state.marks, firstStep);
  const margins = showHidden ? undefined : state.margins;
  const marks = state.marks.filter((mark) => showHidden || markVisible(mark, crop, margins));
  const areas: TextArea[] = textAreas ? state.textAreas.filter((area) => showHidden || markVisible(area, crop)) : [];
  if (draft?.type === 'text') areas.push(draft);
  else if (draft) marks.push(draft);
  // Crop mode exposes the Original for adjusting the Crop. Suppress the insets while doing so.
  const pixels = (!showHidden || options.overlay) && marks.some((mark) => mark.type === 'magnifier')
    ? visiblePixels(image, crop, marks, unit, style) : null;
  ctx.save();
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.translate(-view.x, -view.y);
  // The added space can overlap hidden pixels in Original coordinates. Never draw those pixels
  // into it, or put a solid background behind transparent pixels inside the Crop.
  if (margins) {
    if (margins.fill) {
      ctx.fillStyle = margins.fill;
      ctx.beginPath();
      ctx.rect(view.x, view.y, view.w, view.h);
      ctx.rect(crop.x, crop.y, crop.w, crop.h);
      ctx.fill('evenodd');
    }
    ctx.save();
    clip(ctx, crop);
  }
  if (pixels && !showHidden) ctx.drawImage(pixels, crop.x, crop.y);
  else ctx.drawImage(image, 0, 0);
  if (margins) ctx.restore();
  if (options.overlay) {
    const { image: previous, bounds, opacity } = options.overlay;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.drawImage(previous, bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.restore();
  }
  for (const type of markOrder) {
    if (type === 'pixelate' && pixels && !showHidden) continue;
    if (type === 'spotlight') {
      const areas = marks.filter((mark): mark is Spotlight => mark.type === 'spotlight' && mark.w > 0 && mark.h > 0);
      drawSpotlight(ctx, areas, crop, unit, showHidden, !!options.spotlightGuides);
      continue;
    }
    for (const mark of marks) {
      if (mark.type !== type) continue;
      const confined = margins && !usesMargin(mark);
      if (confined) {
        ctx.save();
        clip(ctx, crop);
      }
      if (mark.type === 'magnifier') {
        if (pixels) drawMagnifier(ctx, pixels, crop, mark, unit, selected.includes(mark));
      } else drawMark(ctx, image, mark, unit, numbers.get(mark), style);
      if (confined) ctx.restore();
    }
  }
  // Above every mark: a Text area may cover marks, and must stay visible over pixelation.
  if (margins && areas.length) {
    ctx.save();
    clip(ctx, crop);
  }
  for (const area of areas) drawTextArea(ctx, area, unit);
  if (margins && areas.length) ctx.restore();
  const visible = selected.length ? new Set<Item>([...marks, ...areas]) : null;
  for (const item of selected) {
    if (!visible?.has(item)) continue;
    const bounds = markBounds(item, unit);
    const pad = 4 * unit;
    ctx.lineWidth = 1.5 * unit;
    ctx.setLineDash([5 * unit, 4 * unit]);
    // Two offset dash patterns, so the selection shows on light and dark screenshots alike.
    for (const [colour, offset] of [['#ffffff', 0], ['#000000', 5 * unit]] as const) {
      ctx.strokeStyle = colour;
      ctx.lineDashOffset = offset;
      ctx.strokeRect(bounds.x - pad, bounds.y - pad, bounds.w + pad * 2, bounds.h + pad * 2);
    }
    if (selected.length === 1) drawHandles(ctx, markHandles(item), unit);
  }
  ctx.restore();
}

/** A bounded preview shared by the margin and magnifier dialogs. */
export function drawPreview(canvas: HTMLCanvasElement, image: ImageBitmap, state: Annotations, style: MarkStyle, firstStep: number): void {
  const view = canvasOf(state, image);
  const scale = Math.min(900 / view.w, 400 / view.h, 1);
  canvas.width = Math.max(1, Math.round(view.w * scale));
  canvas.height = Math.max(1, Math.round(view.h * scale));
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(canvas.width / view.w, canvas.height / view.h);
    drawShot(ctx, image, state, style, { view, firstStep });
  }
}

export function drawCropFrame(ctx: Canvas2D, view: Rect, rect: Rect, unit: number, handles = true): void {
  ctx.save();
  ctx.translate(-view.x, -view.y);
  ctx.fillStyle = 'rgb(0 0 0 / 55%)';
  ctx.beginPath();
  ctx.rect(view.x, view.y, view.w, view.h);
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.fill('evenodd');
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5 * unit;
  ctx.setLineDash([6 * unit, 4 * unit]);
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  if (handles) drawHandles(ctx, rectHandles(rect), unit);
  ctx.restore();
}

/**
 * The quality to encode a saved image at. At 1, Chromium writes WebP losslessly, so small interface text stays sharp
 * for OCR however often the Screenshot is saved. JPEG has no lossless mode and keeps 0.92; PNG ignores quality.
 */
export function encodingQuality(type: string): number {
  return type === 'image/webp' ? 1 : 0.92;
}

// A canvas to render into, and its context.
function newCanvas(width: number, height: number, failure: string): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = createEl('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(failure);
  return { canvas, ctx };
}

export async function encode(canvas: HTMLCanvasElement, type: string, failure: string): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error(failure))), type, encodingQuality(type));
  });
  return blob.arrayBuffer();
}

/** Match the saved PNG in the print preview. Each side has its own canvas so a Crop, pixelation
 * or Magnifier can never sample the neighbouring side or the caption. */
export function drawComparison(canvas: HTMLCanvasElement, views: Pair<ComparisonView>, comparison: Comparison, style: MarkStyle,
  fullImageGuide?: (ctx: CanvasRenderingContext2D, crop: Rect) => void) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No comparison canvas');
  const font = (size: number) => `600 ${size}px ${style.font}`;
  const crops = views.map(({ state, image }) => fullImageGuide ? fullCrop(image) : canvasOf(state, image));
  const layout = comparisonLayout(pair(crops.map(({ w, h }) => ({ width: w, height: h }))), comparison, (text, size) => {
    ctx.font = font(size);
    return ctx.measureText(text).width;
  });
  if (!fitsImage(layout)) throw new RangeError('Comparison too large');
  canvas.width = layout.width;
  canvas.height = layout.height;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = font(layout.fontSize);
  ctx.textBaseline = 'middle';
  for (const [i, { image, state, firstStep }] of views.entries()) {
    const { x, y, width, height, left, top, lines } = layout.positions[i]!;
    ctx.fillStyle = '#182431';
    for (const [line, text] of lines.entries()) ctx.fillText(text, left, top + (line + 0.5) * layout.lineHeight);
    const side = newCanvas(width, height, 'Cannot render comparison side');
    drawShot(side.ctx, image, state, style, { view: crops[i]!, firstStep, showHidden: !!fullImageGuide });
    if (fullImageGuide && state.crop) fullImageGuide(side.ctx, state.crop);
    ctx.fillStyle = '#bdc6cf';
    ctx.fillRect(x - 1, y - 1, width + 2, height + 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, width, height);
    ctx.drawImage(side.canvas, x, y);
  }
  return pair(layout.positions.map(({ x, y }) => ({ x, y })));
}

// The flattened image the note embeds: the crop with every visible mark drawn in.
export async function renderShot(image: ImageBitmap, state: Annotations, style: MarkStyle, type: string, failure: string, firstStep = 1): Promise<ArrayBuffer> {
  const view = canvasOf(state, image);
  const { canvas, ctx } = newCanvas(view.w, view.h, failure);
  drawShot(ctx, image, state, style, { view, firstStep });
  return encode(canvas, type, failure);
}

/** Render just the selection, in Original coordinates, with the same layers as a saved Screenshot.
 * The editor canvas can contain the uncropped Original, handles and guides. Never sample it for OCR. */
export function selectionPixels(image: ImageBitmap, state: Annotations, style: MarkStyle, firstStep: number, area: Rect,
  preview: HTMLCanvasElement): ImageData {
  const view = canvasOf(state, image);
  const part = clampRect({ x: area.x - view.x, y: area.y - view.y, w: area.w, h: area.h }, { width: view.w, height: view.h });
  if (part.w < 1 || part.h < 1) throw new Error('Empty extraction area');
  preview.width = part.w;
  preview.height = part.h;
  const ctx = preview.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not render the selection');
  drawShot(ctx, image, state, style, { view: { ...part, x: view.x + part.x, y: view.y + part.y }, firstStep });
  return ctx.getImageData(0, 0, part.w, part.h);
}

/**
 * One Frame of a Screenshot sequence as a lossless still WebP the size of the whole canvas: its crop with every visible
 * mark drawn in, at `offset`, on a transparent background (ADR 0014).
 */
export async function renderFrame(image: ImageBitmap, state: Annotations, style: MarkStyle, frame: FramePlacement, failure: string): Promise<ArrayBuffer> {
  const { canvas, ctx } = newCanvas(frame.canvas.width, frame.canvas.height, failure);
  const view = canvasOf(state, image);
  ctx.translate(frame.offset.x, frame.offset.y);
  // Clip to this Frame's extended Canvas inside the common sequence canvas.
  clip(ctx, { x: 0, y: 0, w: view.w, h: view.h });
  drawShot(ctx, image, state, style, { view, firstStep: frame.firstStep });
  return encode(canvas, 'image/webp', failure);
}

export interface FramePlacement {
  canvas: { width: number; height: number };
  offset: { x: number; y: number };
  firstStep: number;
}

// The image as it is, in another format: a Frame's Original kept as a Screenshot's Original of another type.
export async function reencode(image: ImageBitmap, type: string, failure: string): Promise<ArrayBuffer> {
  const { canvas, ctx } = newCanvas(image.width, image.height, failure);
  ctx.drawImage(image, 0, 0);
  return encode(canvas, type, failure);
}

// The Original with every pixelation burned in, uncropped. Preserve solid Redactions even across block boundaries.
// Blocks are sized for the crop, as in the Screenshot, so both show the same coarse pixels.
export async function burnPixelation(image: ImageBitmap, state: Annotations, style: MarkStyle, type: string, failure: string): Promise<ArrayBuffer> {
  const { canvas, ctx } = newCanvas(image.width, image.height, failure);
  const unit = shotUnit(cropOf(state, image).w);
  ctx.drawImage(image, 0, 0);
  for (const mark of state.marks) if (mark.type === 'pixelate') drawMark(ctx, image, mark, unit, undefined, style);
  for (const mark of state.marks) if (mark.type === 'redact') drawMark(ctx, image, mark, unit, undefined, style);
  return encode(canvas, type, failure);
}

// The theme's interface font, so step numbers match the rest of the vault.
export function themeFont(doc: Document): string {
  const font = doc.defaultView?.getComputedStyle(doc.body).getPropertyValue('--font-interface').trim();
  return font || 'system-ui, sans-serif';
}
