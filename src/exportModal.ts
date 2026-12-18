import { Modal, Notice, setIcon, type App } from 'obsidian';
import { exportFolder, exportName, fileError, IncompleteExport, type ExportFormat } from './exportFolder';
import { reviewExport, type ReviewSource } from './exportReview';
import { reviewPanel } from './exportReviewView';
import type { Strings } from './i18n';
import type { prepareGuide, ReviewPosition } from './portableExport';
import { IncompleteSequence, inspectSequences, type SequenceMode, type SequenceSource } from './sequenceExport';

export interface ExportOptions {
  format: ExportFormat;
  layout: SequenceMode;
}

interface ExportHost extends SequenceSource, ReviewSource {
  resume?: ExportOptions;
  mode: SequenceMode;
  guide(): Promise<ReturnType<typeof prepareGuide>>;
  returnToGuide(position: ReviewPosition | undefined, options: ExportOptions): void;
  closed(): void;
}

function failure(t: Strings, error: unknown, fallback: string): string {
  if (!(error instanceof IncompleteSequence)) return fallback;
  return error.expected !== undefined && error.found !== undefined
    ? t.exportFrameCount(error.path, error.expected, error.found)
    : t.exportFrameFailed(error.path, error.frame);
}

// Use the picker in the window that received the click, including a detached Obsidian window.
type PickerWindow = Window & {
  showDirectoryPicker?(options: { mode: 'readwrite' }): Promise<FileSystemDirectoryHandle>;
};

function exportOption<T extends string>(parent: HTMLElement, title: string, choices: Record<T, string>, initial: T,
  change: (value: T) => void): HTMLSelectElement {
  const label = parent.createEl('label', { cls: 'editable-screenshots-export-mode', text: title });
  const select = label.createEl('select', { cls: 'dropdown', attr: { 'aria-label': title } });
  for (const value of Object.keys(choices) as T[]) select.createEl('option', { text: choices[value], value });
  select.value = initial;
  select.addEventListener('change', () => {
    if (!select.disabled) change(select.value as T);
  });
  return select;
}

export class ExportModal extends Modal {
  private readonly controller = new AbortController();
  private reviewing?: AbortController;

  constructor(app: App, private readonly t: Strings, private readonly host: ExportHost) {
    super(app);
  }

  override onOpen(): void {
    this.titleEl.setText(this.host.mode === 'stills' ? this.t.exportPrint : this.t.exportDocumentation);
    this.modalEl.addClass('editable-screenshots-export');
    this.contentEl.createDiv({ text: this.t.loading, attr: { role: 'status' } });
    void this.prepare();
  }

