// The vault, as the Screenshot store's Storage. Originals go through the DataAdapter, because an Originals folder may
// be hidden and Obsidian's file index does not see it; Screenshots go through the Vault and FileManager, so open notes
// redraw them and links follow a rename.
import type { App, TFile } from 'obsidian';
import type { Storage } from './ports';

// The adapter lists paths with a leading slash at the vault's root.
const vaultPath = (path: string) => path.replace(/^\/+/, '');

export class ObsidianStorage implements Storage {
  readonly skippedFolders: ReadonlySet<string>;
  // Screenshots this storage is renaming right now, by their new path, so the plugin can tell its own renames from
  // the user's.
  private readonly renaming = new Set<string>();

  constructor(private readonly app: App) {
    this.skippedFolders = new Set([app.vault.configDir, '.git', '.trash', 'node_modules']);
  }

  /** Whether the vault's rename event for this path comes from a rename the store made. */
  isOwnRename(path: string): boolean {
    return this.renaming.has(path);
  }

  private get adapter() {
    return this.app.vault.adapter;
  }

  exists(path: string): Promise<boolean> {
    return this.adapter.exists(path);
  }

  read(path: string): Promise<string> {
    return this.adapter.read(path);
  }

  readBinary(path: string): Promise<ArrayBuffer> {
    return this.adapter.readBinary(path);
  }

  write(path: string, text: string): Promise<void> {
    return this.adapter.write(path, text);
  }

  writeBinary(path: string, bytes: ArrayBuffer): Promise<void> {
    return this.adapter.writeBinary(path, bytes);
  }

  async list(folder: string): Promise<{ files: string[]; folders: string[] }> {
    const { files, folders } = await this.adapter.list(folder || '/');
    return { files: files.map(vaultPath), folders: folders.map(vaultPath) };
  }

  mkdir(path: string): Promise<void> {
    return this.adapter.mkdir(path);
  }

  rename(from: string, to: string): Promise<void> {
    return this.adapter.rename(from, to);
  }

  copy(from: string, to: string): Promise<void> {
    return this.adapter.copy(from, to);
  }

  remove(path: string): Promise<void> {
    return this.adapter.remove(path);
  }

  // Recursive also for an empty folder: Obsidian's non-recursive rmdir fails on one with EISDIR.
  removeFolder(path: string): Promise<void> {
    return this.adapter.rmdir(path, true);
  }

  async trash(path: string): Promise<void> {
    const { adapter } = this;
    const stat = await adapter.stat(path);
    if (!stat) return;
    // Not in the public API: the "Deleted files" setting. Anything unknown falls back to the system trash.
    const option = (this.app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.('trashOption');
    if (option === 'none') await (stat.type === 'folder' ? adapter.rmdir(path, true) : adapter.remove(path));
    else if (option === 'local') await adapter.trashLocal(path);
    else if (!(await adapter.trashSystem(path))) await adapter.trashLocal(path);
  }

  readScreenshot(path: string): Promise<ArrayBuffer> {
    return this.app.vault.readBinary(this.screenshot(path));
  }

  modifyScreenshot(path: string, bytes: ArrayBuffer): Promise<void> {
    return this.app.vault.modifyBinary(this.screenshot(path), bytes);
  }

  async renameScreenshot(from: string, to: string): Promise<void> {
    this.renaming.add(to);
    try {
      await this.app.fileManager.renameFile(this.screenshot(from), to);
    } finally {
      this.renaming.delete(to);
    }
  }

  private screenshot(path: string): TFile {
    const file = this.app.vault.getFileByPath(path);
    if (!file) throw new Error(`The Screenshot ${path} is gone`);
    return file;
  }
}
