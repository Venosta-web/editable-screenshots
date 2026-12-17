import { setIcon } from 'obsidian';
import { captionMarkdown, validCaption, type Caption } from './caption';
import type { Strings } from './i18n';

export interface CaptionDestination {
  note: string;
  prefix(): string | Promise<string>;
}

/** One draft per open editor, independent of Frame selection and image undo history. */
export class InstructionsPanel {
  readonly root: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly preview: HTMLElement;
  private readonly status: HTMLElement;
  private readonly insert: HTMLButtonElement;
  private prefix?: string;
  private request = 0;
  open = false;

  constructor(parent: HTMLElement, private readonly t: Strings, private readonly destination: CaptionDestination | undefined,
    save: (caption: Caption) => void, close: () => void) {
    this.root = parent.createDiv({
      cls: 'editable-screenshots-tool-panel editable-screenshots-instructions',
      attr: { role: 'region', 'aria-label': t.instructions, tabindex: '-1' },
    });
    const header = this.root.createDiv({ cls: 'editable-screenshots-step-header' });
    header.createEl('strong', { text: t.instructions });
    const dismiss = header.createEl('button', { attr: { 'aria-label': t.closeInstructions } });
    setIcon(dismiss, 'x');
    dismiss.addEventListener('click', close);
    if (destination) {
      const note = this.root.createDiv({ cls: 'editable-screenshots-caption-note' });
      setIcon(note.createSpan({ attr: { 'aria-hidden': 'true' } }), 'file-text');
      note.createSpan({ text: destination.note });
    }
    const label = this.root.createEl('label', { text: t.caption });
    this.input = label.createEl('textarea', { attr: { rows: '3', 'aria-label': t.caption, placeholder: t.captionPlaceholder } });
    this.input.disabled = !destination;
    this.input.addEventListener('input', () => this.update());
    this.root.createEl('strong', { text: t.captionPreview });
    this.preview = this.root.createDiv({ cls: 'editable-screenshots-caption-preview' });
    this.status = this.root.createDiv({ cls: 'editable-screenshots-step-hint', attr: { role: 'status' } });
    this.insert = this.root.createEl('button', { text: t.insertCaption, cls: 'mod-cta' });
    this.insert.addEventListener('click', () => {
      if (this.prefix !== undefined) save({ prefix: this.prefix, text: this.input.value });
    });
    this.hide();
  }

  hide(): void {
    this.request++;
    this.open = false;
    this.root.toggleClass('is-open', false);
    this.root.hide();
  }

  async show(): Promise<void> {
    const request = ++this.request;
    this.open = true;
    this.root.toggleClass('is-open', true);
    this.root.toggle(true);
    this.prefix = undefined;
    this.status.setText(this.destination ? this.t.loading : this.t.captionNeedsNote);
    this.update();
    if (!this.destination) {
      this.root.focus();
      return;
    }
    this.input.focus();
    try {
      const prefix = await this.destination.prefix();
      if (request !== this.request) return;
      this.prefix = prefix;
      this.update();
    } catch {
      if (request === this.request) this.status.setText(this.t.captionChanged);
    }
  }

  private update(): void {
    const text = this.input.value;
    const caption = { text, prefix: this.prefix ?? '' };
    const valid = validCaption(caption);
    this.insert.disabled = this.prefix === undefined || !valid;
    this.preview.setText(text.trim() ? captionMarkdown(caption) : this.t.captionEmpty);
    this.preview.toggleClass('is-empty', !text.trim());
    if (this.prefix !== undefined) this.status.setText(text.trim() && !valid ? this.t.captionReserved : this.t.captionHint);
  }
}
