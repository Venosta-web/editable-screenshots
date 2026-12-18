import { Modal, type App } from 'obsidian';
import { drawLabel, labelSize } from './drawLabel';
import type { ReviewedSelection } from './extractPanel';
import type { Strings } from './i18n';
import { isMod } from './keys';
import { besideSource } from './magnifier';
import type { Point, Rect } from './marks';
import { labelBox, labelStyles, labelTarget, type LabelContent, type LabelStyle, type TextLabel } from './textLabel';

export interface LabelSource {
  at?: Point;
  previous?: TextLabel;
  extracted?: ReviewedSelection;
}

interface Placement extends LabelSource {
  crop: Rect;
  view: Rect;
  unit: number;
  font: string;
}

/** Leave typing, paste and Undo to the native textarea. Only Apply changes the Screenshot. */
export class LabelModal extends Modal {
  private choice?: TextLabel;
  private readonly discard = () => this.close();

  constructor(app: App, private readonly t: Strings, private readonly placement: Placement,
    private readonly done: (label?: TextLabel) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t } = this;
    const { previous, crop, view, unit, font, at, extracted } = this.placement;
    extracted?.signal.addEventListener('abort', this.discard, { once: true });
    this.modalEl.addClass('editable-screenshots-label');
    this.titleEl.setText(previous ? t.editLabel : t.addLabel);
    const field = contentEl.createEl('label', { text: t.labelText });
    const input = field.createEl('textarea', { attr: { rows: '4' } });
    input.value = previous?.text ?? extracted?.text ?? '';
    const group = contentEl.createDiv({
      cls: 'editable-screenshots-label-styles', attr: { role: 'group', 'aria-label': t.labelStyle },
    });
    const buttons = new Map<LabelStyle, HTMLButtonElement>();
    let style: LabelStyle = previous?.style ?? 'plain';
    const options = contentEl.createDiv({ cls: 'editable-screenshots-label-options' });
    const check = (name: string, checked: boolean) => {
      const label = options.createEl('label');
      const box = label.createEl('input', { type: 'checkbox' });
      label.createSpan({ text: name });
      box.checked = checked;
      return box;
    };
    const background = check(t.labelBackground, previous?.background ?? true);
    const mono = check(t.labelMono, previous?.monospace ?? false);
    const line = check(t.labelLine, !!previous?.target);
    const preview = contentEl.createDiv({ cls: 'editable-screenshots-label-preview' });
    const canvas = preview.createEl('canvas', { attr: { role: 'img', 'aria-label': t.labelPreview } });
    const ctx = canvas.getContext('2d');
    const hint = contentEl.createDiv({ cls: 'editable-screenshots-label-hint', text: t.labelLineHint });
    const actions = contentEl.createDiv({ cls: 'editable-screenshots-actions' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const apply = actions.createEl('button', { text: t.apply, cls: 'mod-cta' });
    const content = (): LabelContent => ({
      text: input.value, style, background: background.checked, monospace: mono.checked,
    });
    const update = () => {
      for (const [name, button] of buttons) button.setAttribute('aria-pressed', String(name === style));
      input.toggleClass('is-monospace', mono.checked);
      input.spellcheck = style !== 'code' && style !== 'shortcut';
      hint.toggle(line.checked);
      apply.disabled = !input.value.trim() || !ctx;
      if (!ctx) return;
      const sample = content();
      if (!sample.text.trim()) sample.text = t.labelStyles[style];
      const { width, height } = labelSize(ctx, sample, font);
      const extra = line.checked ? 56 : 0;
      const scale = Math.min(2, 840 / (width + extra + 8), 224 / (height + 8));
      canvas.width = Math.ceil((width + extra + 8) * scale);
      canvas.height = Math.ceil((height + 8) * scale);
      canvas.setCssStyles({ width: `${canvas.width / 2}px` });
      ctx.scale(scale, scale);
      const target = line.checked ? { x: width + 52, y: height } : null;
      drawLabel(ctx, { type: 'label', ...sample, x: 4, y: 4, w: width, h: height, target }, font);
    };
    for (const name of labelStyles) {
      const button = group.createEl('button', { text: t.labelStyles[name] });
      buttons.set(name, button);
      button.addEventListener('click', () => {
        if (style === name) return;
        style = name;
        mono.checked = name === 'code' || name === 'shortcut';
        update();
      });
    }
    contentEl.addEventListener('input', update);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' || event.key === 'Tab' || event.isComposing) return;
      event.stopPropagation();
      if (isMod(event) && event.key === 'Enter') {
        event.preventDefault();
        apply.click();
      }
    });
    apply.addEventListener('click', () => {
      if (!ctx || !input.value.trim()) return;
      const draft = content();
      const size = labelSize(ctx, draft, font);
      let box: Rect;
      if (previous && previous.text === draft.text && previous.style === style && previous.monospace === draft.monospace) {
        const { x, y, w, h } = previous;
        box = { x, y, w, h };
      } else {
        const scale = previous ? previous.h / labelSize(ctx, previous, font).height : unit;
        box = labelBox(size, scale, view, previous ?? at);
        const area = extracted?.area;
        if (area && (area.w < view.w || area.h < view.h)) Object.assign(box, besideSource(box, area, view, crop));
      }
      const target = line.checked ? previous?.target ?? labelTarget(box, crop, extracted?.area) : null;
      this.choice = { type: 'label', ...box, ...draft, target };
      this.close();
    });
    update();
    input.focus();
  }

  override onClose(): void {
    // Applying a label changes the pixels and invalidates the extraction itself.
    const signal = this.placement.extracted?.signal;
    signal?.removeEventListener('abort', this.discard);
    this.contentEl.empty();
    this.done(signal?.aborted ? undefined : this.choice);
  }
}
