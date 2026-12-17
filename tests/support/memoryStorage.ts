// A vault held in memory, for testing the Screenshot store without Obsidian. It is strict where Obsidian is: writing
// into a folder that does not exist, or reading a file that does not, throws.
import type { Storage } from '../../src/store/ports';

const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0));

export type Operation =
  | 'read' | 'readBinary' | 'write' | 'writeBinary' | 'mkdir' | 'rename' | 'copy' | 'remove' | 'removeFolder' | 'trash'
  | 'createScreenshot' | 'modifyScreenshot' | 'renameScreenshot';

export class MemoryStorage implements Storage {
  readonly skippedFolders = new Set(['.obsidian']);
  readonly files = new Map<string, Uint8Array | string>();
  readonly folders = new Set<string>(['']);
  /** Every path that went to the trash, in order. */
  readonly trashed: string[] = [];
  /** Throws the first time an operation matches, then lets everything through again. */
  private failure: ((operation: Operation, path: string) => boolean) | null = null;

  /** Puts a file in place for a test, with every folder above it. */
  put(path: string, content: Uint8Array | string): void {
    for (let folder = parentOf(path); folder && !this.folders.has(folder); folder = parentOf(folder)) this.folders.add(folder);
    this.files.set(path, typeof content === 'string' ? content : Uint8Array.from(content));
  }

  failOnce(when: (operation: Operation, path: string) => boolean): void {
    this.failure = when;
  }

  /** Every file and its content, for comparing the vault before and after. */
  snapshot(): Record<string, string> {
    const entries = [...this.files].map(([path, content]): [string, string] => [
      path, typeof content === 'string' ? content : Buffer.from(content).toString('hex'),
    ]);
    return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  bytes(path: string): Uint8Array {
    const content = this.files.get(path);
    if (!(content instanceof Uint8Array)) throw new Error(`No image at ${path}`);
    return content;
  }

  text(path: string): string {
    const content = this.files.get(path);
    if (typeof content !== 'string') throw new Error(`No text at ${path}`);
    return content;
  }

  private check(operation: Operation, path: string): void {
    if (this.failure?.(operation, path)) {
      this.failure = null;
      throw new Error(`${operation} ${path} failed`);
    }
  }

  private needFolder(path: string): void {
    if (!this.folders.has(parentOf(path))) throw new Error(`No folder for ${path}`);
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.folders.has(path);
  }

  async read(path: string): Promise<string> {
    this.check('read', path);
    const content = this.files.get(path);
    if (content === undefined) throw new Error(`ENOENT ${path}`);
    return typeof content === 'string' ? content : Buffer.from(content).toString('utf8');
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    this.check('readBinary', path);
    const content = this.files.get(path);
    if (content === undefined) throw new Error(`ENOENT ${path}`);
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    return Uint8Array.from(bytes).buffer;
  }

  async write(path: string, text: string): Promise<void> {
    this.check('write', path);
    this.needFolder(path);
    this.files.set(path, text);
  }

  async writeBinary(path: string, bytes: ArrayBuffer): Promise<void> {
    this.check('writeBinary', path);
    this.needFolder(path);
    this.files.set(path, new Uint8Array(bytes.slice(0)));
  }

  async list(folder: string): Promise<{ files: string[]; folders: string[] }> {
    if (!this.folders.has(folder)) throw new Error(`ENOENT ${folder}`);
    const prefix = folder ? `${folder}/` : '';
    const direct = (path: string) => path.startsWith(prefix) && path !== folder && !path.slice(prefix.length).includes('/');
    return { files: [...this.files.keys()].filter(direct), folders: [...this.folders].filter(direct) };
  }

  async mkdir(path: string): Promise<void> {
    this.check('mkdir', path);
    this.needFolder(path);
    this.folders.add(path);
  }

  async rename(from: string, to: string): Promise<void> {
    this.check('rename', from);
    if (await this.exists(to)) throw new Error(`EEXIST ${to}`);
    this.needFolder(to);
    this.move(from, to);
  }

  private move(from: string, to: string): void {
    const content = this.files.get(from);
    if (content !== undefined) {
      this.files.delete(from);
      this.files.set(to, content);
      return;
    }
    if (!this.folders.has(from)) throw new Error(`ENOENT ${from}`);
    const inside = (path: string) => path === from || path.startsWith(`${from}/`);
    for (const folder of [...this.folders].filter(inside)) {
      this.folders.delete(folder);
      this.folders.add(to + folder.slice(from.length));
    }
    for (const [path, value] of [...this.files].filter(([path]) => inside(path))) {
      this.files.delete(path);
      this.files.set(to + path.slice(from.length), value);
    }
  }

  async copy(from: string, to: string): Promise<void> {
    this.check('copy', from);
    const content = this.files.get(from);
    if (content === undefined) throw new Error(`ENOENT ${from}`);
    if (await this.exists(to)) throw new Error(`EEXIST ${to}`);
    this.needFolder(to);
    this.files.set(to, typeof content === 'string' ? content : Uint8Array.from(content));
  }

  async remove(path: string): Promise<void> {
    this.check('remove', path);
    if (!this.files.delete(path)) throw new Error(`ENOENT ${path}`);
  }

  async removeFolder(path: string): Promise<void> {
    this.check('removeFolder', path);
    if (!this.folders.has(path)) throw new Error(`ENOENT ${path}`);
    this.drop(path);
  }

  private drop(path: string): void {
    this.files.delete(path);
    const inside = (candidate: string) => candidate === path || candidate.startsWith(`${path}/`);
    for (const folder of [...this.folders].filter(inside)) this.folders.delete(folder);
    for (const file of [...this.files.keys()].filter(inside)) this.files.delete(file);
  }

  async trash(path: string): Promise<void> {
    this.check('trash', path);
    if (!(await this.exists(path))) return;
    this.trashed.push(path);
    this.drop(path);
  }

  async readScreenshot(path: string): Promise<ArrayBuffer> {
    return this.readBinary(path);
  }

  async createScreenshot(path: string, bytes: ArrayBuffer, insert: () => void | Promise<void>): Promise<void> {
    this.check('createScreenshot', path);
    this.needFolder(path);
    if (await this.exists(path)) throw new Error(`EEXIST ${path}`);
    this.put(path, new Uint8Array(bytes));
    try {
      await insert();
    } catch (error) {
      this.files.delete(path);
      throw error;
    }
  }

  async modifyScreenshot(path: string, bytes: ArrayBuffer): Promise<void> {
    this.check('modifyScreenshot', path);
    if (!this.files.has(path)) throw new Error(`ENOENT ${path}`);
    this.files.set(path, new Uint8Array(bytes.slice(0)));
  }

  async renameScreenshot(from: string, to: string): Promise<void> {
    this.check('renameScreenshot', from);
    if (!this.files.has(from)) throw new Error(`ENOENT ${from}`);
    await this.rename(from, to);
  }
}
