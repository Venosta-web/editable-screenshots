import { Modal, setIcon, type App, type TFile } from 'obsidian';
import type { Pair } from './comparison';
import { comparisonSource, type ComparisonSource } from './comparisonSources';
import type { Strings } from './i18n';
import { VaultImagePicker } from './replacementPicker';
import type { ScreenshotStore } from './store/store';

// The name shown in the editor is local to this selection, never part of the saved comparison.
type SelectedSource = ComparisonSource & { label: string };

/** Read metadata only for chosen files. Historical pixels require an explicit selection. */
export class ComparisonPicker extends Modal {
  private chooser?: VaultImagePicker;
  private readonly sources: (SelectedSource | undefined)[] = [];
  private readonly previews = new Set<string>();
  private edit!: HTMLButtonElement;
  private closed = false;

  constructor(app: App, private readonly t: Strings, private readonly store: ScreenshotStore,
    private readonly done: (sources?: Pair<SelectedSource>) => void) {
    super(app);
  }

  override onOpen(): void {
    const { contentEl, t } = this;
    this.setTitle(t.createComparison);
    contentEl.createDiv({ cls: 'setting-item-description', text: t.comparisonHelp });
    const sides = contentEl.createDiv({ cls: 'es-comparison-sources' });
    this.side(sides, 0);
    this.side(sides, 1);
    const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: t.cancel }).addEventListener('click', () => this.close());
    this.edit = buttons.createEl('button', { cls: 'mod-cta', text: t.comparisonEdit });
    this.edit.disabled = true;
    this.edit.addEventListener('click', () => {
      const [a, b] = this.sources;
      if (!a || !b) return;
      this.closed = true;
      this.close();
      this.done([a, b]);
    });
  }

  private side(parent: HTMLElement, index: number): void {
    const { t, store } = this;
    const title = t.comparisonSide(index + 1);
    const group = parent.createDiv({ cls: 'es-comparison-source', attr: { role: 'group', 'aria-label': title } });
    group.createEl('strong', { text: title });
    const preview = group.createDiv({ cls: 'es-comparison-thumbnail' });
    setIcon(preview.createSpan(), 'image');
    const choose = group.createEl('button', { text: t.comparisonChoose });
    const name = group.createDiv({ cls: 'setting-item-description' });
    const versions = group.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.collectionFilters.versions } });
    versions.hide();
    const status = group.createDiv({ cls: 'setting-item-description', attr: { role: 'status' } });
    let path: string, url: string | undefined;
    const select = async (file?: string) => {
      this.sources[index] = undefined;
      this.edit.disabled = choose.disabled = versions.disabled = true;
      preview.empty();
      status.setText(t.loading);
      if (url) {
        URL.revokeObjectURL(url);
        this.previews.delete(url);
      }
      try {
        if (file) {
          path = file;
          name.setText(path);
          versions.empty();
          versions.hide();
          const data = await store.details.read(path);
          if (this.closed) return;
          versions.createEl('option', { value: '', text: t.comparisonCurrent });
          for (const version of data.versions) {
            const status = version.sensitive ? t.sensitiveVersion : t.collectionFilters.reviewVersions;
            const text = version.needsReview ? `${version.name} · ${status}` : version.name;
            versions.createEl('option', { value: version.id, text }).disabled = version.needsReview;
          }
          versions.toggle(data.versions.length > 0);
        }
        const source = await comparisonSource(store, path, versions.value || undefined);
        if (this.closed) return;
        url = URL.createObjectURL(new Blob([source.bytes], { type: source.type }));
        this.previews.add(url);
        const image = preview.createEl('img', { attr: { src: url, alt: path } });
        await image.decode();
        if (this.closed) return;
        const label = source.version ? `${path} · ${versions.selectedOptions[0]!.text}` : path;
        this.sources[index] = { ...source, label };
        status.setText(t.comparisonDimensions(image.naturalWidth, image.naturalHeight));
      } catch {
        status.setText(t.comparisonUnavailable);
      } finally {
        this.edit.disabled = !this.sources[0] || !this.sources[1];
        choose.disabled = versions.disabled = false;
      }
    };
    versions.addEventListener('change', () => void select());
    choose.addEventListener('click', () => {
      const files: TFile[] = this.app.vault.getFiles().filter(file => store.isScreenshot(file.path));
      this.chooser = new VaultImagePicker(this.app, t, files, file => void select(file.vaultPath));
      this.chooser.open();
    });
  }

  override onClose(): void {
    this.chooser?.close();
    for (const url of this.previews) URL.revokeObjectURL(url);
    this.contentEl.empty();
    if (!this.closed) this.done();
    this.closed = true;
  }
}
