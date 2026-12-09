import {
  Menu, Modal, Notice, Plugin, Setting, TFile, getLinkpath, type App, type Editor, type MarkdownFileInfo,
  type TAbstractFile,
} from 'obsidian';
import { EditButton, type EmbeddedScreenshot } from './editButton';
import { ScreenshotEditor, type Shot } from './editor';
import { refreshImages } from './embeds';
import {
  baseName, isInOriginalsFolder, originalForMarks, originalPaths, parentPath, pastedExtensions, pastedImageBaseName,
  pastedImageName, screenshotBaseName, screenshotForOriginal, screenshotTypes, type OriginalPaths,
} from './files';
import { fingerprintOf } from './fingerprint';
import { recognitionVersion } from './imageText';
import { strings, type Strings } from './i18n';
import {
  emptyAnnotations, pixelationKey, pixelations, readAnnotations, readRecord, screenshotTextAreas, serializeAnnotations,
  type Annotations, type Rect,
} from './marks';
import { ImageTextIndexer } from './ocr/indexer';
import { confirm, languageErrorMessage, languageName, pickFile } from './ocr/ui';
import { burnPixelation, renderShot, themeFont, type MarkStyle } from './render';
import {
  SettingsTab, defaultLineStyleOf, defaultStepStyleOf, readSettings, storedPixelation, type IndexingState, type LanguageData,
  type Settings, type SettingsHost,
} from './settings';

// How long the Original of a deleted Screenshot waits for the Screenshot to reappear under another name, as an
// outside rename does: Obsidian reports one as a delete followed by a create.
const deleteGrace = 5000;
// How old the index of Fingerprints may get before a miss rebuilds it.
const indexMaxAge = 10_000;
// Per device, not in the synced settings: whether this device is an Indexing device.
const indexingHereKey = 'editable-screenshots-indexing-here';
// The recognitionVersion this device last told the user about (ADR 0010).
const recognitionNoticeKey = 'editable-screenshots-recognition-notice';
const hideImageTextClass = 'editable-screenshots-hide-image-text';

type OutsideEditChoice = 'keep' | 'restore';

// Asks what to do with a Screenshot another program changed after the editor last saved it.
class OutsideEditModal extends Modal {
  private answer: OutsideEditChoice | null = null;

  constructor(app: App, private readonly t: Strings, private readonly name: string,
    private readonly done: (choice: OutsideEditChoice | null) => void) {
    super(app);
  }

