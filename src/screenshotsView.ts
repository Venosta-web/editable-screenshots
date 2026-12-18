import { FuzzySuggestModal, ItemView, MarkdownView, Notice, TFolder, setIcon, type App, type TFile, type WorkspaceLeaf } from 'obsidian';
import { ScreenshotCollection, matchesFilter, searchCollection, type CollectionFilter, type CollectionItem, type CollectionScope } from './collection';
import { stillSelected, targetOf, type EmbeddingNote, type Embeds, type EmbedTarget } from './embeds';
import { baseName, imageType, parentPath } from './files';
import { noteEmbeds } from './imageText';
import type { Strings } from './i18n';
import type { NoteEmbed, NotesPort } from './notes';
import type { ScreenshotStore } from './store/store';
import { Thumbnails } from './thumbnails';

export const screenshotsView = 'editable-screenshots-browser';
const pageSize = 40;

interface BrowserHost {
  notes: NotesPort;
  embeds: Embeds;
  store: ScreenshotStore;
  originalsFolder(): string;
  read(path: string): Promise<ArrayBuffer>;
  edit(file: TFile, target?: EmbedTarget): void;
  details(file: TFile): void;
}

export async function showScreenshots({ workspace }: App): Promise<void> {
  let [leaf] = workspace.getLeavesOfType(screenshotsView);
  if (!leaf) {
    leaf = workspace.getRightLeaf(false) ?? undefined;
    if (!leaf) return;
    await leaf.setViewState({ type: screenshotsView, active: true });
  }
  await workspace.revealLeaf(leaf);
}

interface Location {
  group: EmbeddingNote;
  selected: NoteEmbed;
}

class LocationPicker extends FuzzySuggestModal<Location> {
  constructor(app: App, private readonly t: Strings, private readonly locations: Location[],
    private readonly choose: (location: Location) => void) {
    super(app);
    this.setPlaceholder(t.collectionChoose);
  }

  override getItems(): Location[] { return this.locations; }

  override getItemText({ group, selected }: Location): string {
    return `${group.note} · ${this.t.usagePosition(selected.line + 1, selected.ch + 1)}`;
  }

  override onChooseItem(location: Location): void { this.choose(location); }
}

function iconButton(parent: HTMLElement, icon: string, label: string, run: () => void): HTMLButtonElement {
  const button = parent.createEl('button', { cls: 'clickable-icon', attr: { type: 'button', 'aria-label': label } });
  setIcon(button, icon);
  button.addEventListener('click', run);
  return button;
}

export class ScreenshotsView extends ItemView {
  private selectedScope: CollectionScope = 'note';
  private active: string | null = null;
  private collection!: ScreenshotCollection;
  private readonly thumbnails = new Thumbnails(path => this.thumbnail(path));
  private observer?: IntersectionObserver;
  private controller?: AbortController;
  private timer?: number;
  private visible = false;
  private cancelled = false;
  private items: CollectionItem[] = [];
  private first = 0;
  private search!: HTMLInputElement;
  private filter: CollectionFilter = 'all';
  private before!: HTMLInputElement;
  private readonly date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
  private context!: HTMLElement;
  private refresh!: HTMLButtonElement;
  private cancel!: HTMLButtonElement;
  private status!: HTMLElement;
  private list!: HTMLElement;
  private previous!: HTMLButtonElement;
  private next!: HTMLButtonElement;

  constructor(leaf: WorkspaceLeaf, private readonly t: Strings, private readonly host: BrowserHost) {
    super(leaf);
    this.icon = 'images';
  }

  override getViewType(): string { return screenshotsView; }
  override getDisplayText(): string { return this.t.screenshots; }

  private resetCollection(): void {
    const { host } = this;
    this.collection = new ScreenshotCollection(host.notes, host.embeds, host.store, host.originalsFolder(),
      path => this.app.vault.getFileByPath(path)?.stat.mtime ?? NaN);
  }

  settingsChanged(): void {
    if (this.collection?.originalsFolder !== this.host.originalsFolder()) this.folderChanged();
  }

  detailsChanged(path: string): void {
    this.collection.invalidate(path);
    this.schedule();
  }

