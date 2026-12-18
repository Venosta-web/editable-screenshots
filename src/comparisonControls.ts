import { Modal, Notice, type App } from 'obsidian';
import { captionLimit, pair, type Comparison } from './comparison';
import type { EditSession } from './editSession';
import type { Strings } from './i18n';
import { drawComparison, type MarkStyle } from './render';

/** The two thumbnails select the view. Its caption follows the same Undo history as its marks. */
export class ComparisonControls {
  private readonly label: HTMLElement;
  private readonly source?: HTMLElement;
  private readonly caption: HTMLInputElement;
  private readonly layout: HTMLSelectElement;
  private preview?: Modal;

  constructor(parent: HTMLElement, private readonly session: EditSession, private readonly t: Strings,
    changed: () => void, private readonly app: App, private readonly style: () => MarkStyle,
    private readonly sources?: readonly string[]) {
    const caption = parent.createEl('label', { cls: 'es-comparison-caption' });
    const header = caption.createSpan({ cls: 'es-comparison-label' });
    this.label = header.createSpan();
    if (sources) this.source = header.createSpan({ cls: 'es-comparison-source-name' });
    this.caption = caption.createEl('input', { type: 'text' });
    this.caption.maxLength = captionLimit;
    this.caption.addEventListener('input', () => {
      session.setCaption(this.caption.value);
      changed();
    });
    this.layout = parent.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.comparisonLayout } });
    for (const [value, text] of Object.entries(t.comparisonLayouts)) this.layout.createEl('option', { value, text });
    this.layout.addEventListener('change', () => {
      session.setLayout(this.layout.value as Comparison['layout']);
      changed();
    });
  }

  showPreview(): void {
    const { app, t, session, style } = this;
    const modal = new Modal(app);
    modal.modalEl.addClass('es-comparison-preview');
    modal.setTitle(t.comparisonPreview);
    const area = modal.contentEl.createDiv({ cls: 'es-comparison-scroll' });
    const zoom = area.createEl('button', { attr: { 'aria-label': t.comparisonPreview, 'aria-pressed': 'false' } });
    const canvas = zoom.createEl('canvas');
    const views = pair(session.frames.map(({ shot, state }, i) => ({ image: shot.image, state, firstStep: session.firstStep(i) })));
    try {
      drawComparison(canvas, views, session.comparison!, style());
    } catch {
      new Notice(t.canvasTooLarge);
      return;
    }
    zoom.addEventListener('click', () => {
      const actual = zoom.classList.toggle('is-actual');
      zoom.setAttribute('aria-pressed', String(actual));
    });
    modal.contentEl.createDiv({ cls: 'setting-item-description', text: t.comparisonSize(canvas.width, canvas.height) });
    modal.onClose = () => {
      canvas.width = canvas.height = 0;
      this.preview = undefined;
    };
    this.preview = modal;
    modal.open();
  }

  update(): void {
    const { current, comparison } = this.session;
    if (!comparison) return;
    this.label.setText(`${this.t.comparisonSide(current + 1)} · ${this.t.caption}`);
    if (this.source) {
      const name = this.sources?.[current] ?? '';
      this.source.setText(name);
      this.source.title = name;
    }
    if (this.caption.value !== comparison.captions[current]) this.caption.value = comparison.captions[current]!;
    this.layout.value = comparison.layout;
  }

  close(): void { this.preview?.close(); }
}