  override onOpen(): void {
    const { t } = this;
    this.titleEl.setText(t.outsideTitle);
    this.contentEl.createEl('p', { text: t.outsideBody(this.name) });
    let keep: HTMLButtonElement | undefined;
    new Setting(this.contentEl)
      .addButton((button) => button.setButtonText(t.outsideRestore).onClick(() => this.finish('restore')))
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

interface HeldOriginal {
  paths: OriginalPaths;
  fingerprint: string | null;
  timer: number;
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
  // Originals of deleted Screenshots, by the Screenshot's old path, waiting for it to reappear.
  private readonly heldOriginals = new Map<string, HeldOriginal>();
  // Images that appeared lately, by path, with the time they appeared. An outside rename may be reported with the
  // create before the delete, so the Original of a deleted Screenshot looks for its image among these too.
  private readonly recentCreates = new Map<string, number>();
  // Screenshots pasted in this session: new, so there is no Original to look for.
  private readonly pastedFiles = new Set<string>();
  // Marks JSON by Fingerprint, for finding the Original of a renamed Screenshot or a Screenshot copy.
  private originalIndex: { built: number; entries: Map<string, string> } | null = null;
  private imageText!: ImageTextIndexer;
  private indexingRun: Promise<void> | null = null;
  private indexingState: IndexingState | null = null;
  private readonly indexingListeners = new Set<() => void>();

  override async onload(): Promise<void> {
    const data: unknown = await this.loadData();
    this.settings = readSettings(data);
    this.addSettingTab(new SettingsTab(this.app, this));
    const t = strings();
    this.imageText = new ImageTextIndexer({
      app: this.app,
      indexing: () => this.settings.imageText && this.indexingHere(),
      indexedFolders: () => this.settings.indexedFolders,
      secondLanguage: () => this.settings.imageTextLanguage,
      isScreenshot: (file): file is TFile => this.isScreenshot(file instanceof TFile ? file : null),
      mimeType: (file) => this.mimeType(file),
      textAreas: (file, fingerprint) => this.screenshotTextAreas(file, fingerprint),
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
      if (!this.movingOriginals && this.isScreenshot(file) && !isInOriginalsFolder(oldPath, this.settings.originalsFolder)) {
        void this.moveOriginal(oldPath, file.path);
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
      if (!this.movingOriginals && this.isScreenshot(file)) void this.holdOriginal(file.path);
    }));
    this.app.workspace.onLayoutReady(() => {
      // Pop-outs may already be open when the plugin is enabled.
      this.app.workspace.iterateAllLeaves((leaf) => this.watchWindow(leaf.view.containerEl.doc));
      // Obsidian reports every file as created while the vault loads, so only later ones count.
      this.registerEvent(this.app.vault.on('create', (file) => {
        if (!this.isScreenshot(file)) return;
        const now = Date.now();
        for (const [path, time] of this.recentCreates) if (now - time > deleteGrace) this.recentCreates.delete(path);
        this.recentCreates.set(file.path, now);
        if (this.heldOriginals.size) void this.claimHeldOriginal(file);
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
    const folders = await this.findOriginalsFolders(this.settings.originalsFolder);
    this.settings.pixelation = folders.length ? 'reversible' : 'secure';
    await this.saveSettings();
  }

  override onunload(): void {
    this.editor?.dismiss();
    void this.imageText.destroy();
    // A held Original stays where it is; pairing by Fingerprint still finds it later.
    for (const held of this.heldOriginals.values()) window.clearTimeout(held.timer);
    this.heldOriginals.clear();
    for (const [doc, button] of this.editButtons) {
      doc.body.classList.remove(hideImageTextClass);
      button.destroy();
    }
    this.editButtons.clear();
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
    return screenshotTypes.get(file.extension.toLowerCase()) ?? 'image/png';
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

  // Before the editor opens: pairs a Screenshot without an Original with one by Fingerprint, and settles an
  // Outside edit. Resolves false when the editor should not open.
  private async prepare(file: TFile): Promise<boolean> {
    const { vault } = this.app;
    const { adapter } = vault;
    const paths = originalPaths(file.path, this.settings.originalsFolder);
    if (!(await adapter.exists(paths.image))) {
      if (!this.pastedFiles.has(file.path)) await this.pairWithOriginal(file);
      return true;
    }
    if (!(await adapter.exists(paths.marks))) return true;
    const { fingerprint } = readRecord(await adapter.read(paths.marks));
    // Saved before Fingerprints existed: trusted to match, and fingerprinted on its next save.
    if (!fingerprint || await fingerprintOf(await vault.readBinary(file)) === fingerprint) return true;
    const choice = await new Promise<OutsideEditChoice | null>((resolve) => {
      new OutsideEditModal(this.app, strings(), file.name, resolve).open();
    });
    if (choice === 'keep') await this.trashOriginal(paths);
    if (choice === 'restore') await this.restoreScreenshot(file);
    return choice !== null;
  }

  private openEditor(file: TFile, context: EditContext): void {
    this.editor = new ScreenshotEditor(this.app, file, {
      load: (image) => this.loadScreenshot(image),
      save: (image, shot, state, unchanged) => this.saveScreenshot(image, shot, state, unchanged, context),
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

  // The Text areas a Screenshot's text is read from, in its own pixels; null to read it whole. After an Outside
  // edit the marks no longer describe the image, so it is read whole too.
  private async screenshotTextAreas(file: TFile, fingerprint: string): Promise<Rect[] | null> {
    const { adapter } = this.app.vault;
    const paths = originalPaths(file.path, this.settings.originalsFolder);
    if (!(await adapter.exists(paths.marks))) return null;
    const text = await adapter.read(paths.marks);
    const saved = readRecord(text).fingerprint;
    if (saved && saved !== fingerprint) return null;
    return screenshotTextAreas(readAnnotations(text, { width: Infinity, height: Infinity }));
  }

  private async loadScreenshot(file: TFile): Promise<Shot> {
    const { vault } = this.app;
    const paths = originalPaths(file.path, this.settings.originalsFolder);
    const hasOriginal = await vault.adapter.exists(paths.image);
    const bytes = hasOriginal ? await vault.adapter.readBinary(paths.image) : await vault.readBinary(file);
    const image = await createImageBitmap(new Blob([bytes], { type: this.mimeType(file) }));
    let state: Annotations = emptyAnnotations();
    let burnedAreas: string | null = null;
    if (hasOriginal && await vault.adapter.exists(paths.marks)) {
      const text = await vault.adapter.read(paths.marks);
      state = readAnnotations(text, image, defaultStepStyleOf(this.settings), this.settings.markColour);
      if (readRecord(text).burned) burnedAreas = pixelationKey(state);
    }
    return { bytes, image, hasOriginal, state, burnedAreas };
  }

  // The Original folder may be hidden, which the Vault API does not see, so it goes through the adapter.
  private async saveScreenshot(file: TFile, shot: Shot, state: Annotations, unchanged: boolean, context: EditContext): Promise<void> {
    if (unchanged) return;
    if (!state.crop && !state.marks.length && !state.textAreas.length) {
      // Nothing left to keep apart: the Original becomes the embedded image again.
      await this.app.vault.modifyBinary(file, shot.bytes);
      await this.removeOriginal(file.path);
      shot.hasOriginal = false;
    } else {
      await this.writeScreenshot(file, shot, state);
    }
    await this.renamePastedImage(file, context);
  }

  // Renders first and writes the marks JSON with its Fingerprint last, so a save that fails partway shows up as an
  // Outside edit instead of marks that disagree with the image (ADR 0002).
  private async writeScreenshot(file: TFile, shot: Shot, state: Annotations): Promise<void> {
    const { vault } = this.app;
    const { adapter } = vault;
    const paths = originalPaths(file.path, this.settings.originalsFolder);
    const style = this.style();
    const type = this.mimeType(file);
    const failure = strings().renderFailed;
    const rendered = await renderShot(shot.image, state, style, type, failure);
    let original = shot.hasOriginal ? null : shot.bytes;
    let burned = !pixelations(state).length || shot.burnedAreas === pixelationKey(state);
    if (this.settings.pixelation === 'secure' && !burned) {
      original = await burnPixelation(shot.image, state, style, type, failure);
      burned = true;
    }
    if (!(await adapter.exists(paths.folder))) await adapter.mkdir(paths.folder);
    if (original) await adapter.writeBinary(paths.image, original);
    shot.hasOriginal = true;
    await vault.modifyBinary(file, rendered);
    const fingerprint = await fingerprintOf(rendered);
    await adapter.write(paths.marks, serializeAnnotations(state, { fingerprint, burned }));
    this.originalIndex?.entries.set(fingerprint, paths.marks);
  }

  // Draws the Screenshot again from its Original and marks, discarding an Outside edit.
  private async restoreScreenshot(file: TFile): Promise<void> {
    const shot = await this.loadScreenshot(file);
    try {
      await this.writeScreenshot(file, shot, shot.state);
    } finally {
      shot.image.close();
    }
  }

  // A Screenshot without an Original may be a renamed or copied one: an Original whose Fingerprint matches its
  // bytes is moved to it when its own Screenshot is gone, or copied when that still exists (a Screenshot copy).
  private async pairWithOriginal(file: TFile): Promise<void> {
    const { vault } = this.app;
    const { adapter } = vault;
    const fingerprint = await fingerprintOf(await vault.readBinary(file));
    const marks = await this.findMarksByFingerprint(fingerprint);
    if (!marks) return;
    const folder = parentPath(marks);
    const { files } = await adapter.list(folder);
    const image = originalForMarks(marks, files.map((path) => path.replace(/^\/+/, '')));
    if (!image) return;
    const source = screenshotForOriginal(image);
    const copy = source !== file.path && await adapter.exists(source);
    const to = originalPaths(file.path, this.settings.originalsFolder);
    await this.relocateOriginal({ folder, image, marks }, to, copy ? 'copy' : 'move');
    this.originalIndex?.entries.set(fingerprint, to.marks);
  }

  private async findMarksByFingerprint(fingerprint: string): Promise<string | null> {
    const { adapter } = this.app.vault;
    let index = this.originalIndex ?? await this.buildOriginalIndex();
    let marks = index.entries.get(fingerprint);
    if (marks && !(await adapter.exists(marks))) marks = undefined;
    if (!marks && Date.now() - index.built > indexMaxAge) {
      index = await this.buildOriginalIndex();
      marks = index.entries.get(fingerprint);
    }
    return marks ?? null;
  }

  private async buildOriginalIndex(): Promise<{ built: number; entries: Map<string, string> }> {
    const { adapter } = this.app.vault;
    const entries = new Map<string, string>();
    for (const folder of await this.findOriginalsFolders(this.settings.originalsFolder)) {
      const { files } = await adapter.list(folder);
      for (const file of files) {
        const path = file.replace(/^\/+/, '');
        if (!path.endsWith('.json')) continue;
        const { fingerprint } = readRecord(await adapter.read(path));
        if (fingerprint) entries.set(fingerprint, path);
      }
    }
    this.originalIndex = { built: Date.now(), entries };
    return this.originalIndex;
  }

  // The Screenshot was deleted, or renamed outside Obsidian: its Original waits briefly before going to the trash.
  private async holdOriginal(path: string): Promise<void> {
    const { adapter } = this.app.vault;
    const paths = originalPaths(path, this.settings.originalsFolder);
    if (!(await adapter.exists(paths.image)) && !(await adapter.exists(paths.marks))) return;
    const { fingerprint } = await adapter.exists(paths.marks) ? readRecord(await adapter.read(paths.marks)) : { fingerprint: null };
    if (fingerprint) {
      for (const [created, time] of this.recentCreates) {
        const file = this.app.vault.getFileByPath(created);
        if (Date.now() - time > deleteGrace || !file || file.path === path) continue;
        const to = originalPaths(created, this.settings.originalsFolder);
        if (await adapter.exists(to.image) || await fingerprintOf(await this.app.vault.readBinary(file)) !== fingerprint) continue;
        this.recentCreates.delete(created);
        await this.relocateOriginal(paths, to, 'move');
        this.originalIndex?.entries.set(fingerprint, to.marks);
        return;
      }
    }
    const timer = window.setTimeout(() => {
      this.heldOriginals.delete(path);
      // Back under the same name, as after a Git checkout: nothing to throw away.
      if (this.app.vault.getFileByPath(path)) return;
      void this.trashOriginal(paths);
    }, deleteGrace);
    this.heldOriginals.set(path, { paths, fingerprint, timer });
  }

  // A new image whose bytes match a held Original is the same Screenshot under another name.
  private async claimHeldOriginal(file: TFile): Promise<void> {
    const { vault } = this.app;
    const same = this.heldOriginals.get(file.path);
    if (same) {
      window.clearTimeout(same.timer);
      this.heldOriginals.delete(file.path);
      return;
    }
    const to = originalPaths(file.path, this.settings.originalsFolder);
    if (await vault.adapter.exists(to.image)) return;
    const fingerprint = await fingerprintOf(await vault.readBinary(file));
    for (const [path, held] of this.heldOriginals) {
      if (held.fingerprint !== fingerprint) continue;
      window.clearTimeout(held.timer);
      this.heldOriginals.delete(path);
      await this.relocateOriginal(held.paths, to, 'move');
      this.originalIndex?.entries.set(fingerprint, to.marks);
      return;
    }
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

  private async moveOriginal(oldPath: string, newPath: string): Promise<void> {
    const from = originalPaths(oldPath, this.settings.originalsFolder);
    await this.relocateOriginal(from, originalPaths(newPath, this.settings.originalsFolder), 'move');
  }

  private async relocateOriginal(from: OriginalPaths, to: OriginalPaths, how: 'move' | 'copy'): Promise<void> {
    const { adapter } = this.app.vault;
    try {
      for (const key of ['image', 'marks'] as const) {
        if (from[key] === to[key] || !(await adapter.exists(from[key]))) continue;
        if (!(await adapter.exists(to.folder))) await adapter.mkdir(to.folder);
        if (how === 'copy') await adapter.copy(from[key], to[key]);
        else await adapter.rename(from[key], to[key]);
      }
      if (how === 'move') await this.pruneFolder(from.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved', error);
      new Notice(strings().moveOriginalFailed(baseName(screenshotForOriginal(to.image))));
    }
  }

  // Into the trash Obsidian is set to use, so a deleted Screenshot's marks can still be recovered.
  private async trashOriginal(paths: OriginalPaths): Promise<void> {
    const { vault } = this.app;
    const { adapter } = vault;
    // Not in the public API: the "Deleted files" setting. Anything unknown falls back to the system trash.
    const option = (vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.('trashOption');
    try {
      for (const key of ['image', 'marks'] as const) {
        const path = paths[key];
        if (!(await adapter.exists(path))) continue;
        if (option === 'none') await adapter.remove(path);
        else if (option === 'local') await adapter.trashLocal(path);
        else if (!(await adapter.trashSystem(path))) await adapter.trashLocal(path);
      }
      await this.pruneFolder(paths.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved to the trash', error);
    }
  }

  async findClearOriginals(): Promise<string[]> {
    const { adapter } = this.app.vault;
    const unbounded = { width: Infinity, height: Infinity };
    const clear: string[] = [];
    for (const folder of await this.findOriginalsFolders(this.settings.originalsFolder)) {
      const { files } = await adapter.list(folder);
      for (const file of files) {
        const path = file.replace(/^\/+/, '');
        if (!path.endsWith('.json')) continue;
        const text = await adapter.read(path);
        if (!readRecord(text).burned && pixelations(readAnnotations(text, unbounded)).length) clear.push(path);
      }
    }
    return clear;
  }

  async burnInOriginals(marksPaths: string[]): Promise<void> {
    const { adapter } = this.app.vault;
    const t = strings();
    let burned = 0;
    let failed = false;
    for (const marks of marksPaths) {
      try {
        const { files } = await adapter.list(parentPath(marks));
        const original = originalForMarks(marks, files.map((path) => path.replace(/^\/+/, '')));
        if (!original) continue;
        const type = screenshotTypes.get(original.slice(original.lastIndexOf('.') + 1).toLowerCase()) ?? 'image/png';
        const image = await createImageBitmap(new Blob([await adapter.readBinary(original)], { type }));
        try {
          const text = await adapter.read(marks);
          const state = readAnnotations(text, image, defaultStepStyleOf(this.settings), this.settings.markColour);
          await adapter.writeBinary(original, await burnPixelation(image, state, this.style(), type, t.renderFailed));
          await adapter.write(marks, serializeAnnotations(state, { fingerprint: readRecord(text).fingerprint, burned: true }));
          burned++;
        } finally {
          image.close();
        }
      } catch (error) {
        failed = true;
        console.error(`Editable Screenshots: the pixelation of ${marks} could not be burned in`, error);
      }
    }
    new Notice(t.burnDone(burned));
    if (failed) new Notice(t.burnFailed);
  }

  private async removeOriginal(path: string): Promise<void> {
    const { adapter } = this.app.vault;
    const paths = originalPaths(path, this.settings.originalsFolder);
    try {
      for (const key of ['image', 'marks'] as const) if (await adapter.exists(paths[key])) await adapter.remove(paths[key]);
      await this.pruneFolder(paths.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be deleted', error);
    }
  }

  private async pruneFolder(folder: string): Promise<void> {
    const { adapter } = this.app.vault;
    if (!(await adapter.exists(folder))) return;
    const { files, folders } = await adapter.list(folder);
    // Recursive although the folder is empty: Obsidian's non-recursive rmdir fails on a folder with EISDIR.
    if (!files.length && !folders.length) await adapter.rmdir(folder, true);
  }

  // Every folder with this name, hidden ones included, outside the config folder and Git's.
  async findOriginalsFolders(name: string): Promise<string[]> {
    const { adapter, configDir } = this.app.vault;
    const skip = new Set([configDir, '.git', '.trash', 'node_modules']);
    const found: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      const { folders } = await adapter.list(folder);
      for (const child of folders) {
        const path = child.replace(/^\/+/, '');
        const name_ = baseName(path);
        if (!parentPath(path) && skip.has(name_)) continue;
        if (name_ === name) found.push(path);
        else await walk(path);
      }
    };
    await walk('/');
    return found;
  }

  async changeOriginalsFolder(name: string, move: boolean): Promise<void> {
    const t = strings();
    const previous = this.settings.originalsFolder;
    const folders = move ? await this.findOriginalsFolders(previous) : [];
    this.settings.originalsFolder = name;
    await this.saveSettings();
    if (!move) return;
    const { adapter } = this.app.vault;
    let moved = 0;
    let conflicts = 0;
    let failed = false;
    this.movingOriginals = true;
    try {
      for (const folder of folders) {
        const parent = parentPath(folder);
        const target = parent ? `${parent}/${name}` : name;
        try {
          const { files } = await adapter.list(folder);
          if (!(await adapter.exists(target))) await adapter.mkdir(target);
          for (const file of files) {
            const path = file.replace(/^\/+/, '');
            const destination = `${target}/${baseName(path)}`;
            if (await adapter.exists(destination)) {
              conflicts++;
              continue;
            }
            await adapter.rename(path, destination);
            if (!path.endsWith('.json')) moved++;
          }
          await this.pruneFolder(folder);
        } catch (error) {
          failed = true;
          console.error(`Editable Screenshots: Originals in ${folder} could not be moved`, error);
        }
      }
    } finally {
      this.movingOriginals = false;
    }
    new Notice(t.moveDone(moved));
    if (conflicts) new Notice(t.moveConflicts(conflicts));
    if (failed) new Notice(t.moveFailed);
  }
}
