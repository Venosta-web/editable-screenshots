import { Modal, type App } from 'obsidian';
import type { Strings } from './i18n';
import { keepInside, magnifierBox, maxZoom, minZoom, type Magnifier } from './magnifier';
import { placeInMargin } from './margins';
import { canvasOf, cropOf, type Annotations } from './marks';
import { drawPreview, type MarkStyle } from './render';

/** Preview the same masked image that will be saved. Applying all three settings takes one Undo. */
export class MagnifierModal extends Modal {
  private choice?: Magnifier;

  constructor(app: App, private readonly t: Strings, private readonly mark: Magnifier,
    private readonly state: Annotations, private readonly image: ImageBitmap, private readonly style: MarkStyle,
    private readonly firstStep: number, private readonly done: (value?: Magnifier) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t, state, image, mark } = this;
    this.modalEl.addClass('editable-screenshots-magnifier');
    this.titleEl.setText(t.editMagnifier);
    const preview = contentEl.createDiv({ cls: 'editable-screenshots-margin-preview' });
    const canvas = preview.createEl('canvas', { attr: { role: 'img', 'aria-label': t.magnifierPreview } });
    const scale = contentEl.createEl('label', { text: t.magnifierZoom, cls: 'editable-screenshots-zoom' });
    const zoom = scale.createEl('input', { type: 'range',
      attr: { min: String(minZoom), max: String(maxZoom), step: '0.5' } });
    zoom.value = String(mark.zoom);
    const value = scale.createSpan();
    const options = contentEl.createDiv({ cls: 'editable-screenshots-margin-colours' });
    const border = options.createEl('label', { text: t.magnifierBorder });
    const colour = border.createEl('input', { type: 'color', value: mark.colour });
    const label = options.createEl('label');
    const line = label.createEl('input', { type: 'checkbox' });
    line.checked = mark.line;
    label.createSpan({ text: t.labelLine });
    const view = canvasOf(state, image);
    const current = () => {
      const next = { ...mark, zoom: Number(zoom.value), colour: colour.value, line: line.checked };
      if (next.zoom !== mark.zoom) {
        Object.assign(next, keepInside(magnifierBox(next), view));
        if (state.margins) placeInMargin(next, cropOf(state, image));
      }
      return next;
    };
    const update = () => {
      const next = current();
      const ratio = next.zoom.toLocaleString() + '×';
      value.setText(ratio);
      zoom.setAttribute('aria-valuetext', ratio);
      const marks = state.marks.map((item) => item === mark ? next : item);
      drawPreview(canvas, image, { ...state, marks }, this.style, this.firstStep);
    };
    contentEl.addEventListener('input', update);
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-actions' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const apply = actions.createEl('button', { text: t.apply, cls: 'mod-cta' });
    apply.addEventListener('click', () => {
      this.choice = current();
      this.close();
    });
    zoom.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        apply.click();
      }
    });
    update();
    zoom.focus();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.choice);
  }
}