  override async onOpen(): Promise<void> {
    const { contentEl, t, app: { workspace, vault, metadataCache } } = this;
    this.resetCollection();
    if (workspace.getActiveFile()?.extension !== 'md') this.selectedScope = 'vault';
    contentEl.addClass('editable-screenshots-browser');
    const header = contentEl.createDiv({ cls: 'es-browser-bar' });
    header.createEl('strong', { text: t.screenshots });
    this.refresh = iconButton(header, 'refresh-cw', t.collectionRefresh, () => {
      // Obsidian doesn't send vault events for changes inside hidden folders.
      if (this.collection.originalsFolder.startsWith('.')) this.resetCollection();
      this.cancelled = false;
      void this.scan();
    });
    this.cancel = header.createEl('button', { text: t.cancel, attr: { type: 'button' } });
    this.cancel.addEventListener('click', () => {
      this.cancelled = true;
      this.stop();
      this.status.setText(t.collectionCancelled);
    });
    this.search = contentEl.createEl('input', {
      attr: { type: 'search', placeholder: t.collectionSearch, 'aria-label': t.collectionSearch },
    });
    const refilter = () => {
      this.first = 0;
      if (!this.controller && !this.cancelled) this.results();
    };
    this.search.addEventListener('input', refilter);
    const scope = contentEl.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.collectionScope } });
    for (const [value, text] of Object.entries(t.collectionScopes)) scope.createEl('option', { value, text });
    scope.value = this.selectedScope;
    scope.addEventListener('change', () => {
      this.selectedScope = scope.value as CollectionScope;
      this.cancelled = false;
      this.first = 0;
      void this.scan();
    });
    this.context = contentEl.createDiv({ cls: 'es-browser-context' });
    const filter = contentEl.createEl('select', { cls: 'dropdown', attr: { 'aria-label': t.collectionFilter } });
    for (const [value, text] of Object.entries(t.collectionFilters)) filter.createEl('option', { value, text });
    this.before = contentEl.createEl('input', { attr: { type: 'date', 'aria-label': t.collectionFilters.older } });
    const today = new Date();
    this.before.valueAsNumber = Date.UTC(today.getFullYear() - 1, today.getMonth(), today.getDate());
    this.before.hide();
    this.before.addEventListener('input', refilter);
    filter.addEventListener('change', () => {
      this.filter = filter.value as CollectionFilter;
      this.before.toggle(this.filter === 'older');
      refilter();
    });
    const controls = contentEl.createDiv({ cls: 'es-browser-bar' });
    this.status = controls.createSpan({ attr: { role: 'status' } });
    this.previous = iconButton(controls, 'chevron-left', t.guidePrevious, () => {
      this.first -= pageSize;
      this.results();
    });
    this.next = iconButton(controls, 'chevron-right', t.guideNext, () => {
      this.first += pageSize;
      this.results();
    });
    this.list = contentEl.createDiv({ cls: 'es-browser-results' });

    const visibility = new IntersectionObserver(([entry]) => {
      this.visible = !!entry?.isIntersecting;
      if (!this.visible) this.stop();
      else if (!this.cancelled) void this.scan();
    });
    visibility.observe(contentEl);
    this.register(() => visibility.disconnect());
    this.registerEvent(workspace.on('file-open', () => {
      if (this.active !== (workspace.getActiveFile()?.path ?? null)) this.schedule();
    }));
    this.registerEvent(workspace.on('editor-change', (_, info) => {
      if (info.file?.path === this.active) this.schedule();
    }));
    this.registerEvent(metadataCache.on('changed', file => this.changed(file.path)));
    this.registerEvent(vault.on('modify', file => this.changed(file.path)));
    this.registerEvent(vault.on('create', file => this.changed(file.path, true)));
    this.registerEvent(vault.on('delete', file => {
      if (file instanceof TFolder) this.folderChanged();
      else this.changed(file.path, true);
    }));
    this.registerEvent(vault.on('rename', (file, old) => {
      if (file instanceof TFolder) return this.folderChanged();
      this.changed(old, true);
      this.changed(file.path, true);
    }));
  }

  override async onClose(): Promise<void> {
    this.visible = false;
    this.stop();
    this.thumbnails.clear();
    this.contentEl.empty();
  }

  private folderChanged(): void {
    this.resetCollection();
    this.thumbnails.clear();
    this.schedule();
  }

  private changed(path: string, structural = false): void {
    this.collection.invalidate(path, structural);
    this.thumbnails.invalidate(path);
    this.schedule();
  }

  private schedule(): void {
    if (!this.visible || this.cancelled) return;
    this.controller?.abort();
    const win = this.contentEl.win;
    win.clearTimeout(this.timer);
    this.timer = win.setTimeout(() => void this.scan(), 250);
  }

  private clearRows(): void {
    this.observer?.disconnect();
    this.thumbnails.stop();
    this.list.empty();
    this.list.scrollTop = 0;
  }

  private stop(): void {
    this.contentEl.win.clearTimeout(this.timer);
    this.controller?.abort();
    this.controller = undefined;
    this.clearRows();
    this.items = [];
    this.previous.hide();
    this.next.hide();
    this.cancel.hide();
    this.refresh.show();
  }

  private async scan(): Promise<void> {
    this.stop();
    const { workspace, vault } = this.app;
    const { t, selectedScope: scope } = this;
    const file = workspace.getActiveFile();
    if (this.active !== file?.path && scope !== 'vault') this.first = 0;
    this.active = file?.path ?? null;
    const path = scope === 'vault' ? '' : scope === 'note' ? this.active ?? '' : parentPath(this.active ?? '') || '/';
    this.context.setText(path);
    this.context.title = path;
    this.context.toggle(!!path);
    if (scope !== 'vault' && (!file || (scope === 'note' && file.extension !== 'md'))) {
      this.status.setText(t.collectionNoNote);
      return;
    }
    this.controller = new AbortController();
    const { signal } = this.controller;
    this.refresh.hide();
    this.cancel.show();
    this.status.setText(t.collectionScanning);
    try {
      const files = scope === 'note' ? [] : vault.getFiles().map(file => file.path);
      const items = await this.collection.scan(files, this.active, scope, signal,
        (done, total) => this.status.setText(t.collectionProgress(done, total)),
        () => new Promise(resolve => this.contentEl.win.setTimeout(resolve, 0)));
      if (signal.aborted) return;
      this.items = items;
      this.results();
    } catch (error) {
      if (signal.aborted) return;
      console.error('Editable Screenshots: could not scan screenshots', error);
      this.status.setText(t.collectionFailed);
    } finally {
      if (!signal.aborted) {
        this.controller = undefined;
        this.cancel.hide();
        this.refresh.show();
      }
    }
  }

  private results(): void {
    this.clearRows();
    // Interpret the selected calendar date at local midnight, matching the dates shown in rows.
    const cutoff = new Date(this.before.value + 'T00:00:00').getTime();
    const items = searchCollection(this.items, this.search.value, this.filter, cutoff);
    if (this.first >= items.length) this.first = 0;
    const { t, first } = this;
    const end = Math.min(items.length, first + pageSize);
    const paged = items.length > pageSize;
    this.previous.toggle(paged);
    this.next.toggle(paged);
    this.previous.disabled = !first;
    this.next.disabled = end === items.length;
    this.status.setText(this.filter === 'older' && !this.before.value ? t.collectionChooseDate
      : paged ? t.collectionRange(first + 1, end, items.length)
      : items.length ? t.collectionCount(items.length) : t.collectionEmpty);
    this.observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!this.list.contains(target)) continue;
        const path = target.getAttribute('data-path')!;
        if (!isIntersecting) {
          this.thumbnails.hide(path);
          target.empty();
        } else this.thumbnails.show(path, canvas => {
          if (canvas) target.appendChild(canvas);
          else setIcon(target as HTMLElement, 'image-off');
        });
      }
    }, { root: this.list });
    for (const item of items.slice(first, end)) this.row(item);
  }

  private row(item: CollectionItem): void {
    const { t } = this;
    const row = this.list.createDiv({ cls: 'es-browser-row' });
    const action = item.locations.length ? t.collectionOpen : t.collectionFile;
    const open = row.createEl('button', {
      cls: 'es-browser-open', attr: { type: 'button', title: `${action} · ${item.path}` },
    });
    open.addEventListener('click', () => this.choose(item, false));
    const preview = open.createSpan({ cls: 'es-browser-preview', attr: { 'data-path': item.path, 'aria-hidden': 'true' } });
    this.observer?.observe(preview);
    const info = open.createSpan({ cls: 'es-browser-info' });
    info.createEl('strong', { text: baseName(item.path) });
    if (parentPath(item.path)) info.createSpan({ text: parentPath(item.path), cls: 'es-browser-folder' });
    const here = item.locations.reduce((count, group) => count + group.occurrences.length, 0);
    const prefix = here === item.total ? '' : t.collectionHere(here) + ' · ';
    info.createSpan({ text: prefix + t.usageCount(item.total, item.notes) });
    if (Number.isFinite(item.modified)) info.createSpan({ text: t.collectionModified(this.date.format(item.modified)) });
    const usage = matchesFilter(item, 'shared') ? t.collectionFilters.shared
      : matchesFilter(item, 'unused') ? t.collectionFilters.unused : '';
    const status = t.collectionStatus[item.status];
    info.createSpan({ text: usage ? `${status} · ${usage}` : status, cls: 'is-' + item.status });
    if (item.reviewedOn) info.createSpan({ text: t.reviewedOn(item.reviewedOn) });
    if (item.versionCount) info.createSpan({ text: t.versionCount(item.versionCount) });
    for (const finding of ['outdated', 'reviewVersions', 'outside', 'pending', 'reversible', 'unchecked'] as const) {
      if (matchesFilter(item, finding) && !(finding === 'unchecked' && item.status === 'unknown')) {
        info.createSpan({ cls: 'es-browser-finding', text: t.collectionFilters[finding] });
      }
    }
    const actions = row.createDiv({ cls: 'es-browser-actions' });
    const edit = iconButton(actions, 'pencil', `${t.editScreenshot} · ${item.path}`, () => this.choose(item, true));
    const label = item.reviewVersions ? t.reviewEarlier : t.screenshotDetails;
    const details = iconButton(actions, 'clipboard-check', `${label} · ${item.path}`, () => {
      const file = this.app.vault.getFileByPath(item.path);
      if (file) this.host.details(file);
    });
    // Name one next step. A missing Original cannot be recovered by entering the editor.
    const { filter } = this;
    if (item.reviewVersions || filter === 'versions' || filter === 'outdated' || filter === 'older'
      || (filter === 'all' && item.outdated)) {
      details.setText(t.reviewAction);
      details.addClass('es-browser-next');
    } else if (filter === 'outside' || filter === 'reversible') {
      edit.setText(t.editAction);
      edit.addClass('es-browser-next');
    } else if (filter !== 'all' || item.status === 'missing' || item.unchecked || item.pending || item.outside || item.reversible) {
      info.createSpan({ cls: 'es-browser-next', text: action });
    }
  }

  private async thumbnail(path: string): Promise<HTMLCanvasElement> {
    const bytes = await this.host.read(path);
    const image = await createImageBitmap(new Blob([bytes], { type: imageType(path) }));
    try {
      const scale = Math.min(1, 160 / image.width, 120 / image.height);
      const canvas = this.contentEl.doc.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      image.close();
    }
  }

  private choose(item: CollectionItem, edit: boolean): void {
    const locations = item.locations.flatMap(group => group.occurrences.map(selected => ({ group, selected })));
    const run = (location?: Location) => void this.openResult(item.path, edit, location).catch(() => new Notice(this.t.openFailed));
    if (locations.length > 1) new LocationPicker(this.app, this.t, locations, run).open();
    else run(locations[0]);
  }

  private async openResult(path: string, edit: boolean, location?: Location): Promise<void> {
    const { workspace, vault } = this.app;
    const { notes, embeds, store } = this.host;
    const file = vault.getFileByPath(path);
    if (!file || !store.isScreenshot(path)) throw new Error('Missing screenshot');
    if (!location) {
      if (edit) this.host.edit(file);
      else await workspace.getLeaf(false).openFile(file, { active: true });
      return;
    }
    const { group: { note, occurrences }, selected } = location;
    const source = vault.getFileByPath(note);
    if (!source) throw new Error('Missing note');
    const text = notes.liveText?.(note) ?? await notes.read(note);
    const current = noteEmbeds(text.split('\n'));
    const position = stillSelected(targetOf(note, occurrences, selected), current);
    if (!position || embeds.screenshotFor(position.link, note) !== path) {
      new Notice(this.t.guideChanged);
      this.schedule();
      return;
    }
    if (edit) {
      this.host.edit(file, targetOf(note, current, position));
      return;
    }
    const leaf = workspace.getLeaf(false);
    await leaf.openFile(source, { active: true, eState: { line: position.line } });
    const { view } = leaf;
    if (view instanceof MarkdownView && view.file === source && view.getMode() === 'source') {
      const cursor = { line: position.line, ch: position.ch };
      view.editor.setCursor(cursor);
      view.editor.scrollIntoView({ from: cursor, to: cursor }, true);
      view.editor.focus();
    }
  }
}
