import {
  MarkdownView, Menu, Modal, Notice, Plugin, Setting, TFile, getLanguage, type App, type Editor, type MarkdownFileInfo,
  type TAbstractFile,
} from 'obsidian';
import { EditButton, type EmbeddedScreenshot } from './editButton';
import { CaptionDestinationChanged, CaptionInsertFailed, locateCaption, prepareCaption, type Caption } from './caption';
import { draftAttachment, draftScreenshot, takePastedImage, type Destination } from './draft';
import { ComparisonPicker } from './comparisonPicker';
import { loadComparison, verifySources } from './comparisonSources';
import { ScreenshotEditor, type EditorHost, type NoteImage, type NoteImageGroup } from './editor';
import { EditorPreferences } from './editorPreferences';
import { EmbedChanged, saveLocalEdit, type EditScope } from './editScope';
import { EmbedLocations } from './embedLocation';
import { Embeds, refreshImages, type EmbedTarget } from './embeds';
import { ExportModal, type ExportOptions } from './exportModal';
import { DetailsModal } from './detailsModal';
import { prepareGuide } from './portableExport';
import { guideItems, stepSuggestion } from './guide';
import { GuideReview } from './guideReview';
import { DocumentationModal } from './templateModal';
import { MarkClipboard } from './markClipboard';
import { ObsidianNotes } from './obsidianNotes';
import { framePickerNotes, listOnce } from './noteImages';
import { baseName, pastedImageName, screenshotBaseName } from './files';
import { fingerprintOf } from './fingerprint';
import { strings, type Strings } from './i18n';
import { ImageTextIndexer } from './ocr/indexer';
import { IndexingRun } from './ocr/indexingRun';
import { obsidianIndexingUi } from './ocr/ui';
import { themeFont, type MarkStyle } from './render';
import { CanvasRenderer } from './store/canvas';
import { ScreenshotsView, screenshotsView, showScreenshots } from './screenshotsView';
import { framesPaths, isSequenceRecord, originalForMarks, originalPaths, screenshotForFrames, screenshotForOriginal } from './store/layout';
import { ObsidianStorage } from './store/obsidian';
import { OriginalPairing, type Clock } from './store/pairing';
import { ScreenshotStore, StoreError, type EditedScreenshot, type RestoreSource } from './store/store';
import { isAnimatedImage } from './webp';
import {
  SettingsTab, defaultLineStyleOf, defaultStepStyleOf, readSettings, storedPixelation,
  type Settings, type SettingsHost,
} from './settings';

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

export default class EditableScreenshots extends Plugin implements SettingsHost {
  override settings!: Settings;
  preferences!: EditorPreferences;
  private readonly markClipboard = new MarkClipboard();
  private editor: ScreenshotEditor | null = null;
  private comparisonPicker?: ComparisonPicker;
  private guide: GuideReview | null = null;
  private documentation?: DocumentationModal;
  private exporting?: ExportModal;
  // One per open window, popouts included: its keys are every window the plugin watches.
  private readonly editButtons = new Map<Document, EditButton>();
  // A Screenshot is being checked for its Original before the editor opens.
  private preparing = false;
  // Screenshots pasted in this session: new, so there is no Original to look for.
  private readonly pastedFiles = new Set<string>();
  private storage!: ObsidianStorage;
  // Every Original, marks JSON and Frame of the vault's Screenshots.
  store!: ScreenshotStore;
  // Keeps each Screenshot's Original with it as Screenshots are renamed, deleted and created.
  private pairing!: OriginalPairing;
  /** Which notes embed a Screenshot, and which Screenshots a note embeds. */
  private embeds!: Embeds;
  private notes!: ObsidianNotes;
  private readonly locations = new EmbedLocations();
  private menuShot: EmbeddedScreenshot | null = null;
  private imageText!: ImageTextIndexer;
  /** Index embedded images, Stop, Remove image text, Language data and whether this device indexes. */
  indexing!: IndexingRun;

