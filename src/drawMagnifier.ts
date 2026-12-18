import { magnifierBox, visibleSource, type Magnifier } from './magnifier';
import type { Rect } from './marks';
import { lineStart } from './textLabel';

const centre = (box: Rect) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });

/** The only image available here is the cropped, masked layer for this draw. */
export function drawMagnifier(ctx: CanvasRenderingContext2D, pixels: HTMLCanvasElement, crop: Rect,
  mark: Magnifier, unit: number, selected: boolean): void {
  const box = magnifierBox(mark);
  if (!box.w || !box.h) return;
  const source = visibleSource(mark.source, crop);
  ctx.save();
  ctx.lineWidth = 2 * unit;
  ctx.strokeStyle = mark.colour;
  if (source && (mark.line || selected)) {
    const start = lineStart(source, centre(box)), end = lineStart(box, centre(source));
    if (mark.line && start && end) {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
    }
    if (!mark.line) ctx.setLineDash([4 * unit, 3 * unit]);
    ctx.strokeRect(source.x, source.y, source.w, source.h);
    ctx.setLineDash([]);
  }
  // Leave the portion outside the Crop blank. Never stretch a remaining sliver over the missing detail.
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  if (source) {
    const sx = box.w / mark.source.w, sy = box.h / mark.source.h;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(pixels, source.x - crop.x, source.y - crop.y, source.w, source.h,
      box.x + (source.x - mark.source.x) * sx, box.y + (source.y - mark.source.y) * sy,
      source.w * sx, source.h * sy);
  }
  ctx.lineWidth = 3 * unit;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.restore();
}
