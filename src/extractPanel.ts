import { setIcon } from 'obsidian';
import { captionMarkdown, validCaption, type Caption, type InsertionActions } from './caption';
import { extractedMarkdown, extractFormats } from './extractedMarkdown';
import type { Strings } from './i18n';
import type { Rect } from './marks';
import { languageErrorMessage } from './ocr/indexingRun';

export interface ReviewedSelection {
  area: Rect;
  text: string;
  signal: AbortSignal;
}

export interface ExtractionActions {
  read(area: Rect, preview: HTMLCanvasElement, signal: AbortSignal): Promise<string>;
  label(selection: ReviewedSelection): void;
}

/** A temporary selection and the author's corrections live only while Extract text is open. */
export class ExtractPanel {
  readonly root: HTMLElement;
  private readonly field: HTMLTextAreaElement;
  private readonly source: HTMLElement;
  private readonly preview: HTMLCanvasElement;
  private readonly status: HTMLElement;
  private readonly retry: HTMLButtonElement;
  private readonly copy: HTMLButtonElement;
  private readonly useLabel: HTMLButtonElement;
  private readonly format: HTMLSelectElement;
  private readonly details: HTMLElement;
  private readonly languageLabel: HTMLElement;
  private readonly language: HTMLSelectElement;
  private readonly markdown: HTMLElement;
  private readonly insert: HTMLButtonElement;
  private prefix?: string | null;
  private resolving = false;
  private insertion?: Caption;
  private request?: AbortController;
  private stale = false;
  area?: Rect;

