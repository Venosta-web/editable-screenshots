// One column in reading order. Render the excluded row too, then flatten the Crop
// or Pixelation as the plugin does. A Text recognition area stays invisible.
import { canvasOf, emptyAnnotations } from '../../src/marks';
import { drawShot } from '../../src/render';
import scenes from './scenes.json';

globalThis.createEl = tag => document.createElement(tag);

function render({ width, height, exact }) {
  const { dark, mono, lines, excluded, crop, pixelation } = exact;
  const source = createEl('canvas');
  source.width = width;
  source.height = height;
  const ctx = source.getContext('2d');
  ctx.fillStyle = dark ? '#1b2330' : '#f8fafc';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = dark ? '#edf3fc' : '#202834';
  const font = mono ? '13px "DejaVu Sans Mono", monospace' : '12px "DejaVu Sans", sans-serif';
  ctx.font = font;
  const rows = excluded ? [...lines, excluded.join(' ')] : lines;
  rows.forEach((line, i) => ctx.fillText(line, 18, 30 + i * 24));

  const state = emptyAnnotations();
  if (crop) state.crop = crop;
  if (pixelation) state.marks.push({ type: 'pixelate', ...pixelation });
  const view = canvasOf(state, source);
  const output = createEl('canvas');
  output.width = view.w;
  output.height = view.h;
  drawShot(output.getContext('2d'), source, state, { font }, { view });
  return output.toDataURL().split(',')[1];
}

const images = scenes.filter(entry => entry.exact).map(render);
void fetch('/result', { method: 'POST', body: JSON.stringify(images) });