  override async onload(): Promise<void> {
    const data: unknown = await this.loadData();
    this.settings = readSettings(data);
    this.preferences = new EditorPreferences(this.app);
    this.storage = new ObsidianStorage(this.app);
    this.store = new ScreenshotStore(this.storage, new CanvasRenderer(() => this.style()), () => ({
      originalsFolder: this.settings.originalsFolder,
      previousOriginalsFolders: this.settings.previousOriginalsFolders,
      pixelation: this.settings.pixelation,
      stepFallback: defaultStepStyleOf(this.settings),
      legacyLineColour: this.settings.markColour,
    }));
    this.notes = new ObsidianNotes(this.app);
    this.embeds = new Embeds(this.notes, (path) => this.store.isScreenshot(path));
    const clock: Clock = {
      now: () => Date.now(),
      setTimeout: (run, delay) => window.setTimeout(run, delay),
      clearTimeout: (handle) => window.clearTimeout(handle),
    };
    this.pairing = new OriginalPairing({
      store: this.store,
      clock,
      isOwnChange: (path) => this.storage.isOwnChange(path),
      onMoveFailed: (path) => new Notice(strings().moveOriginalFailed(baseName(path))),
    });
    const t = strings();
    this.imageText = new ImageTextIndexer({
      store: this.store,
      notes: this.notes,
      embeds: this.embeds,
      clock,
      indexing: () => this.settings.imageText && this.indexing.here(),
      indexedFolders: () => this.settings.indexedFolders,
      secondLanguage: () => this.settings.imageTextLanguage,
      appLanguage: () => getLanguage(),
      areasOnly: () => this.settings.textAreasOnly,
      onCleanupFailed: (note) => new Notice(strings().imageTextCleanupFailed(note)),
    });
    this.indexing = new IndexingRun({
      indexer: this.imageText,
      ui: obsidianIndexingUi(this, strings),
      strings,
      imageText: () => this.settings.imageText,
      indexedFolders: () => this.settings.indexedFolders,
    });
    // After the Indexing run: the tab follows its progress from the start.
    this.addSettingTab(new SettingsTab(this.app, this));
    this.registerView(screenshotsView, leaf => new ScreenshotsView(leaf, t, {
      notes: this.notes, embeds: this.embeds, store: this.store,
      originalsFolder: () => this.settings.originalsFolder,
      read: path => this.store.finishedImage(path),
      edit: (file, target) => this.editScreenshot(file, target),
      details: file => this.showDetails(file),
    }));
    this.addCommand({ id: 'browse-screenshots', name: t.browseScreenshots, callback: () => showScreenshots(this.app) });
    this.addCommand({ id: 'index-embedded-images', name: t.indexImages, callback: () => void this.indexing.start() });
    this.addCommand({
      id: 'stop-indexing',
      name: t.stopIndexing,
      checkCallback: (checking) => {
        if (!this.indexing.running) return false;
        if (!checking) this.indexing.stop();
        return true;
      },
    });
    this.addCommand({ id: 'remove-image-text', name: t.removeImageText, callback: () => void this.indexing.remove() });
    this.addCommand({ id: 'import-language-data', name: t.importLanguageData, callback: () => void this.indexing.importLanguageData() });
    this.registerMarkdownPostProcessor((el, context) => this.locations.register(el, context));
    this.registerEvent(this.app.metadataCache.on('resolved', () => this.editor?.refreshUsage()));
    this.registerEvent(this.app.metadataCache.on('changed', (file) => this.imageText.noteChanged(file.path)));

    this.addCommand({
      id: 'create-screenshot-comparison', name: t.createComparison,
      editorCheckCallback: (checking, editor, info) => {
        const note = info.file;
        if (!note || this.editor || this.guide || this.documentation || this.preparing || this.comparisonPicker) return false;
        if (checking) return true;
        const target = this.draftDestination(editor, info, note);
        this.comparisonPicker = new ComparisonPicker(this.app, t, this.store, sources => {
          this.comparisonPicker = undefined;
          if (!sources) return;
          if (!target.current()) {
            new Notice(t.pasteDestinationChanged);
            return;
          }
          const draft = draftAttachment('png', note.basename, this.store, target, () => verifySources(this.store, sources));
          this.openEditor({
            ...draft,
            comparisonSources: sources.map(source => source.label),
            load: () => loadComparison(this.store, sources, t.comparisonCaptions),
            save: async (edited, _unchanged, _scope, caption) => { this.pastedFiles.add(await draft.save(edited, caption)); },
            noteImages: async () => [],
            caption: { note: note.path, prefix: draft.captionPrefix },
          });
        });
        this.comparisonPicker.open();
        return true;
      },
    });
    for (const [id, name, initialAction] of [
      ['edit-screenshot', t.editScreenshot, undefined],
      ['write-screenshot-caption', t.writeCaption, 'caption'],
      ['use-documentation-template', t.useTemplate, 'template'],
      ['write-screenshot-instructions', t.writeInstructions, 'instructions'],
      ['extract-screenshot-text', t.extractCommand, 'extract'],
      ['replace-screenshot', t.replaceScreenshot, 'replace'],
      ['add-frame-to-screenshot', t.addFrameToScreenshot, 'frame'],
    ] as const) {
      this.addCommand({
        id, name,
        editorCheckCallback: (checking, editor, info) => {
          if (!info.file || this.editor || this.guide || this.documentation || this.preparing) return false;
          const cursor = editor.getCursor();
          if (!editor.getLine(cursor.line).includes('![')) return false;
          const shot = this.embeds.atCursor(info.file.path, editor.getValue(), cursor);
          if (!shot) return false;
          const file = this.app.vault.getFileByPath(shot.path);
          if (!file) return false;
          if (initialAction === 'replace') {
            const frames = framesPaths(originalPaths(shot.path, this.settings.originalsFolder));
            if (frames && this.app.vault.getFileByPath(frames.record)) return false;
          }
          if (checking) return true;
          if (initialAction === 'template') this.previewGuide(file, shot.target, editor.getValue());
          else this.editScreenshot(file, shot.target, { initialAction });
          return true;
        },
      });
    }

    for (const [id, name, mode] of [
      ['export-documentation', t.exportDocumentation, 'animated'],
      ['export-documentation-for-print', t.exportPrint, 'stills'],
    ] as const) {
      // Only a jump from review resumes this command. Never retain a report, note text or directory handle.
      const paused = new WeakMap<TFile, ExportOptions>();
      this.addCommand({
        id, name,
        checkCallback: (checking) => {
          const view = this.app.workspace.getActiveViewOfType(MarkdownView);
          if (!view?.file || this.exporting || this.guide || this.editor || this.documentation || this.preparing) return false;
          if (checking) return true;
          const note = view.file;
          const { path } = note;
          const resume = paused.get(note);
          paused.delete(note);
          this.exporting = new ExportModal(this.app, t, {
            mode, resume,
            guide: async () => prepareGuide(path, this.notes.liveText(path) ?? await this.notes.read(path),
              (link) => this.notes.resolve(link, path), this.settings.originalsFolder, t, this.settings.previousOriginalsFolders),
            inventory: (source) => this.store.sequenceInventory(source),
            inspect: (source, missing) => this.store.inspectForExport(source, missing),
            reviewStatus: source => this.store.details.read(source),
            returnToGuide: (position, options) => {
              if (view.file !== note || note.path !== path) return;
              paused.set(note, options);
              this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
              if (!position) return;
              if (view.getMode() === 'source') {
                const { editor } = view;
                editor.setCursor(position);
                editor.scrollIntoView({ from: position, to: position }, true);
                editor.focus();
              } else view.setEphemeralState({ line: position.line });
            },
            read: (source) => this.store.finishedImage(source),
            closed: () => { this.exporting = undefined; },
          });
          this.exporting.open();
          return true;
        },
      });
    }

    this.addCommand({
      id: 'review-screenshots-in-note',
      name: t.reviewGuide,
      checkCallback: (checking) => {
        const note = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!note || this.guide || this.editor || this.preparing) return false;
        if (!checking) {
          this.guide = new GuideReview(this.app, t, {
            name: note.basename,
            read: async () => guideItems(this.embeds, note.path, this.notes.liveText(note.path) ?? await this.notes.read(note.path)),
            isSequence: (path) => this.store.isSequence(path),
            edit: (file, guide) => this.editScreenshot(file, guide.item.target, { guide }),
            closed: () => { this.guide = null; },
          });
          this.guide.open();
        }
        return true;
      },
    });

    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (this.isScreenshot(file)) {
        const target = this.menuShot?.file === file ? this.menuShot.target : undefined;
        menu.addItem((item) => item.setTitle(t.editScreenshot).setIcon('pencil').onClick(() => this.editScreenshot(file, target?.())));
        menu.addItem(item => item.setTitle(t.screenshotDetails).setIcon('clipboard-check').onClick(() => this.showDetails(file)));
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
      this.editor?.sourceChanged(oldPath);
      if (file instanceof TFile) this.imageText.noteRenamed(oldPath, file.path);
      if (this.isScreenshot(file)) this.imageText.screenshotRenamed(oldPath, file.path);
      if (file instanceof TFile) this.pairing.renamed(oldPath, file.path);
    }));
    // Obsidian does not redraw an embedded image when its file changes, so a saved Screenshot would keep
    // its old pixels in every open note. The event comes after the file's mtime is updated.
    this.registerEvent(this.app.vault.on('modify', (file) => {
      this.editor?.sourceChanged(file.path);
      this.recordChanged(file);
      if (!this.isScreenshot(file)) return;
      refreshImages(this.editButtons.keys(), this.app.vault.getResourcePath(file));
      // Saved in the editor, changed outside it, or arrived through sync: its text may have changed too.
      void this.imageText.screenshotChanged(file.path);
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.editor?.sourceChanged(file.path);
      if (file instanceof TFile) this.pairing.deleted(file.path);
    }));
    this.app.workspace.onLayoutReady(() => {
      // Pop-outs may already be open when the plugin is enabled.
      this.app.workspace.iterateAllLeaves((leaf) => this.watchWindow(leaf.view.containerEl.doc));
      // Obsidian reports every file as created while the vault loads, so only later ones count.
      this.registerEvent(this.app.vault.on('create', (file) => {
        this.recordChanged(file);
        if (!this.isScreenshot(file)) return;
        this.pairing.created(file.path);
        void this.imageText.screenshotChanged(file.path);
      }));
      if (storedPixelation(data) === null) void this.choosePixelation();
      this.imageText.learnEmbeds();
      void this.indexing.announceBetterRecognition();
    });
  }

  // An install that already has Originals keeps Reversible pixelation, so its behaviour does not change unasked.
  private async choosePixelation(): Promise<void> {
    const folders = await this.store.originalsFolders(this.settings.originalsFolder);
    this.settings.pixelation = folders.length ? 'reversible' : 'secure';
    await this.saveSettings();
  }

  override onunload(): void {
    this.comparisonPicker?.close();
    this.exporting?.close();
    this.documentation?.close();
    this.guide?.close();
    this.editor?.dismiss();
    void this.imageText.destroy();
    this.pairing.dispose();
    for (const [doc, button] of this.editButtons) {
      doc.body.classList.remove(hideImageTextClass);
      button.destroy();
    }
    this.editButtons.clear();
  }

  private watchWindow(doc: Document): void {
    if (this.editButtons.has(doc)) return;
    this.updateImageTextVisibility(doc);
    // Obsidian can handle the event first and fire file-menu with just the file. Capture the clicked embed
    // for that event only, so a subsequent file-explorer menu never inherits a note selection.
    this.registerDomEvent(doc, 'contextmenu', (event) => {
      const node = event.target as Node | null;
      const embed = node?.nodeType === Node.ELEMENT_NODE
        ? (node as Element).closest<HTMLElement>('.internal-embed.image-embed') : null;
      this.menuShot = embed ? this.screenshotForEmbed(embed) : null;
      window.setTimeout(() => { this.menuShot = null; }, 0);
    }, { capture: true });
    this.registerDomEvent(doc, 'contextmenu', (event) => this.handleImageMenu(event));
    const button = new EditButton(doc, {
      enabled: () => this.settings.editButton && !this.editor && !this.guide,
      screenshotFor: (embed) => this.screenshotForEmbed(embed),
      open: ({ file, target }) => this.editScreenshot(file, target?.()),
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
    for (const { view } of this.app.workspace.getLeavesOfType(screenshotsView)) {
      if (view instanceof ScreenshotsView) view.settingsChanged();
    }
    await this.saveData(this.settings);
  }

  private updateImageTextVisibility(doc: Document): void {
    doc.body.classList.toggle(hideImageTextClass, !this.settings.showImageTextInReadingView);
  }

  private style(): MarkStyle {
    return { font: themeFont(activeDocument) };
  }

  // An image the editor can open: not an Original itself.
  private isScreenshot(file: TAbstractFile | null): file is TFile {
    return file instanceof TFile && this.store.isScreenshot(file.path);
  }

  // Sync may deliver only the changed Text recognition areas, with identical Screenshot bytes.
  private recordChanged(file: TAbstractFile): void {
    if (!(file instanceof TFile) || file.extension !== 'json' || !file.parent) return;
    const folder = this.settings.originalsFolder;
    let path: string;
    if (file.parent.name === folder) {
      const original = originalForMarks(file.path, file.parent.children.map((child) => child.path));
      if (!original) return;
      path = screenshotForOriginal(original);
    } else if (file.parent.parent?.name === folder && isSequenceRecord(file.path)) {
      path = screenshotForFrames(file.path);
    } else return;
    this.editor?.sourceChanged(path);
    if (this.app.vault.getFileByPath(path)) void this.imageText.screenshotChanged(path);
  }

  // Preview directly from the live note. Even pairing an Original waits until the author actually edits the image.
  private previewGuide(file: TFile, target: EmbedTarget, text: string): void {
    const t = strings();
    const { note } = target;
    const path = file.path;
    try {
      const { prefix, selected } = locateCaption(text, target, path, (link) => this.notes.resolve(link, note));
      this.documentation = new DocumentationModal(this.app, t, this.settings.documentationTemplates, {
        note, prefix, screenshot: selected.original, title: file.basename, instructions: '',
        recognizedText: () => this.imageText.recognizedText(note, path),
        insert: async (caption) => {
          const insert = await prepareCaption(this.notes, target, path, caption);
          await insert(path);
          return true;
        },
      }, () => { this.documentation = undefined; });
      this.documentation.open();
    } catch (error) {
      if (!(error instanceof CaptionDestinationChanged)) throw error;
      new Notice(t.captionChanged);
    }
  }

  editScreenshot(file: TFile, target?: EmbedTarget, { guide, initialAction }: Pick<EditorHost, 'guide' | 'initialAction'> = {}): void {
    if (this.editor || this.preparing || (this.guide && !guide)) return;
    this.preparing = true;
    this.prepare(file)
      .then((open) => {
        if (open && (!guide || this.guide)) this.openEditor({
          name: file.name,
          sourcePath: file.path,
          draft: false,
          guide,
          initialAction,
          load: () => this.store.load(file.path),
          suggestStep: target ? async () => {
            const text = this.notes.liveText(target.note) ?? await this.notes.read(target.note);
            return stepSuggestion(this.embeds, this.store, text, { target, path: file.path });
          } : undefined,
          caption: target?.selected ? {
            note: target.note,
            screenshot: target.selected.original,
            recognizedText: () => this.imageText.recognizedText(target.note, file.path),
            prefix: async () => {
              const text = this.notes.liveText(target.note) ?? await this.notes.read(target.note);
              return locateCaption(text, target, file.path, (link) => this.notes.resolve(link, target.note)).prefix;
            },
          } : undefined,
          save: (edited, unchanged, scope, caption) => this.saveScreenshot(file, edited, unchanged, scope, target, caption),
          noteImages: () => this.noteFrameImages(file, target?.note),
          replacementImages: () => this.app.vault.getFiles().filter((candidate) => candidate !== file && this.isScreenshot(candidate)),
          usage: () => this.usageFor(file, target),
        });
      })
      .catch((error: unknown) => {
        console.error('Editable Screenshots: the screenshot could not be prepared', error);
        new Notice(error instanceof StoreError && error.kind === 'unsupported' ? strings().unsupportedFormat : strings().openFailed);
      })
      .finally(() => {
        this.preparing = false;
        if (!this.editor) guide?.done(0);
      });
  }

  // Before the editor opens: pairs a Screenshot without an Original with one by Fingerprint, settles an Outside edit,
  // and refuses an animated image the plugin did not make. Resolves false when the editor should not open.
  private async prepare(file: TFile): Promise<boolean> {
    let opened = await this.store.open(file.path, { pasted: this.pastedFiles.has(file.path) });
    while (opened.kind === 'outside-edit') {
      const choice = await this.askOutsideEdit(file, opened.restoreFrom);
      if (choice === null) return false;
      if (choice === 'restore') {
        await this.store.restore(file.path);
        return true;
      }
      opened = await this.store.keep(file.path, opened.restoreFrom);
    }
    if (opened.kind === 'unsupported') {
      new Notice(strings().unsupportedFormat);
      return false;
    }
    if (opened.kind === 'animated') {
      new Notice(strings().animatedRefused);
      return false;
    }
    return true;
  }

  private askOutsideEdit(file: TFile, restoreFrom: RestoreSource): Promise<OutsideEditChoice | null> {
    return new Promise((resolve) => new OutsideEditModal(this.app, strings(), file.name, restoreFrom, resolve).open());
  }

  private openEditor(source: Pick<EditorHost,
    'name' | 'sourcePath' | 'draft' | 'load' | 'save' | 'noteImages' | 'usage' | 'replacementImages'
    | 'guide' | 'initialAction' | 'suggestStep' | 'caption' | 'comparisonSources'>): void {
    this.editor = new ScreenshotEditor(this.app, {
      ...source,
      templates: this.settings.documentationTemplates,
      instructionFormat: this.settings.instructionFormat,
      extract: (pixels, signal) => this.imageText.extract(pixels, signal),
      preferences: this.preferences,
      markClipboard: this.markClipboard,
      presets: {
        list: () => this.settings.annotationPresets,
        save: async (annotationPresets) => {
          await this.saveData({ ...this.settings, annotationPresets });
          this.settings.annotationPresets = annotationPresets;
        },
      },
      noteFrame: ({ file: image, fingerprint }) => this.store.frameFromNoteImage(image.path, fingerprint),
      frameFromBytes: (bytes, type) => this.store.frameFromBytes(bytes, type),
      copyFrame: (shot) => this.store.copyOf(shot),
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
      textAreasOnly: () => this.settings.imageText && this.settings.textAreasOnly,
      onClosed: () => { this.editor = null; },
    });
    this.editor.open();
  }

  // The Note images the Add Frame picker offers for `current`, by note; see framePickerNotes for which notes.
  private async noteFrameImages(current: TFile | null, openedFrom?: string): Promise<NoteImageGroup[]> {
    const { vault, workspace } = this.app;
    const opened = openedFrom ? vault.getFileByPath(openedFrom) : null;
    const embedding = opened || !current ? [] : this.embeds.notesEmbedding(current.path);
    const paths = framePickerNotes(opened?.path ?? null, workspace.getActiveFile()?.path ?? null, embedding);
    const notes = paths.flatMap((path) => vault.getFileByPath(path) ?? []);
    const groups: NoteImageGroup[] = [];
    for (const note of notes) groups.push({ note, items: await this.noteImagesIn(note, current) });
    return listOnce(groups, ({ file }) => file.path);
  }

  private async noteImagesIn(note: TFile, current: TFile | null): Promise<NoteImage[]> {
    const { vault } = this.app;
    const images: NoteImage[] = [];
    for (const path of this.embeds.screenshotsIn(note.path)) {
      const file = vault.getFileByPath(path);
      if (!file || path === current?.path) continue;
      try {
        // A Frame must be a still image. Inspect the displayed file, including for plugin-made sequences.
        const bytes = await vault.readBinary(file);
        if (!isAnimatedImage(new Uint8Array(bytes))) images.push({ file, fingerprint: await fingerprintOf(bytes) });
      } catch (error) {
        console.warn('Editable Screenshots: an embedded image could not be read', error);
      }
    }
    return images;
  }

  // Review a single pasted image in memory. Everything else keeps Obsidian's paste.
  private handlePaste(event: ClipboardEvent, editor: Editor, info: MarkdownFileInfo): void {
    const note = info.file;
    if (!note) return;
    const image = takePastedImage(event, this.settings.openOnPaste ? 'draft' : 'ordinary');
    if (!image) return;
    if (this.editor || this.guide || this.preparing) {
      new Notice(strings().pasteFailed);
      return;
    }
    const notePath = note.path;
    const insertion = { note: notePath, ...editor.getCursor('from') };
    const draft = draftScreenshot(image.blob, image.extension, this.settings.renamePasted ? note.basename : null,
      this.store, this.draftDestination(editor, info, note));
    this.openEditor({
      ...draft,
      caption: { note: notePath, prefix: draft.captionPrefix },
      suggestStep: () => stepSuggestion(this.embeds, this.store, editor.getValue(), insertion),
      save: async (edited, _unchanged, _scope, caption) => { this.pastedFiles.add(await draft.save(edited, caption)); },
      noteImages: () => this.noteFrameImages(null, notePath),
    });
  }

  private draftDestination(editor: Editor, info: MarkdownFileInfo, note: TFile): Destination {
    const { vault, fileManager } = this.app;
    const notePath = note.path;
    const viewEditor = info.editor;
    return {
      editor,
      current: () => info.file === note && (!viewEditor || info.editor === editor) && vault.getFileByPath(notePath) === note,
      availablePath: (name) => fileManager.getAvailablePathForAttachment(name, notePath),
      ensureFolder: async (folder) => {
        if (!vault.getFolderByPath(folder)) await vault.createFolder(folder);
      },
      link: (path) => {
        const file = vault.getFileByPath(path);
        if (!file) throw new Error('The saved attachment could not be found');
        return fileManager.generateMarkdownLink(file, notePath);
      },
    };
  }

  // Right-click on an embedded image in reading view or live preview.
  private handleImageMenu(event: MouseEvent): void {
    if (event.defaultPrevented || !this.menuShot) return;
    const { file, target } = this.menuShot;
    event.preventDefault();
    new Menu()
      .addItem((item) => item.setTitle(strings().editScreenshot).setIcon('pencil')
        .onClick(() => this.editScreenshot(file, target?.())))
      .addItem(item => item.setTitle(strings().screenshotDetails).setIcon('clipboard-check').onClick(() => this.showDetails(file)))
      .showAtMouseEvent(event);
  }

  private showDetails(file: TFile): void {
    new DetailsModal(this.app, strings(), this.store, file, () => this.detailsChanged(file.path)).open();
  }

  // Hidden Originals folders don't emit vault events.
  private detailsChanged(path: string): void {
    for (const { view } of this.app.workspace.getLeavesOfType(screenshotsView)) {
      if (view instanceof ScreenshotsView) view.detailsChanged(path);
    }
  }

  // The Screenshot an image embed shows, resolved from the note whose view holds the embed.
  private screenshotForEmbed(embed: HTMLElement): EmbeddedScreenshot | null {
    const link = embed.getAttribute('src');
    if (!link) return null;
    const view = this.app.workspace.getLeavesOfType('markdown').map((leaf) => leaf.view)
      .find((candidate): candidate is MarkdownView => candidate instanceof MarkdownView && candidate.containerEl.contains(embed));
    const note = view?.file?.path;
    const path = this.embeds.screenshotFor(link, note ?? '');
    const file = path ? this.app.vault.getFileByPath(path) : null;
    if (!file) return null;
    if (!view || !note) return { file };
    const location = this.locations.locate(embed, view.editor, note, (src) => this.embeds.screenshotFor(src, note) === path);
    const text = view.getViewData();
    return { file, target: () => this.embeds.rendered(note, text, file.path, location) };
  }

  private usageFor(file: TFile, target?: EmbedTarget) {
    return this.embeds.usage(file.path, target, target && this.notes.liveText(target.note));
  }

  private async saveScreenshot(
    file: TFile, edited: EditedScreenshot, unchanged: boolean, scope: EditScope, target?: EmbedTarget, caption?: Caption,
  ): Promise<void> {
    if (caption && !target) throw new CaptionDestinationChanged();
    const insert = caption && target ? await prepareCaption(this.notes, target, file.path, caption) : undefined;
    if (unchanged) return insert?.(file.path);
    if (scope !== 'everywhere') {
      if (!target) throw new EmbedChanged();
      const copy = await saveLocalEdit(this.store, this.notes, file.path, edited, target, scope, caption);
      this.imageText.copyEmbedded(target.note, copy);
      return;
    }
    const { path, reviewVersions } = await this.store.save(file.path, edited);
    if (reviewVersions) {
      this.detailsChanged(path);
      const t = strings();
      // Keep the file identity through an automatic rename after this save.
      const saved = this.app.vault.getFileByPath(path);
      const notice = new Notice(t.earlierVersions(reviewVersions), 12000);
      notice.messageEl.createEl('button', { cls: 'es-review-earlier', text: t.reviewEarlier }).addEventListener('click', () => {
        notice.hide();
        if (saved && this.app.vault.getFileByPath(saved.path) === saved) this.showDetails(saved);
        else new Notice(t.detailsChanged);
      });
    }
    try {
      await insert?.(path);
    } catch (cause) {
      // The shared image is already committed. Keep the editor open with the author's draft.
      throw new CaptionInsertFailed('Image saved but caption insertion failed', { cause });
    } finally {
      // Clear stale OCR even if a concurrent note edit prevented caption insertion.
      await this.imageText.screenshotChanged(path);
    }
    if (!edited.replacement) {
      try {
        await this.renamePastedImage(this.app.vault.getFileByPath(path) ?? file, target);
      } catch (error) {
        // Retrying a completed insertion would duplicate the author's caption.
        if (!insert) throw error;
        console.error('Editable Screenshots: automatic rename failed', error);
        new Notice(strings().captionRenameFailed);
      }
    }
  }

  // An image Obsidian pasted as `Pasted image …` gets its note and heading name when it is first saved.
  private async renamePastedImage(file: TFile, selection?: EmbedTarget): Promise<void> {
    if (!this.settings.renamePasted || !pastedImageName.test(file.basename)) return;
    const { vault, fileManager } = this.app;
    const usage = this.usageFor(file, selection);
    if (usage.ambiguous) return;
    const path = selection?.note ?? usage.notes[0]?.note;
    const note = path && vault.getFileByPath(path);
    if (!note) return;
    const markdown = this.notes.liveText(note.path) ?? await vault.cachedRead(note);
    const at = usage.selected?.line ?? usage.notes[0]?.occurrences[0]?.line ?? -1;
    const base = screenshotBaseName(note.basename, markdown, at);
    const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
    let target = `${folder}${base}.${file.extension}`;
    for (let count = 1; await vault.adapter.exists(target); count++) target = `${folder}${base} ${count}.${file.extension}`;
    await fileManager.renameFile(file, target);
  }
}
