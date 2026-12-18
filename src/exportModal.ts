import { Modal, Notice, setIcon, type App } from 'obsidian';
import { exportFolder, fileError, IncompleteExport } from './exportFolder';
import type { Strings } from './i18n';
import type { PortableExport } from './portableExport';

interface ExportHost {
  plan(): Promise<PortableExport>;
  read(path: string): Promise<ArrayBuffer>;
  closed(): void;
}

// Use the picker in the window that received the click, including a detached Obsidian window.
type PickerWindow = Window & {
  showDirectoryPicker?(options: { mode: 'readwrite' }): Promise<FileSystemDirectoryHandle>;
};

export class ExportModal extends Modal {
  private readonly controller = new AbortController();

  constructor(app: App, private readonly t: Strings, private readonly host: ExportHost) {
    super(app);
  }

  override onOpen(): void {
    this.titleEl.setText(this.t.exportDocumentation);
    this.modalEl.addClass('editable-screenshots-export');
    this.contentEl.createDiv({ text: this.t.loading, attr: { role: 'status' } });
    void this.prepare();
  }

  private async prepare(): Promise<void> {
    const { contentEl, t } = this;
    let plan: PortableExport;
    try {
      plan = await this.host.plan();
    } catch {
      if (!this.controller.signal.aborted) contentEl.setText(t.exportReadFailed);
      return;
    }
    if (this.controller.signal.aborted) return;
    contentEl.empty();
    contentEl.createEl('p', { text: t.exportDestination });
    const files = contentEl.createDiv({ cls: 'editable-screenshots-export-files' });
    const row = (parent: HTMLElement, icon: string, text: string) => {
      const line = parent.createDiv();
      setIcon(line.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
      line.createSpan({ text });
    };
    row(files, 'folder', plan.folder + '/');
    row(files, 'file-text', plan.folder + '.md');
    const details = files.createEl('details');
    details.createEl('summary', { text: t.exportImages(plan.images.length) });
    for (const { name } of plan.images) row(details, 'image', name);
    contentEl.createEl('p', { cls: 'setting-item-description', text: t.exportScope });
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
    const status = contentEl.createDiv({ attr: { role: 'status' } });
    const actions = contentEl.createDiv({ cls: 'modal-button-container' });
    actions.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    const choose = actions.createEl('button', { cls: 'mod-cta', text: t.exportChoose });
    const win: PickerWindow | null = contentEl.ownerDocument.defaultView;
    if (!win?.showDirectoryPicker) {
      status.setText(t.exportPickerUnavailable);
      choose.disabled = true;
      return;
    }
    const pick = win.showDirectoryPicker.bind(win);
    const run = async () => {
      choose.disabled = true;
      status.empty();
      const { signal } = this.controller;
      try {
        const parent = await pick({ mode: 'readwrite' });
        if (signal.aborted) return;
        const name = await exportFolder(parent, plan, (path) => this.host.read(path), signal, (file, done) => {
          status.setText(t.exportProgress(file, done + 1, plan.images.length + 1));
        });
        new Notice(t.exportComplete(parent.name, name));
        this.close();
      } catch (error) {
        if (error instanceof IncompleteExport) new Notice(t.exportIncomplete(error.folder));
        else if (!signal.aborted && !fileError(error, 'AbortError')) {
          status.setText(t.exportFailed);
        }
        choose.disabled = false;
      }
    };
    choose.addEventListener('click', () => void run());
    choose.focus();
  }

  override onClose(): void {
    this.controller.abort();
    this.contentEl.empty();
    this.host.closed();
  }
}
