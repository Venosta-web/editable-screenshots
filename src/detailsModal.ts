import { Modal, Notice, type App, type TFile } from 'obsidian';
import type { Strings } from './i18n';
import { DetailsChanged, VersionNameTaken, VersionNeedsReview, type NamedVersion, type ScreenshotDetails } from './store/details';
import type { ScreenshotStore } from './store/store';
import { screenshotMime } from './webp';

function button(parent: HTMLElement, text: string, click: () => void): HTMLButtonElement {
  const control = parent.createEl('button', { text });
  control.addEventListener('click', click);
  return control;
}

function checkbox(parent: HTMLElement, text: string): HTMLInputElement {
  const label = parent.createEl('label', { cls: 'es-details-row' });
  const control = label.createEl('input', { type: 'checkbox' });
  label.createSpan({ text });
  return control;
}

export class DetailsModal extends Modal {
  private readonly path: string;
  private closed = false;
  private previewUrl?: string;
  private versions!: HTMLElement;
  private data!: ScreenshotDetails;

  constructor(app: App, private readonly t: Strings, private readonly store: ScreenshotStore,
    private readonly file: TFile, private readonly changed: () => void) {
    super(app);
    this.path = file.path;
  }

  override onOpen(): void {
    this.setTitle(this.t.screenshotDetails);
    this.contentEl.addClass('editable-screenshots-details');
    this.contentEl.createDiv({ cls: 'setting-item-description', text: this.path });
    void this.run(async () => {
      this.data = await this.store.details.read(this.path);
      if (!this.closed) this.form();
    });
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.closed || this.contentEl.inert) return;
    this.contentEl.inert = true;
    try {
      if (this.app.vault.getFileByPath(this.path) !== this.file) throw new DetailsChanged();
      await action();
    } catch (error) {
      const { t } = this;
      new Notice(error instanceof VersionNameTaken ? t.versionNameTaken
        : error instanceof DetailsChanged || error instanceof VersionNeedsReview ? t.detailsChanged : t.detailsFailed);
    } finally {
      this.contentEl.inert = false;
    }
  }

  private form(): void {
    const { contentEl, t } = this;
    contentEl.createEl('h3', { text: t.reviewDate });
    const dates = contentEl.createDiv({ cls: 'es-details-row' });
    const date = dates.createEl('input', { type: 'date', attr: { 'aria-label': t.reviewDate } });
    date.value = this.data.reviewedOn ?? '';
    button(dates, t.reviewToday, () => {
      const now = new Date();
      date.valueAsNumber = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    });
    button(dates, t.clearReviewDate, () => { date.value = ''; });
    const review = contentEl.createDiv({ cls: 'es-details-row' });
    const outdated = checkbox(review, t.markOutdated);
    outdated.checked = !!this.data.outdated;
    button(review, t.saveReview, () => void this.run(async () => {
      if (!date.reportValidity()) return;
      await this.store.details.review(this.path, {
        reviewedOn: date.value || undefined, outdated: outdated.checked,
      }, this.data.revision);
      await this.refresh();
      new Notice(t.reviewSaved);
    })).addClass('mod-cta');

    contentEl.createEl('h3', { text: t.collectionFilters.versions });
    contentEl.createDiv({ cls: 'setting-item-description', text: t.versionHelp });
    const capture = contentEl.createDiv({ cls: 'es-details-row' });
    const name = capture.createEl('input', { type: 'text', placeholder: t.versionLabel, attr: { 'aria-label': t.versionLabel } });
    name.maxLength = 120;
    button(capture, t.saveVersion, () => void this.run(async () => {
      await this.store.details.capture(this.path, name.value, this.data.revision);
      name.value = '';
      await this.refresh();
    }));
    this.versions = contentEl.createDiv();
    this.list();
  }

  private async refresh(): Promise<void> {
    this.changed();
    this.data = await this.store.details.read(this.path);
    if (!this.closed) this.list();
  }

  private list(expanded?: string): HTMLElement | undefined {
    this.clearPreview();
    this.versions.empty();
    let preview: HTMLElement | undefined;
    for (const version of this.data.versions) {
      const row = this.versions.createDiv({ cls: 'es-details-row es-version', attr: { role: 'group', 'aria-label': version.name } });
      row.createEl('strong', { text: version.name });
      if (version.needsReview) row.createSpan({
        cls: 'es-browser-finding', text: version.sensitive ? this.t.sensitiveVersion : this.t.collectionFilters.reviewVersions,
      });
      button(row, this.t.previewVersion, () => void this.run(() => this.preview(version)));
      if (version.sensitive) row.createDiv({ cls: 'es-sensitive-help', text: this.t.sensitiveHelp });
      if (version.id === expanded) preview = this.versions.createDiv({
        cls: 'es-version-preview', attr: { role: 'group', 'aria-label': version.name },
      });
    }
    return preview;
  }

  private async preview(version: NamedVersion): Promise<void> {
    const { t, store, path } = this;
    const bytes = await store.details.version(path, version.id, 'preview');
    if (this.closed) return;
    const type = screenshotMime(new Uint8Array(bytes));
    if (!type) throw new Error('Unsupported version image');
    const panel = this.list(version.id)!;
    if (version.needsReview) panel.createDiv({ cls: 'es-browser-finding', text: t.versionWarning });
    this.previewUrl = URL.createObjectURL(new Blob([bytes], { type }));
    const area = panel.createDiv({ cls: 'es-version-image es-comparison-scroll' });
    const zoom = area.createEl('button', { attr: { 'aria-label': t.versionZoom, 'aria-pressed': 'false' } });
    const image = zoom.createEl('img', { attr: { alt: version.name, src: this.previewUrl } });
    zoom.addEventListener('click', () => {
      const actual = zoom.classList.toggle('is-actual');
      zoom.setAttribute('aria-pressed', String(actual));
    });
    await image.decode();
    if (this.closed) return;
    panel.createDiv({ cls: 'setting-item-description', text: t.comparisonSize(image.naturalWidth, image.naturalHeight) });
    if (version.needsReview) {
      const checked = checkbox(panel, t.versionChecked);
      const actions = panel.createDiv({ cls: 'es-details-row' });
      if (!version.sensitive) button(actions, t.markSensitive, () => void this.run(async () => {
        if (!this.data.revision) throw new DetailsChanged();
        await store.details.checkVersion(path, version.id, this.data.revision, 'sensitive');
        await this.refresh();
        new Notice(t.sensitiveVersion);
      }));
      const confirm = button(actions, t.confirmVersion, () => void this.run(async () => {
        if (!checked.checked || !this.data.revision) return;
        await store.details.checkVersion(path, version.id, this.data.revision);
        await this.refresh();
      }));
      confirm.disabled = true;
      checked.addEventListener('change', () => { confirm.disabled = !checked.checked; });
    } else {
      panel.createDiv({ cls: 'setting-item-description', text: t.copyVersionHelp });
      button(panel, t.copyVersion, () => void this.run(async () => {
        new Notice(t.versionCopied(await store.copyVersion(path, version.id)));
      }));
    }
    panel.scrollIntoView({ block: 'nearest' });
  }

  private clearPreview(): void {
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = undefined;
  }

  override onClose(): void {
    this.closed = true;
    this.clearPreview();
    this.contentEl.empty();
  }
}
