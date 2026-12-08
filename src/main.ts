import {
  Menu, Notice, Plugin, TFile, getLinkpath, type Editor, type MarkdownFileInfo, type TAbstractFile,
} from 'obsidian';
import { EditButton, type EmbeddedScreenshot } from './editButton';
import { ScreenshotEditor, type Shot } from './editor';
import { refreshImages } from './embeds';
import {
  baseName, isInOriginalsFolder, originalPaths, parentPath, pastedExtensions, pastedImageBaseName, pastedImageName,
  screenshotBaseName, screenshotTypes,
} from './files';
import { strings } from './i18n';
import { emptyAnnotations, readAnnotations, serializeAnnotations, type Annotations } from './marks';
import { renderShot, themeFont, type MarkStyle } from './render';
import { SettingsTab, readSettings, type Settings, type SettingsHost } from './settings';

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

  override async onload(): Promise<void> {
    this.settings = readSettings(await this.loadData());
    this.addSettingTab(new SettingsTab(this.app, this));
    const t = strings();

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
      this.editButtons.get(win.doc)?.destroy();
      this.editButtons.delete(win.doc);
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (!this.movingOriginals && this.isScreenshot(file) && !isInOriginalsFolder(oldPath, this.settings.originalsFolder)) {
        void this.moveOriginal(oldPath, file.path);
      }
    }));
    // Obsidian does not redraw an embedded image when its file changes, so a saved Screenshot would keep
    // its old pixels in every open note. The event comes after the file's mtime is updated.
    this.registerEvent(this.app.vault.on('modify', (file) => {
      if (this.isScreenshot(file)) refreshImages(this.editButtons.keys(), this.app.vault.getResourcePath(file));
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      if (!this.movingOriginals && this.isScreenshot(file)) void this.removeOriginal(file.path);
    }));
  }

  override onunload(): void {
    this.editor?.dismiss();
    for (const button of this.editButtons.values()) button.destroy();
    this.editButtons.clear();
  }

  // Right-click menu and Edit button for the embedded images of one window.
  private watchWindow(doc: Document): void {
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
    await this.saveData(this.settings);
  }

  private style(): MarkStyle {
    const { markColour, stepColour, stepInkColour } = this.settings;
    return { mark: markColour, step: stepColour, stepInk: stepInkColour, font: themeFont(activeDocument) };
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
    if (this.editor) return;
    this.editor = new ScreenshotEditor(this.app, file, {
      load: (image) => this.loadScreenshot(image),
      save: (image, shot, state, unchanged) => this.saveScreenshot(image, shot, state, unchanged, context),
      style: () => this.style(),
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

  private async loadScreenshot(file: TFile): Promise<Shot> {
    const { vault } = this.app;
    const paths = originalPaths(file.path, this.settings.originalsFolder);
    const hasOriginal = await vault.adapter.exists(paths.image);
    const bytes = hasOriginal ? await vault.adapter.readBinary(paths.image) : await vault.readBinary(file);
    const image = await createImageBitmap(new Blob([bytes], { type: this.mimeType(file) }));
    let state: Annotations = emptyAnnotations();
    if (hasOriginal && await vault.adapter.exists(paths.marks)) state = readAnnotations(await vault.adapter.read(paths.marks), image);
    return { bytes, image, hasOriginal, state };
  }

  // The Original folder may be hidden, which the Vault API does not see, so it goes through the adapter.
  private async saveScreenshot(file: TFile, shot: Shot, state: Annotations, unchanged: boolean, context: EditContext): Promise<void> {
    if (unchanged) return;
    const { vault } = this.app;
    const { adapter } = vault;
    const paths = originalPaths(file.path, this.settings.originalsFolder);
    if (!state.crop && !state.marks.length) {
      // Nothing left to keep apart: the Original becomes the embedded image again.
      await vault.modifyBinary(file, shot.bytes);
      await this.removeOriginal(file.path);
      shot.hasOriginal = false;
    } else {
      if (!(await adapter.exists(paths.folder))) await adapter.mkdir(paths.folder);
      if (!shot.hasOriginal) await adapter.writeBinary(paths.image, shot.bytes);
      shot.hasOriginal = true;
      await adapter.write(paths.marks, serializeAnnotations(state));
      const rendered = await renderShot(shot.image, state, this.style(), this.mimeType(file), strings().renderFailed);
      await vault.modifyBinary(file, rendered);
    }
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

  private async moveOriginal(oldPath: string, newPath: string): Promise<void> {
    const { adapter } = this.app.vault;
    const from = originalPaths(oldPath, this.settings.originalsFolder);
    const to = originalPaths(newPath, this.settings.originalsFolder);
    try {
      for (const key of ['image', 'marks'] as const) {
        if (from[key] === to[key] || !(await adapter.exists(from[key]))) continue;
        if (!(await adapter.exists(to.folder))) await adapter.mkdir(to.folder);
        await adapter.rename(from[key], to[key]);
      }
      await this.pruneFolder(from.folder);
    } catch (error) {
      console.error('Editable Screenshots: the Original could not be moved', error);
      new Notice(strings().moveOriginalFailed(baseName(newPath)));
    }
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
    if (!files.length && !folders.length) await adapter.rmdir(folder, false);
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