  constructor(parent: HTMLElement, private readonly t: Strings, private readonly extraction: ExtractionActions,
    private readonly actions: InsertionActions, close: () => void) {
    this.root = parent.createDiv({
      cls: 'editable-screenshots-tool-panel editable-screenshots-extract',
      attr: { role: 'region', 'aria-label': t.extractText },
    });
    const header = this.root.createDiv({ cls: 'editable-screenshots-step-header' });
    header.createEl('strong', { text: t.extractText });
    const dismiss = header.createEl('button', { attr: { 'aria-label': t.extractClose } });
    setIcon(dismiss, 'x');
    dismiss.addEventListener('click', close);
    this.status = this.root.createDiv({ cls: 'editable-screenshots-extract-status', attr: { role: 'status' } });
    const source = this.source = this.root.createDiv({ cls: 'editable-screenshots-extract-source', attr: { tabindex: '0' } });
    this.preview = source.createEl('canvas', { attr: { role: 'img', 'aria-label': t.extractSelection } });
    const label = this.root.createEl('label', { text: t.extractResult });
    this.field = label.createEl('textarea', {
      attr: { rows: '8', 'aria-label': t.extractResult, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' },
    });
    this.field.addEventListener('input', () => {
      this.retry.hide();
      this.update();
      if (this.status.textContent !== t.extractReview) this.status.setText(t.extractReview);
    });
    const row = this.root.createDiv({ cls: 'editable-screenshots-actions' });
    this.retry = row.createEl('button', { text: t.extractRetry });
    this.retry.addEventListener('click', () => { if (this.area) void this.select(this.area); });
    this.copy = row.createEl('button', { text: t.extractCopy, cls: 'mod-cta' });
    this.copy.addEventListener('click', () => void this.copyText());
    this.useLabel = row.createEl('button', { text: t.extractUseLabel });
    this.useLabel.addEventListener('click', () => {
      const { area, request } = this;
      const text = this.field.value;
      if (!area || !request || this.field.disabled || !text.trim()) return;
      this.extraction.label({ area, text, signal: request.signal });
    });
    this.format = row.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.extractInsertAs } });
    this.format.createEl('option', { value: 'none', text: t.extractInsertAs });
    for (const value of extractFormats) this.format.createEl('option', { value, text: t.extractFormats[value] });
    this.format.toggle(!!this.actions.destination);
    this.format.addEventListener('change', () => void this.chooseFormat());
    this.details = this.root.createDiv({ cls: 'editable-screenshots-extract-insert' });
    this.languageLabel = this.details.createEl('label', { text: t.extractLanguage });
    this.language = this.languageLabel.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.extractLanguage } });
    this.language.createEl('option', { value: 'none', text: t.extractPlain });
    for (const [value, text] of Object.entries(t.extractLanguages)) this.language.createEl('option', { value, text });
    this.language.addEventListener('change', () => this.update());
    const note = this.details.createDiv({ cls: 'editable-screenshots-caption-note' });
    setIcon(note.createSpan({ attr: { 'aria-hidden': 'true' } }), 'file-text');
    note.createSpan({ text: this.actions.destination?.note });
    this.details.createEl('strong', { text: t.captionPreview });
    this.markdown = this.details.createDiv({
      cls: 'editable-screenshots-caption-preview editable-screenshots-extract-markdown',
      attr: { tabindex: '0', role: 'region', 'aria-label': t.captionPreview },
    });
    this.insert = this.details.createEl('button', { text: t.extractInsert, cls: 'mod-cta' });
    this.insert.addEventListener('click', () => {
      if (this.insertion) this.actions.save(this.insertion);
    });
    if (!this.actions.destination) this.root.createDiv({ cls: 'editable-screenshots-device-hint', text: t.captionNeedsNote });
    this.root.createDiv({ cls: 'editable-screenshots-device-hint', text: t.extractPrivacy });
    this.toggle(false);
  }

  toggle(open: boolean): void {
    this.reset();
    this.root.toggleClass('is-open', open);
    this.root.parentElement?.toggleClass('is-extract-open', open);
    this.root.toggle(open);
  }

  focus(): void {
    this.field.focus();
  }

  sourceChanged(): void {
    this.stale = true;
    this.reset();
  }

  reset(): void {
    this.request?.abort();
    this.request = undefined;
    this.area = undefined;
    this.preview.width = 0;
    this.preview.height = 0;
    this.source.hide();
    this.field.value = '';
    this.field.rows = 8;
    this.field.disabled = true;
    this.format.value = 'none';
    this.language.value = 'none';
    this.prefix = undefined;
    this.resolving = false;
    this.update();
    this.retry.hide();
    this.status.setText(this.stale ? this.t.extractChanged : this.t.extractHint);
  }

  async select(area: Rect): Promise<void> {
    this.reset();
    if (this.stale) return;
    this.area = area;
    const request = new AbortController();
    this.request = request;
    this.status.setText(this.t.extractReading);
    try {
      const reading = this.extraction.read(area, this.preview, request.signal);
      // The selection is drawn before the text is read, so the source can show while recognition runs.
      this.source.toggle(this.preview.width > 0);
      const text = await reading;
      if (request.signal.aborted) return;
      this.field.value = text;
      this.field.disabled = false;
      this.field.setSelectionRange(0, 0);
      const empty = !text.trim();
      this.update();
      this.retry.toggle(empty);
      this.status.setText(empty ? this.t.extractEmpty : this.t.extractReview);
      this.field.focus();
    } catch (error) {
      if (request.signal.aborted) return;
      this.status.setText(languageErrorMessage(this.t, error) ?? this.t.extractFailed);
      this.retry.toggle(true);
    }
  }

  private async chooseFormat(): Promise<void> {
    const { destination } = this.actions;
    const request = this.request;
    this.field.rows = this.format.value === 'none' ? 8 : 4;
    this.update();
    if (!destination || !request || this.format.value === 'none' || this.resolving) return;
    if (typeof this.prefix !== 'string') {
      this.resolving = true;
      try {
        const prefix = await destination.prefix();
        if (request.signal.aborted) return;
        this.prefix = prefix;
      } catch {
        if (request.signal.aborted) return;
        this.prefix = null;
      }
      this.resolving = false;
      this.update();
    }
    this.details.scrollIntoView({ block: 'nearest' });
  }

  private update(): void {
    const { t } = this;
    const format = extractFormats.find((value) => value === this.format.value);
    const empty = this.field.disabled || !this.field.value.trim();
    this.copy.disabled = empty;
    this.useLabel.disabled = empty;
    this.copy.toggleClass('mod-cta', !format);
    this.format.disabled = this.field.disabled;
    this.details.toggle(!!format);
    this.languageLabel.toggle(format === 'block');
    this.insertion = undefined;
    let preview = '';
    if (format && !empty) {
      if (typeof this.prefix === 'string') {
        const language = this.language.value === 'none' ? '' : this.language.value;
        const text = extractedMarkdown(this.field.value, format, language);
        const caption = { prefix: this.prefix, text };
        if (validCaption(caption)) this.insertion = caption;
        preview = this.insertion ? captionMarkdown(caption) : t.captionReserved;
      } else {
        preview = this.prefix === null ? t.captionChanged : t.loading;
      }
    }
    this.markdown.setText(preview);
    this.markdown.toggleClass('is-empty', !this.insertion);
    this.insert.disabled = !this.insertion;
  }

  private async copyText(): Promise<void> {
    const request = this.request;
    const text = this.field.value;
    if (!request || this.field.disabled || !text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      if (!request.signal.aborted && text === this.field.value) this.status.setText(this.t.extractCopied);
    } catch {
      if (!request.signal.aborted) this.status.setText(this.t.extractCopyFailed);
    }
  }
}
