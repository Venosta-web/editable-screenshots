import {
  Menu, Modal, Notice, Plugin, Setting, TFile, getLinkpath, type App, type Editor, type MarkdownFileInfo,
  type TAbstractFile,
} from 'obsidian';
import { EditButton, type EmbeddedScreenshot } from './editButton';
import { ScreenshotEditor, type EditedFrame, type ScreenshotFrames } from './editor';
import { refreshImages } from './embeds';
import {
  imageType, isInOriginalsFolder, parentPath, pastedExtensions, pastedImageBaseName, pastedImageName, screenshotBaseName,
  screenshotTypes, type ClearOriginal,
} from './files';
import { fingerprintOf } from './fingerprint';
import { recognitionVersion } from './imageText';
import { strings, type Strings } from './i18n';
import { ImageTextIndexer } from './ocr/indexer';
import { confirm, languageErrorMessage, languageName, pickFile } from './ocr/ui';
import { Originals, type RestoreSource } from './originals';
import { themeFont, type MarkStyle } from './render';
import { isAnimatedImage } from './webp';
import {
  SettingsTab, defaultLineStyleOf, defaultStepStyleOf, readSettings, storedPixelation, type IndexingState, type LanguageData,
  type Settings, type SettingsHost,
} from './settings';

// Per device, not in the synced settings: whether this device is an Indexing device.
const indexingHereKey = 'editable-screenshots-indexing-here';
// The recognitionVersion this device last told the user about (ADR 0010).
const recognitionNoticeKey = 'editable-screenshots-recognition-notice';
const hideImageTextClass = 'editable-screenshots-hide-image-text';

type OutsideEditChoice = 'keep' | 'restore';

// Asks what to do with a Screenshot another program changed after the editor last saved it.
class OutsideEditModal extends Modal {
  private answer: OutsideEditChoice | null = null;

  constructor(app: App, private readonly t: Strings, private readonly name: string, private readonly restoreFrom: RestoreSource,
    private readonly done: (choice: OutsideEditChoice | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    this.titleEl.setText(t.outsideTitle);
    this.contentEl.createEl('p', { text: this.restoreFrom === 'frames' ? t.outsideBodyFrames(this.name) : t.outsideBody(this.name) });
    let keep: HTMLButtonElement | undefined;
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(this.restoreFrom === 'frames' ? t.outsideRestoreFrames : t.outsideRestore)
        .onClick(() => this.finish('restore')))
      .addButton((button) => {
        keep = button.setButtonText(t.outsideKeep).setCta().onClick(() => this.finish('keep')).buttonEl;
      });
    // Enter takes the safe default: Obsidian would otherwise focus the first button, which discards the changes.
    window.setTimeout(() => keep?.focus(), 0);
  }

  private finish(choice: OutsideEditChoice): void {
    this.answer = choice;
    this.close();
  }

  override onClose(): void {
    this.contentEl.empty();
    this.done(this.answer);
  }
}

interface EditContext {
  /** The note the image was opened from, for naming a pasted image. */
  notePath?: string;
  line?: number;
}

export default class EditableScreenshots extends Plugin implements SettingsHost {
  override settings!: Settings;
  private editor: ScreenshotEditor | null = null;
  // One per open window, popouts included: its keys are every window the plugin watches.
  private readonly editButtons = new Map<Document, EditButton>();
  // While Originals move to a new folder, the vault events those moves cause are not ours to follow.
  private movingOriginals = false;
  // A Screenshot is being checked for its Original before the editor opens.
  private preparing = false;
  // Screenshots the plugin is renaming to `.webp` as they become Screenshot sequences: it moves their Originals itself.
  private readonly becomingSequences = new Set<string>();
  // Screenshots pasted in this session: new, so there is no Original to look for.
  private readonly pastedFiles = new Set<string>();
  private originals!: Originals;
  private imageText!: ImageTextIndexer;
  private indexingRun: Promise<void> | null = null;
  private indexingState: IndexingState | null = null;
  private readonly indexingListeners = new Set<() => void>();

