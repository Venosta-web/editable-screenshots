import { fingerprintOf } from './fingerprint';
import { webpFrameCount, type ImageSize } from './webp';

export type SequenceMode = 'animated' | 'stills' | 'sheet';

export interface ExportSequence {
  count: number;
  fingerprint: string;
  /** One-based positions with missing editable Originals. The finished WebP still has these pixels. */
  missing: number[];
}

export class IncompleteSequence extends Error {
  constructor(readonly path: string, readonly frame?: number, readonly expected?: number, readonly found?: number) {
    super('Incomplete screenshot sequence');
  }
}

export interface SequenceSource {
  read(path: string): Promise<ArrayBuffer>;
  inventory(path: string): Promise<{ count: number; missing: number[] } | null>;
}

/** Snapshot only the count and hash. Release each WebP before checking the next one. */
export async function inspectSequences(images: readonly { source: string }[], host: SequenceSource, signal: AbortSignal) {
  const sequences = new Map<string, ExportSequence>();
  for (const { source } of images) {
    if (!/\.webp$/i.test(source)) continue;
    signal.throwIfAborted();
    try {
      const saved = await host.inventory(source);
      signal.throwIfAborted();
      const bytes = await host.read(source);
      const count = webpFrameCount(new Uint8Array(bytes));
      if (saved && saved.count !== count) throw new IncompleteSequence(source, undefined, saved.count, count);
      if (count > 1) sequences.set(source, { count, fingerprint: await fingerprintOf(bytes), missing: saved?.missing ?? [] });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof IncompleteSequence) throw error;
      throw new IncompleteSequence(source);
    }
  }
  return sequences;
}

// Prefer the fewest columns that keep the sheet short enough to print without splitting a row.
// Bound both canvas dimensions and memory for long sequences and high-resolution displays.
export function sheetLayout({ width, height }: ImageSize, count: number) {
  const gap = 16, limit = 8192;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const cellWidth = Math.floor((limit - gap) / columns) - gap;
    if (cellWidth < 96) break;
    const header = Math.max(32, Math.round(Math.min(width, cellWidth) * 0.06));
    const cellHeight = Math.floor((limit - gap) / rows) - gap - header;
    const scale = Math.min(1, cellWidth / width, cellHeight / height,
      Math.sqrt(24_000_000 / (columns * rows * width * height)));
    const w = Math.floor(width * scale), h = Math.floor(height * scale);
    if (w < 1 || h < 1) continue;
    const tileWidth = Math.max(96, w), tileHeight = h + header;
    const across = columns * (tileWidth + gap) + gap;
    const down = rows * (tileHeight + gap) + gap;
    if (down > across * 1.1 && rows > 1) continue;
    return {
      width: across, height: down, tileWidth, tileHeight, header, w, h,
      position: (index: number) => {
        const row = Math.floor(index / columns);
        const empty = row === rows - 1 ? columns * rows - count : 0;
        return {
          x: gap + Math.floor((index % columns + empty / 2) * (tileWidth + gap)),
          y: gap + row * (tileHeight + gap),
        };
      },
    };
  }
  throw new Error('Too many Frames for one sheet');
}

function contactSheet(size: ImageSize, count: number) {
  const layout = sheetLayout(size, count);
  const { tileWidth, tileHeight, header, w, h } = layout;
  const canvas = new OffscreenCanvas(layout.width, layout.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e6e9ed';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = `600 ${Math.floor(header / 2)}px sans-serif`;
  ctx.textBaseline = 'middle';
  return {
    canvas,
    draw(frame: VideoFrame, index: number) {
      const { x, y } = layout.position(index);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, y, tileWidth, tileHeight);
      ctx.fillStyle = '#253347';
      ctx.fillText(`${index + 1} / ${count}`, x + 10, y + header / 2);
      ctx.drawImage(frame, x + Math.floor((tileWidth - w) / 2), y + header, w, h);
    },
  };
}

/** Decode the flattened animation in order, including WebP blending and disposal. Never re-render Originals. */
export async function* sequenceImages(path: string, bytes: ArrayBuffer, sequence: ExportSequence,
  mode: SequenceMode, signal: AbortSignal): AsyncGenerator<ArrayBuffer> {
  signal.throwIfAborted();
  if (await fingerprintOf(bytes) !== sequence.fingerprint) throw new IncompleteSequence(path);
  const decoder = new ImageDecoder({ data: bytes, type: 'image/webp', preferAnimation: true });
  let sheet: ReturnType<typeof contactSheet> | undefined;
  let index = 0;
  try {
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack?.frameCount;
    if (count !== sequence.count) throw new IncompleteSequence(path, undefined, sequence.count, count);
    for (; index < count; index++) {
      signal.throwIfAborted();
      const { image, complete } = await decoder.decode({ frameIndex: index });
      let still: OffscreenCanvas | undefined;
      try {
        if (!complete) throw new IncompleteSequence(path, index + 1);
        const { displayWidth: width, displayHeight: height } = image;
        if (mode === 'sheet') {
          sheet ??= contactSheet({ width, height }, count);
          sheet.draw(image, index);
        } else if (mode === 'stills') {
          still = new OffscreenCanvas(width, height);
          still.getContext('2d')!.drawImage(image, 0, 0);
        }
      } finally {
        image.close();
      }
      if (still) yield await (await still.convertToBlob()).arrayBuffer();
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof IncompleteSequence) throw error;
    throw new IncompleteSequence(path, index + 1);
  } finally {
    decoder.close();
  }
  if (sheet) yield await (await sheet.canvas.convertToBlob()).arrayBuffer();
  if (mode === 'animated') yield bytes;
}
