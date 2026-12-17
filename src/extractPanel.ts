import { setIcon } from 'obsidian';
import type { Strings } from './i18n';
import type { Rect } from './marks';
import { languageErrorMessage } from './ocr/indexingRun';

export type ReadSelection = (area: Rect, preview: HTMLCanvasElement, signal: AbortSignal) => Promise<string>;

/** A temporary selection and the author's corrections live only while Extract text is open. */
export class ExtractPanel {
  readonly root: HTMLElement;
  private readonly field: HTMLTextAreaElement;
  private readonly preview: HTMLCanvasElement;
  private readonly status: HTMLElement;
  private readonly retry: HTMLButtonElement;
  private readonly copy: HTMLButtonElement;
  private request?: AbortController;
  private stale = false;
  area?: Rect;

  constructor(parent: HTMLElement, private readonly t: Strings, private readonly read: ReadSelection, close: () => void) {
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
    const source = this.root.createDiv({ cls: 'editable-screenshots-extract-source', attr: { tabindex: '0' } });
    this.preview = source.createEl('canvas', { attr: { role: 'img', 'aria-label': t.extractSelection } });
    const label = this.root.createEl('label', { text: t.extractResult });
    this.field = label.createEl('textarea', {
      attr: { rows: '8', 'aria-label': t.extractResult, spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' },
    });
    this.field.addEventListener('input', () => {
      this.retry.hide();
      this.copy.disabled = !this.field.value.trim();
      if (this.status.textContent !== t.extractReview) this.status.setText(t.extractReview);
    });
    const actions = this.root.createDiv({ cls: 'editable-screenshots-actions' });
    this.retry = actions.createEl('button', { text: t.extractRetry });
    this.retry.addEventListener('click', () => { if (this.area) void this.select(this.area); });
    this.copy = actions.createEl('button', { text: t.extractCopy, cls: 'mod-cta' });
    this.copy.addEventListener('click', () => void this.copyText());
    this.root.createDiv({ cls: 'editable-screenshots-device-hint', text: t.extractPrivacy });
    this.toggle(false);
  }

  toggle(open: boolean): void {
    this.reset();
    this.root.toggleClass('is-open', open);
    this.root.toggle(open);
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
    this.field.value = '';
    this.field.disabled = true;
    this.copy.disabled = true;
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
      const text = await this.read(area, this.preview, request.signal);
      if (request.signal.aborted) return;
      this.field.value = text;
      this.field.disabled = false;
      this.field.setSelectionRange(0, 0);
      const empty = !text.trim();
      this.copy.disabled = empty;
      this.retry.toggle(empty);
      this.status.setText(empty ? this.t.extractEmpty : this.t.extractReview);
      this.field.focus();
    } catch (error) {
      if (request.signal.aborted) return;
      this.status.setText(languageErrorMessage(this.t, error) ?? this.t.extractFailed);
      this.retry.toggle(true);
    }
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
