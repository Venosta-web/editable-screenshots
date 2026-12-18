import { Modal, Notice, setIcon, type App } from 'obsidian';
import { exportFolder, fileError, IncompleteExport } from './exportFolder';
import { reviewExport, type ReviewSource } from './exportReview';
import { reviewPanel } from './exportReviewView';
import type { Strings } from './i18n';
import type { prepareGuide, ReviewPosition } from './portableExport';
import { IncompleteSequence, inspectSequences, type SequenceMode, type SequenceSource } from './sequenceExport';

interface ExportHost extends SequenceSource, ReviewSource {
  mode: SequenceMode;
  guide(): Promise<ReturnType<typeof prepareGuide>>;
  returnToGuide(position?: ReviewPosition): void;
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
    let plan = guide(this.host.mode, sequences);
    contentEl.createEl('p', { text: t.exportDestination });
    const modes: SequenceMode[] = ['animated', 'stills', 'sheet'];
    let picker: HTMLSelectElement | undefined;
    let help: HTMLElement | undefined;
    if (sequences.size) {
      const label = contentEl.createEl('label', { cls: 'editable-screenshots-export-mode', text: t.exportLayout });
      picker = label.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.exportLayout } });
      for (const mode of modes) picker.createEl('option', { text: t.exportModes[mode] });
      picker.selectedIndex = modes.indexOf(plan.mode);
      help = contentEl.createEl('p', { cls: 'setting-item-description' });
    }
    const files = contentEl.createDiv({ cls: 'editable-screenshots-export-files' });
    const row = (parent: HTMLElement, icon: string, text: string) => {
      const line = parent.createDiv();
      setIcon(line.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
      line.createSpan({ text });
    };
    row(files, 'folder', plan.folder + '/');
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
    picker?.addEventListener('change', () => {
      if (picker.disabled) return;
      plan = guide(modes[picker.selectedIndex], sequences);
      status.empty();
      refresh();
    });
    const actions = root.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const inspect = actions.createEl('button', { text: t.exportReview });
    const choose = actions.createEl('button', { cls: 'mod-cta', text: t.exportChoose });
    const win: PickerWindow | null = contentEl.ownerDocument.defaultView;
    const go = (position?: ReviewPosition) => {
      this.close();
      this.host.returnToGuide(position);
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
      const panel = reviewPanel(review, t, go);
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
    if (!win?.showDirectoryPicker) {
      status.setText(t.exportPickerUnavailable);
      choose.disabled = true;
      if (picker) picker.disabled = true;
      return;
    }
    const pick = win.showDirectoryPicker.bind(win);
    const run = async () => {
      choose.disabled = true;
      inspect.disabled = true;
      review.inert = true;
      status.empty();
      if (picker) picker.disabled = true;
      try {
        const parent = await pick({ mode: 'readwrite' });
        if (signal.aborted) return;
        const name = await exportFolder(parent, plan, (path) => this.host.read(path), signal, (file, done) => {
          status.setText(t.exportProgress(file, done + 1, count + 1));
        });
        new Notice(t.exportComplete(parent.name, name));
        this.close();
      } catch (error) {
        if (error instanceof IncompleteExport) new Notice(t.exportIncomplete(error.folder));
        else if (!signal.aborted && !fileError(error, 'AbortError')) {
          status.setText(failure(t, error, t.exportFailed));
        }
        choose.disabled = false;
        inspect.disabled = false;
        review.inert = false;
        if (picker) picker.disabled = false;
      }
    };
    choose.addEventListener('click', () => void run());
    choose.focus();
  }

  override onClose(): void {
    this.reviewing?.abort();
    this.controller.abort();
    this.contentEl.empty();
    this.host.closed();
  }
}
