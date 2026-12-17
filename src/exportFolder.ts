import { imageType } from './files';
import type { PortableExport } from './portableExport';
import { screenshotMime } from './webp';

// Exceptions from a detached window have a different DOMException prototype.
export function fileError(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === name;
}

// Probe without creating anything. A file with the same name also reserves the directory name.
async function taken(parent: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await parent.getDirectoryHandle(name);
    return true;
  } catch (error) {
    if (fileError(error, 'NotFoundError')) return false;
    if (fileError(error, 'TypeMismatchError')) return true;
    throw error;
  }
}

export class IncompleteExport extends Error {
  constructor(readonly folder: string, cause: unknown) {
    super('Could not remove the incomplete export', { cause });
  }
}

/** Write each finished image once. Publish the Markdown last, when every link has a file. */
export async function exportFolder(parent: FileSystemDirectoryHandle, plan: PortableExport,
  read: (source: string) => Promise<ArrayBuffer>, signal: AbortSignal,
  progress: (name: string, done: number) => void): Promise<string> {
  signal.throwIfAborted();
  let name = plan.folder;
  for (let n = 2; await taken(parent, name); n++) {
    signal.throwIfAborted();
    name = `${plan.folder} (${n})`;
  }
  const created: { dir: FileSystemDirectoryHandle; entry: FileSystemHandle }[] = [];
  const mkdir = async (dir: FileSystemDirectoryHandle, child: string) => {
    signal.throwIfAborted();
    const entry = await dir.getDirectoryHandle(child, { create: true });
    created.push({ dir, entry });
    return entry;
  };
  const write = async (dir: FileSystemDirectoryHandle, file: string, data: ArrayBuffer | string) => {
    signal.throwIfAborted();
    if (await taken(dir, file)) throw new Error('Export file already exists');
    signal.throwIfAborted();
    const entry = await dir.getFileHandle(file, { create: true });
    created.push({ dir, entry });
    const output = await entry.createWritable();
    try {
      signal.throwIfAborted();
      await output.write(data);
      signal.throwIfAborted();
      await output.close();
    } catch (error) {
      await output.abort().catch(() => {});
      throw error;
    }
  };
  try {
    const folder = await mkdir(parent, name);
    if (await taken(folder, 'images')) throw new Error('Export folder already in use');
    const images = await mkdir(folder, 'images');
    let done = 0;
    for (const image of plan.images) {
      signal.throwIfAborted();
      progress(image.name, done++);
      signal.throwIfAborted();
      const bytes = await read(image.source);
      if (screenshotMime(new Uint8Array(bytes)) !== imageType(image.name)) throw new Error('Unexpected image format');
      await write(images, image.name, bytes);
    }
    const guide = plan.folder + '.md';
    progress(guide, done);
    await write(folder, guide, plan.markdown);
    signal.throwIfAborted();
    return name;
  } catch (error) {
    // Never recursively delete a folder. A file added independently during export belongs to the user.
    let incomplete = false;
    for (const { dir, entry } of created.reverse()) {
      try {
        await dir.removeEntry(entry.name);
      } catch (cleanup) {
        if (!fileError(cleanup, 'NotFoundError')) incomplete = true;
      }
    }
    if (incomplete) throw new IncompleteExport(name, error);
    throw error;
  }
}
