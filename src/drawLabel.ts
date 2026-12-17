import { lineStart, type LabelContent, type TextLabel } from './textLabel';
import type { Size } from './marks';

type Context = CanvasRenderingContext2D;

const palette = {
  plain: { ink: '#172b43', fill: '#ffffff', edge: '#52657c' },
  warning: { ink: '#713800', fill: '#fff2cd', edge: '#b45309' },
  shortcut: { ink: '#243043', fill: '#f4f6fa', edge: '#53627a' },
  code: { ink: '#eff6ff', fill: '#15263b', edge: '#93c5fd' },
};

const lineHeight = 22;
const inset = 10;

// Measure at a fixed size, then scale the label as a unit. Keep blank lines and indentation.
function layout(ctx: Context, content: LabelContent, font: string) {
  const family = content.monospace ? 'ui-monospace, Consolas, monospace' : font;
  const weight = content.style === 'warning' || content.style === 'shortcut' ? 650 : 500;
  ctx.font = `${weight} 16px ${family}`;
  const lines = content.text.replace(/\t/g, '    ').split(/\r\n?|\n/);
  let longest = 0;
  for (const line of lines) longest = Math.max(longest, ctx.measureText(line).width);
  return { lines, width: Math.ceil(longest) + inset * 2, height: lines.length * lineHeight + 10 };
}

export function labelSize(ctx: Context, content: LabelContent, font: string): Size {
  ctx.save();
  const { width, height } = layout(ctx, content, font);
  ctx.restore();
  return { width, height };
}

export function drawLabel(ctx: Context, mark: TextLabel, font: string): void {
  ctx.save();
  const { ink, fill, edge } = palette[mark.style];
  const { lines, width, height } = layout(ctx, mark, font);
  const scale = Math.min(mark.w / width, mark.h / height);
  ctx.lineJoin = 'round';
  if (mark.target) {
    const start = lineStart(mark, mark.target);
    if (start) {
      ctx.lineCap = 'round';
      for (const [colour, thickness] of [[fill, 4], [edge, 2]] as const) {
        ctx.strokeStyle = colour;
        ctx.lineWidth = thickness * scale;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(mark.target.x, mark.target.y);
        ctx.stroke();
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(mark.target.x, mark.target.y, (thickness + 1) * scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.translate(mark.x, mark.y);
  ctx.scale(scale, scale);
  const w = mark.w / scale, h = mark.h / scale;
  if (mark.background) {
    ctx.beginPath();
    ctx.roundRect(0.75, 0.75, w - 1.5, h - 1.5, 5);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = edge;
    if (mark.style === 'warning') ctx.fillRect(1, 4, 4, h - 8);
    if (mark.style === 'shortcut') ctx.fillRect(4, h - 3, w - 8, 2);
  }
  ctx.fillStyle = ink;
  ctx.strokeStyle = fill;
  ctx.lineWidth = 3;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const x = (w - width) / 2 + inset;
  for (const [i, line] of lines.entries()) {
    const y = (h - height) / 2 + 5 + (i + 0.5) * lineHeight;
    if (!mark.background) ctx.strokeText(line, x, y);
    ctx.fillText(line, x, y);
  }
  ctx.restore();
}