  override async onload(): Promise<void> {
    const data: unknown = await this.loadData();
    this.settings = readSettings(data);
    this.originals = this.createOriginals();
    this.addSettingTab(new SettingsTab(this.app, this));
    const t = strings();
    this.imageText = new ImageTextIndexer({
      app: this.app,
      indexing: () => this.settings.imageText && this.indexingHere(),
      indexedFolders: () => this.settings.indexedFolders,
      secondLanguage: () => this.settings.imageTextLanguage,
      isScreenshot: (file): file is TFile => this.isScreenshot(file instanceof TFile ? file : null),
      mimeType: (file) => this.mimeType(file),
      isSequence: (file) => this.originals.of(file.path).isSequence(),
      textAreas: (file, fingerprint) => this.originals.of(file.path).textAreas(fingerprint),
    });
    this.addCommand({ id: 'index-embedded-images', name: t.indexImages, callback: () => void this.indexImages() });
    this.addCommand({
      id: 'stop-indexing',
      name: t.stopIndexing,
      checkCallback: (checking) => {
        if (!this.indexingRun) return false;
        if (!checking) this.stopIndexing();
        return true;
      },
    });
    this.addCommand({ id: 'remove-image-text', name: t.removeImageText, callback: () => void this.removeImageText() });
    this.addCommand({ id: 'import-language-data', name: t.importLanguageData, callback: () => void this.importLanguageData() });
    this.registerEvent(this.app.metadataCache.on('changed', (file, _data, cache) => this.imageText.noteChanged(file, cache)));

    this.addCommand({
      id: 'edit-screenshot',
      name: t.editScreenshot,
      editorCheckCallback: (checking, editor, info) => {
        const file = info.file ? this.screenshotAtCursor(editor, info.file) : null;
        if (checking) return Boolean(file);
        if (file) this.editScreenshot(file, { notePath: info.file?.path, line: editor.getCursor().line });
        return true;
      },
    });

    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (this.isScreenshot(file)) {
        menu.addItem((item) => item.setTitle(t.editScreenshot).setIcon('pencil').onClick(() => this.editScreenshot(file)));
      }
    }));
    this.registerEvent(this.app.workspace.on('editor-paste', (event, editor, info) => this.handlePaste(event, editor, info)));
    this.watchWindow(this.app.workspace.containerEl.doc);
    this.registerEvent(this.app.workspace.on('window-open', (win) => this.watchWindow(win.doc)));
    this.registerEvent(this.app.workspace.on('window-close', (win) => {
      win.doc.body.classList.remove(hideImageTextClass);
      this.editButtons.get(win.doc)?.destroy();
      this.editButtons.delete(win.doc);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (file instanceof TFile) this.imageText.noteRenamed(file, oldPath);
      if (this.isScreenshot(file)) this.imageText.screenshotRenamed(file, oldPath);
      if (!this.movingOriginals && this.isScreenshot(file) && !this.becomingSequences.has(file.path)
        && !isInOriginalsFolder(oldPath, this.settings.originalsFolder)) {
        void this.originals.of(oldPath).moveTo(file.path);
      }
    }));
    // Obsidian does not redraw an embedded image when its file changes, so a saved Screenshot would keep
    // its old pixels in every open note. The event comes after the file's mtime is updated.
    this.registerEvent(this.app.vault.on('modify', (file) => {
      if (!this.isScreenshot(file)) return;
      refreshImages(this.editButtons.keys(), this.app.vault.getResourcePath(file));
      // Saved in the editor, changed outside it, or arrived through sync: its text may have changed too.
      this.imageText.screenshotChanged(file);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      if (!this.movingOriginals && this.isScreenshot(file)) void this.originals.hold(file.path);
    }));
    this.app.workspace.onLayoutReady(() => {
      // Pop-outs may already be open when the plugin is enabled.
      this.app.workspace.iterateAllLeaves((leaf) => this.watchWindow(leaf.view.containerEl.doc));
      // Obsidian reports every file as created while the vault loads, so only later ones count.
      this.registerEvent(this.app.vault.on('create', (file) => {
        if (!this.isScreenshot(file)) return;
        void this.originals.created(file.path);
        this.imageText.screenshotChanged(file);
      }));
      if (storedPixelation(data) === null) void this.choosePixelation();
      this.imageText.learnEmbeds();
      void this.announceBetterRecognition();
    });
  }

  // After an update that improves recognition, tells the Indexing device once that indexing can refresh old text.
  // Sections are never refreshed unasked (ADR 0010).
  private async announceBetterRecognition(): Promise<void> {
    if (!this.settings.imageText || !this.indexingHere()) return;
    if (Number(this.app.loadLocalStorage(recognitionNoticeKey) ?? 0) >= recognitionVersion) return;
    if (await this.imageText.hasOlderRecognition()) new Notice(strings().betterRecognition, 0);
    this.app.saveLocalStorage(recognitionNoticeKey, String(recognitionVersion));
  }

  // An install that already has Originals keeps Reversible pixelation, so its behaviour does not change unasked.
  private async choosePixelation(): Promise<void> {
    const folders = await this.originals.findFolders(this.settings.originalsFolder);
    this.settings.pixelation = folders.length ? 'reversible' : 'secure';
    await this.saveSettings();
  }

  override onunload(): void {
    this.editor?.dismiss();
    void this.imageText.destroy();
    this.originals.dispose();
    for (const [doc, button] of this.editButtons) {
      doc.body.classList.remove(hideImageTextClass);
      button.destroy();
    }
    this.editButtons.clear();
  }

  // Reads and writes the Originals through the vault's adapter, and the Screenshot itself through the Vault.
  private createOriginals(): Originals {
    const { vault, fileManager } = this.app;
    const fileAt = (path: string): TFile => {
      const file = vault.getFileByPath(path);
      if (!file) throw new Error(`${path} is not in the vault`);
      return file;
    };
    return new Originals({
      adapter: vault.adapter,
      configDir: vault.configDir,
      // Not in the public API: the "Deleted files" setting.
      trashOption: () => (vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.('trashOption'),
      folderName: () => this.settings.originalsFolder,
      pixelation: () => this.settings.pixelation,
      stepStyle: () => defaultStepStyleOf(this.settings),
      markColour: () => this.settings.markColour,
      markStyle: () => this.style(),
      readScreenshot: (path) => vault.readBinary(fileAt(path)),
      writeScreenshot: (path, bytes) => vault.modifyBinary(fileAt(path), bytes),
      renameScreenshot: async (path, target) => {
        this.becomingSequences.add(target);
        try {
          await fileManager.renameFile(fileAt(path), target);
        } finally {
          this.becomingSequences.delete(target);
        }
      },
      hasScreenshot: (path) => Boolean(vault.getFileByPath(path)),
      notice: (message) => new Notice(message),
    });
  }

  private watchWindow(doc: Document): void {
    if (this.editButtons.has(doc)) return;
    this.updateImageTextVisibility(doc);
    this.registerDomEvent(doc, 'contextmenu', (event) => this.handleImageMenu(event));
    const button = new EditButton(doc, {
      enabled: () => this.settings.editButton && !this.editor,
      screenshotFor: (embed) => this.screenshotForEmbed(embed),
      open: ({ file, notePath }) => this.editScreenshot(file, { notePath }),
      label: () => strings().editScreenshot,
    });
    this.editButtons.set(doc, button);
    this.registerDomEvent(doc, 'mouseover', (event) => button.handleOver(event));
    // The button is fixed to the window, so it would drift away from a picture that scrolls.
    this.registerDomEvent(doc, 'scroll', () => button.hide(), { capture: true, passive: true });
    this.registerDomEvent(doc.defaultView ?? window, 'resize', () => button.hide());
  }

  async saveSettings(): Promise<void> {
    for (const doc of this.editButtons.keys()) this.updateImageTextVisibility(doc);
    await this.saveData(this.settings);
  }

  private updateImageTextVisibility(doc: Document): void {
    doc.body.classList.toggle(hideImageTextClass, !this.settings.showImageTextInReadingView);
  }

  // Stored as text: Obsidian drops a stored `false` and would read it back as unset.
  indexingHere(): boolean {
    return this.app.loadLocalStorage(indexingHereKey) !== 'off';
  }

  setIndexingHere(on: boolean): void {
    this.app.saveLocalStorage(indexingHereKey, on ? 'on' : 'off');
  }

  /** How far a running indexing has got, or null when none runs. */
  indexing(): IndexingState | null {
    return this.indexingState;
  }

  /** Calls the listener when indexing starts, moves on to the next note, or ends. */
  onIndexingChange(listener: () => void): void {
    this.indexingListeners.add(listener);
  }

  stopIndexing(): void {
    if (this.indexingRun) this.imageText.cancel();
  }

  private setIndexingState(state: IndexingState | null): void {
    this.indexingState = state;
    for (const listener of this.indexingListeners) listener();
  }

  /** The Language data this device needs for the languages to read, split by whether it is here yet. */
  async languageData(): Promise<LanguageData> {
    const data: LanguageData = { ready: [], missing: [] };
    for (const code of this.imageText.languages()) {
      (await this.imageText.languageStore.has(code) ? data.ready : data.missing).push(languageName(code));
    }
    return data;
  }

  // The Index command (ADR 0005): says how many notes change before it writes, then reads them one by one.
  async indexImages(): Promise<void> {
    const t = strings();
    if (this.indexingRun) {
      new Notice(t.alreadyIndexing);
      return;
    }
    if (!this.settings.imageText) return void new Notice(t.imageTextOff);
    if (!this.settings.indexedFolders.length) return void new Notice(t.noIndexedFolders);
    if (!this.indexingHere()) return void new Notice(t.indexingElsewhere);
    const notes = await this.imageText.notesToUpdate();
    if (!notes.length) return void new Notice(t.nothingToIndex);
    if (!(await confirm(this.app, t, t.indexTitle, t.indexBody(notes.length), t.indexConfirm))) return;
    const status = this.addStatusBarItem();
    this.indexingRun = (async () => {
      let progress = { done: 0, total: notes.length };
      let languageError: string | null = null;
      const showProgress = ({ done, total }: typeof progress) => {
        progress = { done, total };
        status.setText(t.indexing(Math.min(done + 1, total), total));
        this.setIndexingState({ downloading: false, done, total });
      };
      try {
        const { changed, failed } = await this.imageText.update(notes, showProgress, async () => {
          const missing = !(await this.imageText.hasLanguages());
          const downloading = missing ? new Notice(t.languageDownloading, 0) : null;
          if (missing) this.setIndexingState({ downloading: true });
          try {
            await this.imageText.prepareLanguages();
          } catch (error) {
            languageError = languageErrorMessage(t, error);
            throw error;
          } finally {
            downloading?.hide();
            if (missing) showProgress(progress);
          }
        });
        new Notice(this.imageText.wasCancelled ? t.indexStopped : t.indexDone(changed));
        if (failed) new Notice(languageError ?? t.indexFailed(failed));
      } catch (error) {
        const message = languageErrorMessage(t, error);
        if (!message) console.error('Editable Screenshots: indexing failed', error);
        new Notice(message ?? t.indexFailed(notes.length));
      } finally {
        status.remove();
        this.indexingRun = null;
        this.setIndexingState(null);
      }
    })();
    await this.indexingRun;
  }

  async removeImageText(): Promise<void> {
    const t = strings();
    const notes = await this.imageText.notesWithImageText();
    if (!notes.length) return void new Notice(t.nothingToRemove);
    if (!(await confirm(this.app, t, t.removeTitle, t.removeBody(notes.length), t.removeConfirm, true))) return;
    new Notice(t.removeDone(await this.imageText.remove(notes)));
  }

  // For a device that can't download: a file from the Language data release (ADR 0009), picked by hand.
  async importLanguageData(): Promise<void> {
    const t = strings();
    const bytes = await pickFile('.gz');
    if (!bytes) return;
    const code = await this.imageText.languageStore.import(bytes);
    new Notice(code ? t.importDone(languageName(code)) : t.importUnknown);
  }

  private style(): MarkStyle {
    return { font: themeFont(activeDocument) };
  }

  // An image the editor can open: not an Original itself.
  private isScreenshot(file: TAbstractFile | null): file is TFile {
    return file instanceof TFile && screenshotTypes.has(file.extension.toLowerCase())
      && !isInOriginalsFolder(file.path, this.settings.originalsFolder);
  }

  private mimeType(file: TFile): string {
    return imageType(file.path);
  }

  editScreenshot(file: TFile, context: EditContext = {}): void {
    if (this.editor || this.preparing) return;
    this.preparing = true;
    this.prepare(file)
      .then((open) => { if (open) this.openEditor(file, context); })
      .catch((error: unknown) => {
        console.error('Editable Screenshots: the screenshot could not be prepared', error);
        new Notice(strings().openFailed);
      })
      .finally(() => { this.preparing = false; });
  }

  // Before the editor opens: pairs a Screenshot without an Original with one by Fingerprint, settles an Outside edit,
  // and refuses an animated image the plugin did not make. Resolves false when the editor should not open.
  private async prepare(file: TFile): Promise<boolean> {
    const originals = this.originals.of(file.path);
    if (!this.pastedFiles.has(file.path) && !(await originals.exists())) await this.originals.pair(file.path);
    const bytes = await this.app.vault.readBinary(file);
    const fingerprint = await fingerprintOf(bytes);
    const animated = isAnimatedImage(new Uint8Array(bytes));
    let saved = await originals.check(fingerprint);
    if (saved?.from === 'frames') {
      if (!saved.outsideEdit) return true;
      // Also what a plugin version without Screenshot sequences leaves behind when it saves Frame 1 over one.
      const choice = await this.askOutsideEdit(file, 'frames');
      if (choice === null) return false;
      if (choice === 'restore') {
        await originals.restore();
        return true;
      }
      // Still animated, so the editor can't open the changed image either: the Frames stay for a later Restore.
      if (animated) {
        new Notice(strings().animatedRefused);
        return false;
      }
      await originals.dropFrames();
      saved = await originals.check(fingerprint);
    }
    if (animated) {
      new Notice(strings().animatedRefused);
      return false;
    }
    if (!saved?.outsideEdit) return true;
    const choice = await this.askOutsideEdit(file, 'original');
    if (choice === 'keep') await originals.trash();
    if (choice === 'restore') await originals.restore();
    return choice !== null;
  }

  private askOutsideEdit(file: TFile, restoreFrom: RestoreSource): Promise<OutsideEditChoice | null> {
    return new Promise((resolve) => new OutsideEditModal(this.app, strings(), file.name, restoreFrom, resolve).open());
  }

  private openEditor(file: TFile, context: EditContext): void {
    this.editor = new ScreenshotEditor(this.app, file, {
      load: (image) => this.originals.of(image.path).load(),
      save: (image, edited, unchanged) => this.saveScreenshot(image, edited, unchanged, context),
      style: () => this.style(),
      stepStyle: () => defaultStepStyleOf(this.settings),
      setStepStyle: async ({ size, fill, ink }) => {
        Object.assign(this.settings, { stepSize: size, stepColour: fill, stepInkColour: ink });
        await this.saveSettings();
      },
      lineStyle: (tool) => defaultLineStyleOf(this.settings, tool),
      setLineStyle: async (tool, { size, colour }) => {
        this.settings[`${tool}Size`] = size;
        this.settings[`${tool}Colour`] = colour;
        await this.saveSettings();
      },
      pixelation: () => this.settings.pixelation,
      textAreas: () => this.settings.imageText,
      onClosed: () => { this.editor = null; },
    });
    this.editor.open();
  }

  // Pasting a single image saves it as an attachment and opens the editor. Everything else keeps Obsidian's paste.
  private handlePaste(event: ClipboardEvent, editor: Editor, info: MarkdownFileInfo): void {
    const note = info.file;
    if (event.defaultPrevented || !this.settings.openOnPaste || !note) return;
    const files = [...(event.clipboardData?.files ?? [])];
    const extension = files.length === 1 && files[0] ? pastedExtensions.get(files[0].type) : undefined;
    if (!extension || !files[0]) return;
    event.preventDefault();
    void this.pasteScreenshot(files[0], extension, editor, note);
  }

  private async pasteScreenshot(blob: Blob, extension: string, editor: Editor, note: TFile): Promise<void> {
    const { vault, fileManager } = this.app;
    const line = editor.getCursor('from').line;
    let file: TFile;
    try {
      const base = this.settings.renamePasted
        ? screenshotBaseName(note.basename, editor.getValue(), line)
        : pastedImageBaseName(new Date());
      const path = await fileManager.getAvailablePathForAttachment(`${base}.${extension}`, note.path);
      const folder = parentPath(path);
      if (folder && !vault.getFolderByPath(folder)) await vault.createFolder(folder);
      file = await vault.createBinary(path, await blob.arrayBuffer());
      this.pastedFiles.add(file.path);
    } catch (error) {
      console.error('Editable Screenshots: the screenshot could not be pasted', error);
      new Notice(strings().pasteFailed);
      return;
    }
    const link = fileManager.generateMarkdownLink(file, note.path);
    editor.replaceSelection(link.startsWith('!') ? link : `!${link}`);
    this.editScreenshot(file, { notePath: note.path, line });
  }

  // Right-click on an embedded image in reading view or live preview.
  private handleImageMenu(event: MouseEvent): void {
    if (event.defaultPrevented) return;
    // Checked by node type rather than instanceof, which misses an Element of a popout window before Obsidian 1.16.
    const node = event.target as Node | null;
    const target = node?.nodeType === Node.ELEMENT_NODE ? node as Element : null;
    const embed = target?.closest('.internal-embed.image-embed');
    const shot = embed ? this.screenshotForEmbed(embed) : null;
    if (!shot) return;
    const { file, notePath } = shot;
    event.preventDefault();
    new Menu()
      .addItem((item) => item.setTitle(strings().editScreenshot).setIcon('pencil')
        .onClick(() => this.editScreenshot(file, { notePath })))
      .showAtMouseEvent(event);
  }

  // The Screenshot an image embed shows, resolved from the note whose view holds the embed.
  private screenshotForEmbed(embed: Element): EmbeddedScreenshot | null {
    const link = embed.getAttribute('src');
    if (!link) return null;
    const view = this.app.workspace.getLeavesOfType('markdown').map((leaf) => leaf.view)
      .find((candidate) => candidate.containerEl.contains(embed));
    const notePath = (view as { file?: TFile | null } | undefined)?.file?.path ?? '';
    const file = this.app.metadataCache.getFirstLinkpathDest(getLinkpath(link), notePath);
    return this.isScreenshot(file) ? { file, notePath } : null;
  }

  private screenshotAtCursor(editor: Editor, note: TFile): TFile | null {
    const cursor = editor.getCursor();
    const embeds = [...editor.getLine(cursor.line).matchAll(/!\[\[([^\]\n]+?)\]\]/g)];
    const embed = embeds.find((match) => cursor.ch >= match.index && cursor.ch <= match.index + match[0].length) ?? embeds[0];
    const target = embed?.[1]?.split('|')[0];
    if (!target) return null;
    const file = this.app.metadataCache.getFirstLinkpathDest(getLinkpath(target), note.path);
    return this.isScreenshot(file) ? file : null;
  }

  private async saveScreenshot(file: TFile, edited: ScreenshotFrames<EditedFrame>, unchanged: boolean, context: EditContext): Promise<void> {
    if (unchanged) return;
    await this.originals.of(file.path).save(edited);
    await this.renamePastedImage(file, context);
  }

  // An image Obsidian pasted as `Pasted image …` gets its note and heading name when it is first saved.
  private async renamePastedImage(file: TFile, { notePath, line }: EditContext): Promise<void> {
    if (!this.settings.renamePasted || !pastedImageName.test(file.basename)) return;
    const { vault, metadataCache, fileManager } = this.app;
    const embeddedIn = Object.entries(metadataCache.resolvedLinks)
      .find(([path, targets]) => path.endsWith('.md') && targets[file.path])?.[0];
    const note = vault.getFileByPath(notePath ?? '') ?? vault.getFileByPath(embeddedIn ?? '');
    if (!note) return;
    const markdown = await vault.cachedRead(note);
    const at = line ?? markdown.split('\n').findIndex((text) => text.includes(`[[${file.name}`) || text.includes(`[[${file.path}`));
    const base = screenshotBaseName(note.basename, markdown, at);
    const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
    let target = `${folder}${base}.${file.extension}`;
    for (let count = 1; await vault.adapter.exists(target); count++) target = `${folder}${base} ${count}.${file.extension}`;
    await fileManager.renameFile(file, target);
  }

  findOriginalsFolders(name: string): Promise<string[]> {
    return this.originals.findFolders(name);
  }

  findClearOriginals(): Promise<ClearOriginal[]> {
    return this.originals.findClear();
  }

  async burnInOriginals(originals: ClearOriginal[]): Promise<void> {
    const t = strings();
    const { burned, failed } = await this.originals.burnIn(originals);
    new Notice(t.burnDone(burned));
    if (failed) new Notice(t.burnFailed);
  }

  async changeOriginalsFolder(name: string, move: boolean): Promise<void> {
    const t = strings();
    const previous = this.settings.originalsFolder;
    const folders = move ? await this.originals.findFolders(previous) : [];
    this.settings.originalsFolder = name;
    await this.saveSettings();
    if (!move) return;
    this.movingOriginals = true;
    const result = await this.originals.moveFolders(folders, name).finally(() => { this.movingOriginals = false; });
    new Notice(t.moveDone(result.moved));
    if (result.conflicts) new Notice(t.moveConflicts(result.conflicts));
    if (result.failed) new Notice(t.moveFailed);
  }
}
