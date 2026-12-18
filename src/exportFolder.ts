import { writeZip } from './exportZip';
import { exportFiles, type PortableExport } from './portableExport';

export type ExportFormat = 'folder' | 'zip';

export function exportName(stem: string, format: ExportFormat, copy = 1): string {
  const suffix = copy === 1 ? '' : ` (${copy})`;
  return stem + suffix + (format === 'zip' ? '.zip' : '');
}

// Exceptions from a detached window have a different DOMException prototype.
export function fileError(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === name;
}

// Probe without creating anything. Either a file or a directory reserves the name.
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
  constructor(readonly destination: string, cause: unknown) {
    super('Could not remove the incomplete export', { cause });
  }
}

/** Write the portable folder or its ZIP to the directory selected for this run (ADR 30). */
export async function exportFolder(parent: FileSystemDirectoryHandle, plan: PortableExport,
  read: (source: string) => Promise<ArrayBuffer>, signal: AbortSignal,
  progress: (name: string, done: number) => void, format: ExportFormat = 'folder'): Promise<string> {
  signal.throwIfAborted();
  let name = exportName(plan.folder, format);
  for (let n = 2; await taken(parent, name); n++) {
    signal.throwIfAborted();
    name = exportName(plan.folder, format, n);
  }
  const created: { dir: FileSystemDirectoryHandle; entry: FileSystemFileHandle | FileSystemDirectoryHandle; pending?: boolean }[] = [];
  const mkdir = async (dir: FileSystemDirectoryHandle, child: string) => {
    signal.throwIfAborted();
    const entry = await dir.getDirectoryHandle(child, { create: true });
    created.push({ dir, entry });
    return entry;
  };
  const write = async (dir: FileSystemDirectoryHandle, file: string,
    fill: (stream: FileSystemWritableFileStream) => Promise<void>) => {
    signal.throwIfAborted();
    if (await taken(dir, file)) throw new Error('Export file already exists');
    signal.throwIfAborted();
    const entry = await dir.getFileHandle(file, { create: true });
    const record = { dir, entry, pending: true };
    created.push(record);
    // create: true can also open a file that appeared after the probe. Our writes are staged until close().
    if ((await entry.getFile()).size) throw new Error('Export file already exists');
    const output = await entry.createWritable();
    try {
      signal.throwIfAborted();
      await fill(output);
      signal.throwIfAborted();
      if (format === 'zip' && (await entry.getFile()).size) throw new Error('Archive changed during export');
      signal.throwIfAborted();
      await output.close();
      record.pending = false;
    } catch (error) {
      await output.abort().catch(() => {});
      throw error;
    }
  };
  try {
    const files = exportFiles(plan, read, signal, progress);
    if (format === 'zip') {
      await write(parent, name, output => writeZip(output, files, signal));
    } else {
      const folder = await mkdir(parent, name);
      if (await taken(folder, 'images')) throw new Error('Export folder already in use');
      const images = await mkdir(folder, 'images');
      for await (const file of files) {
        await write(file.directory ? images : folder, file.name, output => output.write(file.data));
      }
    }
    signal.throwIfAborted();
    return name;
  } catch (error) {
    // Never recursively delete a folder. A file added independently during export belongs to the user.
    let incomplete = false;
    for (const { dir, entry, pending } of created.reverse()) {
      try {
        // A non-empty file before we committed is someone else's work.
        if (pending && entry.kind === 'file' && (await entry.getFile()).size) continue;
        await dir.removeEntry(entry.name);
      } catch (cleanup) {
        if (!fileError(cleanup, 'NotFoundError')) incomplete = true;
      }
    }
    if (incomplete) throw new IncompleteExport(name, error);
    throw error;
  }
}