  private async prepare(): Promise<void> {
    const { contentEl: root, t } = this;
    const { signal } = this.controller;
    let guide, sequences;
    try {
      guide = await this.host.guide();
      sequences = await inspectSequences(guide().images, this.host, signal);
    } catch (error) {
      if (signal.aborted) return;
      root.empty();
      root.createEl('p', { text: failure(t, error, t.exportReadFailed), attr: { role: 'alert' } });
      root.createDiv({ cls: 'modal-button-container' }).createEl('button', { text: t.cancel })
        .addEventListener('click', () => this.close());
      return;
    }
    if (signal.aborted) return;
    root.empty();
    const contentEl = root.createDiv();
    let plan = guide(this.host.resume?.layout ?? this.host.mode, sequences);
    contentEl.createEl('p', { text: t.exportDestination });
    let format: ExportFormat = this.host.resume?.format ?? 'folder';
    const formatPicker = exportOption<ExportFormat>(contentEl, t.exportFormat, t.exportFormats, format, value => {
      format = value;
      status.empty();
      refreshDestination();
    });
    let picker: HTMLSelectElement | undefined;
    let help: HTMLElement | undefined;
    if (sequences.size) {
      picker = exportOption<SequenceMode>(contentEl, t.exportLayout, t.exportModes, plan.mode, mode => {
        plan = guide(mode, sequences);
        status.empty();
        refresh();
      });
      help = contentEl.createEl('p', { cls: 'setting-item-description' });
    }
    const files = contentEl.createDiv({ cls: 'editable-screenshots-export-files' });
    const row = (parent: HTMLElement, icon: string, text: string) => {
      const line = parent.createDiv();
      setIcon(line.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
      line.createSpan({ text });
    };
    const destination = files.createDiv();
    const icon = destination.createSpan({ attr: { 'aria-hidden': 'true' } });
    const label = destination.createSpan();
    const refreshDestination = () => {
      setIcon(icon, format === 'zip' ? 'file-archive' : 'folder');
      label.setText(exportName(plan.folder, format) + (format === 'folder' ? '/' : ''));
    };
    refreshDestination();
    row(files, 'file-text', plan.folder + '.md');
    const details = files.createEl('details');
    let count = 0;
    const refresh = () => {
      help?.setText(t.exportModeHelp[plan.mode]);
      const names = plan.images.flatMap(image => image.names);
      count = names.length;
      details.empty();
      details.createEl('summary', { text: t.exportImages(count) });
      for (const name of names) row(details, 'image', name);
    };
    refresh();
    contentEl.createEl('p', { cls: 'setting-item-description', text: t.exportScope });
    for (const [source, { missing }] of sequences) {
      if (missing.length) contentEl.createDiv({
        cls: 'editable-screenshots-export-warnings', text: t.exportMissingOriginals(source, missing.join(', ')),
      });
    }
    if (plan.missing.length || plan.excluded.length) {
      const warnings = contentEl.createDiv({ cls: 'editable-screenshots-export-warnings' });
      for (const [title, paths] of [[t.exportMissing, plan.missing], [t.exportExcluded, plan.excluded]] as const) {
        if (!paths.length) continue;
        warnings.createEl('strong', { text: title });
        const list = warnings.createEl('ul');
        for (const path of paths) list.createEl('li', { text: path });
      }
      warnings.createDiv({ text: t.exportPlaceholders });
    }
    const review = root.createDiv({ cls: 'editable-screenshots-export-review' });
    review.toggle(false);
    const status = root.createDiv({ attr: { role: 'status' } });
    const actions = root.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const inspect = actions.createEl('button', { text: t.exportReview });
    const choose = actions.createEl('button', { cls: 'mod-cta', text: t.exportChoose });
    const win: PickerWindow | null = contentEl.ownerDocument.defaultView;
    const go = (position?: ReviewPosition) => {
      this.close();
      this.host.returnToGuide(position, { format, layout: plan.mode });
    };
    const title = this.titleEl.textContent;
    const toggleReview = async () => {
      const opening = !this.reviewing;
      contentEl.toggle(!opening);
      review.toggle(opening);
      review.empty();
      this.titleEl.setText(opening ? t.exportReview : title);
      inspect.setText(opening ? t.exportOptions : t.exportReview);
      status.setText(win?.showDirectoryPicker ? '' : t.exportPickerUnavailable);
      root.scrollTop = 0;
      if (!opening) {
        this.reviewing?.abort();
        this.reviewing = undefined;
        choose.disabled = !win?.showDirectoryPicker;
        return;
      }
      this.reviewing = new AbortController();
      const scan = this.reviewing.signal;
      choose.disabled = true;
      const options = sequences.size ? `${t.exportFormats[format]} · ${t.exportModes[plan.mode]}` : t.exportFormats[format];
      const panel = reviewPanel(review, t, go, title ?? t.exportDocumentation, options);
      try {
        const report = await reviewExport(plan, this.host, scan);
        if (!scan.aborted) panel.show(report);
      } catch {
        if (!scan.aborted) panel.failed();
      } finally {
        if (!scan.aborted) choose.disabled = !win?.showDirectoryPicker;
      }
    };
    inspect.addEventListener('click', () => void toggleReview());
    if (this.host.resume) void toggleReview();
    if (!win?.showDirectoryPicker) {
      status.setText(t.exportPickerUnavailable);
      choose.disabled = true;
      formatPicker.disabled = true;
      if (picker) picker.disabled = true;
      return;
    }
    const pick = win.showDirectoryPicker.bind(win);
    const setBusy = (busy: boolean) => {
      choose.disabled = busy;
      inspect.disabled = busy;
      review.inert = busy;
      formatPicker.disabled = busy;
      if (picker) picker.disabled = busy;
    };
    const run = async () => {
      setBusy(true);
      status.empty();
      let writing = false;
      try {
        const parent = await pick({ mode: 'readwrite' });
        if (signal.aborted) return;
        writing = true;
        const name = await exportFolder(parent, plan, (path) => this.host.read(path), signal, (file, done) => {
          status.setText(t.exportProgress(file, done + 1, count + 1));
        }, format);
        new Notice(t.exportComplete(parent.name, name + (format === 'folder' ? '/' : '')));
        this.close();
      } catch (error) {
        if (error instanceof IncompleteExport) {
          status.empty();
          new Notice(t.exportIncomplete(error.destination));
        } else if (!signal.aborted && (writing || !fileError(error, 'AbortError'))) {
          status.setText(failure(t, error, t.exportFailed));
        }
        setBusy(false);
      }
    };
    choose.addEventListener('click', () => void run());
    if (!this.host.resume) choose.focus();
  }

  override onClose(): void {
    this.reviewing?.abort();
    this.controller.abort();
    this.contentEl.empty();
    this.host.closed();
  }
}
