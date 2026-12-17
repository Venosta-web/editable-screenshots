import { Modal, type App } from 'obsidian';
import type { Strings } from './i18n';
import { arrowSteps } from './keys';
import { fullCrop, shotUnit, type Point, type Rect } from './marks';
import { drawCropFrame, drawShot, type MarkStyle } from './render';
import { placementBounds, suggestedPlacement, transferAnnotations, type Placement } from './replacement';
import type { EditedFrame } from './store/store';

/** Only the placement crosses back into the editor. The preview canvas belongs to this dialog. */
export class AlignmentModal extends Modal {
  private choice: Rect | null = null;

  constructor(app: App, private readonly t: Strings, private readonly previous: EditedFrame,
    private readonly capture: ImageBitmap, private readonly style: MarkStyle,
    private readonly done: (bounds: Rect | null) => void, private readonly firstStep = 1) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t, previous, capture, style } = this;
    const from = previous.shot.image;
    const suggested = suggestedPlacement(from, capture);
    this.modalEl.addClass('editable-screenshots-modal');
    this.titleEl.setText(t.alignCapture);
    const bar = contentEl.createDiv({ cls: 'editable-screenshots-toolbar editable-screenshots-alignment' });
    bar.createSpan({ text: `${from.width} × ${from.height} → ${capture.width} × ${capture.height}` });
    const placement = bar.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.placement } });
    for (const mode of ['pixels', 'scale'] as const) {
      const label = mode === 'pixels' ? t.keepPixels : t.scaleToCapture;
      placement.createEl('option', { text: mode === suggested ? t.suggested(label) : label, value: mode });
    }
    placement.value = suggested;
    const size = bar.createEl('label', { text: t.alignmentSize }).createEl('input', {
      type: 'number', value: '100', attr: { min: '1', max: '400', required: '' },
    });
    const opacity = bar.createEl('label', { text: t.previousOpacity }).createEl('input', {
      type: 'range', value: '35', attr: { min: '0', max: '100' },
    });
    const reset = bar.createEl('button', { text: t.resetPlacement });
    const offset = bar.createSpan();
    const stage = contentEl.createDiv({ cls: 'editable-screenshots-stage', attr: { tabindex: '0', 'data-hover': 'move' } });
    const canvas = stage.createEl('canvas', { attr: { role: 'img', 'aria-label': t.alignmentHint } });
    canvas.width = capture.width;
    canvas.height = capture.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      this.close();
      return;
    }
    const warning = contentEl.createDiv({ cls: 'editable-screenshots-alignment-warning', attr: { role: 'status' } });
    const footer = contentEl.createDiv({ cls: 'editable-screenshots-footer' });
    footer.createSpan({ text: t.alignmentHint });
    const actions = footer.createDiv({ cls: 'editable-screenshots-actions' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const apply = actions.createEl('button', { text: t.applyPlacement, cls: 'mod-cta' });
    const view = fullCrop(capture);
    let bounds = { ...view };
    const redraw = () => {
      apply.disabled = !size.validity.valid;
      if (apply.disabled) return;
      const base = placementBounds(from, capture, placement.value as Placement, size.valueAsNumber);
      bounds = { ...base, x: bounds.x, y: bounds.y };
      const { state, outside, missing } = transferAnnotations(previous.state, from, capture, bounds);
      apply.disabled = missing;
      offset.setText(`Δx ${bounds.x} px · Δy ${bounds.y} px`);
      const items = [...outside].map(([kind, count]) => `${t.outsideKinds[kind]} × ${count}`);
      const message = items.length ? t.outsideCapture(items.join(', '), missing) : '';
      if (warning.textContent !== message) warning.setText(message);
      drawShot(ctx, capture, state, style, {
        view, firstStep: this.firstStep, showHidden: true, textAreas: true, overlay: { image: from, bounds, opacity: opacity.valueAsNumber / 100 },
      });
      if (state.crop) drawCropFrame(ctx, view, state.crop, shotUnit(capture.width), false);
    };
    const restart = () => {
      bounds = { ...view };
      size.value = '100';
      redraw();
    };
    placement.addEventListener('change', restart);
    reset.addEventListener('click', () => {
      placement.value = suggested;
      restart();
    });
    size.addEventListener('input', redraw);
    opacity.addEventListener('input', redraw);
    apply.addEventListener('click', () => {
      this.choice = bounds;
      this.close();
    });
    moveOverlay(stage, canvas, () => bounds, (point) => {
      bounds = { ...bounds, ...point };
      redraw();
    });
    redraw();
    stage.focus();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.choice);
  }
}

/** Drag distances are in display pixels. The offset and arrow keys use pixels of the new capture. */
function moveOverlay(stage: HTMLElement, canvas: HTMLCanvasElement, position: () => Point, move: (point: Point) => void) {
  stage.addEventListener('keydown', (event) => {
    const step = arrowSteps[event.key];
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const { x, y } = position();
    const n = event.shiftKey ? 10 : 1;
    move({ x: x + step[0] * n, y: y + step[1] * n });
  });
  let drag: { id: number; start: Point; origin: Point } | null = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    stage.focus();
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, origin: position() };
  });
  canvas.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    const { start, origin } = drag;
    const rect = canvas.getBoundingClientRect();
    move({
      x: origin.x + Math.round((event.clientX - start.x) * canvas.width / rect.width),
      y: origin.y + Math.round((event.clientY - start.y) * canvas.height / rect.height),
    });
  });
  canvas.addEventListener('pointercancel', (event) => {
    if (drag?.id === event.pointerId) move(drag.origin);
  });
  canvas.addEventListener('lostpointercapture', () => { drag = null; });
}
