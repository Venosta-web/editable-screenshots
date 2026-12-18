import { Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js/lib/zip-core-custom.js';
import type { ExportFile } from './portableExport';

/** Finalize the central directory before the caller commits the file with close(). */
export async function writeZip(output: FileSystemWritableFileStream, files: AsyncIterable<ExportFile>,
  signal: AbortSignal): Promise<void> {
  // Keep the destination under our control even if the encoder fails or the picker belongs to another window.
  const stream = new WritableStream<Uint8Array<ArrayBuffer>>({
    write(chunk) {
      signal.throwIfAborted();
      return output.write(chunk);
    },
  });
  const archive = new ZipWriter(stream, { useWebWorkers: false, signal });
  // Include the directory even in a text-only guide, just like the folder export.
  await archive.add('images/', undefined, { directory: true });
  for await (const { directory, name, data } of files) {
    signal.throwIfAborted();
    // PNG, JPEG and WebP are already compressed.
    const path = directory ? directory + '/' + name : name;
    await archive.add(path, new Uint8ArrayReader(data), { level: directory === 'images' ? 0 : 6 });
  }
  signal.throwIfAborted();
  await archive.close();
}
