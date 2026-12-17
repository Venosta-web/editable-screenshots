import { Modal, type App } from 'obsidian';
import type { Strings } from './i18n';
import { fitsCanvas, sides, validMargins, type Margins } from './margins';
import { canvasOf, type Annotations } from './marks';
import { drawShot, type MarkStyle } from './render';

/** Preview a single Frame without changing the session until Apply. Null removes the margins. */
export class MarginModal extends Modal {
  private choice?: Margins | null;

  constructor(app: App, private readonly t: Strings, private readonly state: Annotations,
    private readonly image: ImageBitmap, private readonly style: MarkStyle, private readonly firstStep: number,
    private readonly type: string, private readonly done: (value?: Margins | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t, state, image } = this;
    this.modalEl.addClass('editable-screenshots-margins');
    this.titleEl.setText(t.canvasMargins);
    const preview = contentEl.createDiv({ cls: 'editable-screenshots-margin-preview' });
    const canvas = preview.createEl('canvas', { attr: { 'aria-hidden': 'true' } });
    const size = contentEl.createDiv({ cls: 'editable-screenshots-margin-size', attr: { role: 'status' } });
    const fields = contentEl.createDiv({ cls: 'editable-screenshots-margin-fields' });
    const inputs = new Map<(typeof sides)[number], HTMLInputElement>();
    for (const side of sides) {
      const label = fields.createEl('label', { text: t.marginSide[side] });
      const input = label.createEl('input', {
        type: 'number', value: String(state.margins?.[side] ?? 0), attr: { min: '0', step: '1', required: '' },
      });
      inputs.set(side, input);
    }
    const colours = contentEl.createDiv({ cls: 'editable-screenshots-margin-colours' });
    const fill = colours.createEl('label', { text: t.marginColour }).createEl('input', {
      type: 'color', value: state.margins?.fill ?? '#ffffff',
    });
    const label = colours.createEl('label');
    const transparent = label.createEl('input', { type: 'checkbox' });
    label.createSpan({ text: t.transparent });
    transparent.disabled = this.type === 'image/jpeg';
    transparent.checked = !transparent.disabled && state.margins?.fill === null;
    if (transparent.disabled) contentEl.createDiv({ cls: 'editable-screenshots-margin-note', text: t.jpegMargins });
    const error = contentEl.createDiv({ attr: { role: 'alert' } });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-actions' });
    const reset = actions.createEl('button', { text: t.clearMargins });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const apply = actions.createEl('button', { text: t.apply, cls: 'mod-cta' });
    const update = () => {
      fill.disabled = transparent.checked;
      const margins = { top: 0, right: 0, bottom: 0, left: 0, fill: transparent.checked ? null : fill.value };
      for (const [side, input] of inputs) margins[side] = input.valueAsNumber;
      const cleared = sides.every((side) => margins[side] === 0);
      reset.disabled = cleared;
      const draft = { ...state, margins: cleared ? undefined : margins };
      const view = canvasOf(draft, image);
      const message = !validMargins(margins) ? t.marginInvalid : !fitsCanvas(view, this.type) ? t.canvasTooLarge : '';
      error.setText(message);
      apply.disabled = !!message;
      if (message) return;
      size.setText(t.canvasSize(view.w, view.h));
      // Only allocate a thumbnail even when the author is typing a large number.
      const scale = Math.min(900 / view.w, 400 / view.h, 1);
      canvas.width = Math.max(1, Math.round(view.w * scale));
      canvas.height = Math.max(1, Math.round(view.h * scale));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(canvas.width / view.w, canvas.height / view.h);
        drawShot(ctx, image, draft, this.style, { view, firstStep: this.firstStep });
      }
      return draft.margins ?? null;
    };
    contentEl.addEventListener('input', update);
    reset.addEventListener('click', () => {
      for (const input of inputs.values()) input.value = '0';
      update();
    });
    apply.addEventListener('click', () => {
      this.choice = update();
      if (this.choice !== undefined) this.close();
    });
    fields.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        apply.click();
      }
    });
    update();
    const top = inputs.get('top')!;
    top.focus();
    top.select();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.choice);
  }
}
