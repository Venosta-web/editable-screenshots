// Reads and writes the WebP container, and spots animated PNGs. The image data itself is never decoded or
// encoded here: Chromium encodes each Frame, and this joins the results into one animated file (ADR 0014).
// Nothing here touches Obsidian or the DOM.

export interface ImageSize { width: number; height: number }

/** One frame of an animated WebP, as a still WebP that any decoder can open. */
export interface WebpFrame extends ImageSize {
  image: Uint8Array<ArrayBuffer>;
  x: number;
  y: number;
  /** How long the frame shows, in milliseconds. */
  duration: number;
}

interface Chunk {
  fourcc: string;
  data: Uint8Array;
}

// The largest value a 24-bit field holds: canvas and frame sizes, offsets and durations.
const max24 = 0xffffff;

const flagAlpha = 0x10;
const flagAnimation = 0x02;

function fourcc(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(bytes[at] ?? 0, bytes[at + 1] ?? 0, bytes[at + 2] ?? 0, bytes[at + 3] ?? 0);
}

function u24(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
}

function u32(bytes: Uint8Array, at: number): number {
  return u24(bytes, at) + (bytes[at + 3] ?? 0) * 0x1000000;
}

// The chunks in `bytes` from `start` to `end`. Each chunk is padded to an even length.
function readChunks(bytes: Uint8Array, start: number, end: number): Chunk[] {
  const chunks: Chunk[] = [];
  let at = start;
  while (at + 8 <= end) {
    const size = u32(bytes, at + 4);
    if (at + 8 + size > end) throw new Error('The WebP chunk is cut off');
    chunks.push({ fourcc: fourcc(bytes, at), data: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size % 2);
  }
  return chunks;
}

// The chunks of a WebP file, after its RIFF header. Throws when `bytes` is not WebP.
function webpChunks(bytes: Uint8Array): Chunk[] {
  if (bytes.length < 12 || fourcc(bytes, 0) !== 'RIFF' || fourcc(bytes, 8) !== 'WEBP') throw new Error('Not a WebP image');
  const end = Math.min(bytes.length, 8 + u32(bytes, 4));
  return readChunks(bytes, 12, end);
}

class Writer {
  private readonly parts: Uint8Array[] = [];
  length = 0;

  bytes(data: Uint8Array): this {
    this.parts.push(data);
    this.length += data.length;
    return this;
  }

  text(value: string): this {
    return this.bytes(Uint8Array.from(value, (character) => character.charCodeAt(0)));
  }

  u8(value: number): this {
    return this.bytes(Uint8Array.of(value));
  }

  u16(value: number): this {
    return this.bytes(Uint8Array.of(value & 0xff, (value >> 8) & 0xff));
  }

  u24(value: number): this {
    if (!Number.isInteger(value) || value < 0 || value > max24) throw new Error(`${value} does not fit a WebP field`);
    return this.bytes(Uint8Array.of(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff));
  }

  u32(value: number): this {
    return this.u16(value & 0xffff).u16(Math.floor(value / 0x10000));
  }

  chunk(fourccValue: string, data: Uint8Array): this {
    this.text(fourccValue).u32(data.length).bytes(data);
    return data.length % 2 ? this.u8(0) : this;
  }

  done(): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const part of this.parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }
}

function riff(body: Writer): Uint8Array<ArrayBuffer> {
  return new Writer().text('RIFF').u32(4 + body.length).text('WEBP').bytes(body.done()).done();
}

// The size the image data of a still frame declares: VP8L in its header, VP8 in its key frame header.
function bitstreamSize(chunk: Chunk): ImageSize {
  const { data } = chunk;
  if (chunk.fourcc === 'VP8L') {
    if (data[0] !== 0x2f) throw new Error('The VP8L signature is missing');
    const bits = u32(data, 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk.fourcc === 'VP8 ') {
    if (data[3] !== 0x9d || data[4] !== 0x01 || data[5] !== 0x2a) throw new Error('The VP8 start code is missing');
    return { width: u24(data, 6) & 0x3fff, height: u24(data, 8) & 0x3fff };
  }
  throw new Error(`${chunk.fourcc} holds no image data`);
}

// The image data of a still WebP: the VP8 or VP8L chunk, with the ALPH chunk a lossy image keeps its alpha in.
function stillData(bytes: Uint8Array): { chunks: Chunk[]; size: ImageSize; alpha: boolean } {
  const chunks = webpChunks(bytes);
  if (chunks.some((chunk) => chunk.fourcc === 'ANIM' || chunk.fourcc === 'ANMF')) throw new Error('The WebP image is animated');
  const image = chunks.find((chunk) => chunk.fourcc === 'VP8L' || chunk.fourcc === 'VP8 ');
  if (!image) throw new Error('The WebP image holds no image data');
  const alphaChunk = chunks.find((chunk) => chunk.fourcc === 'ALPH');
  const kept = alphaChunk && image.fourcc === 'VP8 ' ? [alphaChunk, image] : [image];
  // VP8L carries its own alpha; a lossy frame has alpha only beside it.
  return { chunks: kept, size: bitstreamSize(image), alpha: image.fourcc === 'VP8L' || Boolean(alphaChunk) };
}

/**
 * One animated WebP from still WebPs of the same size as the canvas, shown in order for `duration` ms each and
 * looped forever. Frames are drawn whole over a transparent canvas, without blending, so transparent margins of a
 * smaller Frame never show the Frame before it.
 */
export function muxAnimated(stills: Uint8Array[], canvas: ImageSize, duration: number): Uint8Array<ArrayBuffer> {
  if (!stills.length) throw new Error('An animated WebP needs at least one frame');
  const body = new Writer();
  body.chunk('VP8X', new Writer().u8(flagAlpha | flagAnimation).u24(0).u24(canvas.width - 1).u24(canvas.height - 1).done());
  // Transparent background, endless loop.
  body.chunk('ANIM', new Writer().u32(0).u16(0).done());
  for (const still of stills) {
    const { chunks, size } = stillData(still);
    if (size.width !== canvas.width || size.height !== canvas.height) {
      throw new Error(`A ${size.width}×${size.height} frame does not fill the ${canvas.width}×${canvas.height} canvas`);
    }
    const frame = new Writer().u24(0).u24(0).u24(size.width - 1).u24(size.height - 1).u24(Math.round(duration))
      // Do not blend (bit 1), do not dispose (bit 0).
      .u8(0x02);
    for (const chunk of chunks) frame.chunk(chunk.fourcc, chunk.data);
    body.chunk('ANMF', frame.done());
  }
  return riff(body);
}

/** Count finished Frames without copying their payloads. An interrupted save must never look like a still. */
export function webpFrameCount(bytes: Uint8Array): number {
  const chunks = webpChunks(bytes);
  if (u32(bytes, 4) + 8 > bytes.length) throw new Error('Truncated WebP');
  const count = chunks.filter(({ fourcc }) => fourcc === 'ANMF').length;
  const header = chunks[0];
  const animated = header?.fourcc === 'VP8X' && ((header.data[0] ?? 0) & flagAnimation);
  if (animated || count) {
    if (count < 2 || !chunks.some(({ fourcc }) => fourcc === 'ANIM')) throw new Error('Incomplete animation');
    return count;
  }
  stillData(bytes);
  return 1;
}

/** Whether a WebP image is animated. False for anything that is not WebP. */
export function isAnimatedWebp(bytes: Uint8Array): boolean {
  try {
    const chunks = webpChunks(bytes);
    const header = chunks[0];
    if (header?.fourcc === 'VP8X' && ((header.data[0] ?? 0) & flagAnimation)) return true;
    return chunks.some((chunk) => chunk.fourcc === 'ANMF');
  } catch {
    return false;
  }
}

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A file picker filters names only. Check the actual format before reusing bytes in a saved image. */
export function screenshotMime(bytes: Uint8Array): string | null {
  if (pngSignature.every((value, index) => bytes[index] === value)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (fourcc(bytes, 0) === 'RIFF' && fourcc(bytes, 8) === 'WEBP') return 'image/webp';
  return null;
}

/** Whether a PNG image is an animated PNG (APNG): an acTL chunk before its image data. False for anything else. */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  if (pngSignature.some((value, index) => bytes[index] !== value)) return false;
  let at = 8;
  while (at + 8 <= bytes.length) {
    // PNG is big-endian, unlike WebP.
    const size = (bytes[at] ?? 0) * 0x1000000 + ((bytes[at + 1] ?? 0) << 16) + ((bytes[at + 2] ?? 0) << 8) + (bytes[at + 3] ?? 0);
    const type = fourcc(bytes, at + 4);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    at += 12 + size;
  }
  return false;
}

/** Whether an image is animated, as WebP or PNG. Other formats count as still. */
export function isAnimatedImage(bytes: Uint8Array): boolean {
  return isAnimatedWebp(bytes) || isAnimatedPng(bytes);
}

/**
 * Every frame of an animated WebP as a still WebP, with where it sits on the canvas. A still WebP comes back as its
 * only frame. Throws when `bytes` is not WebP.
 */
export function demuxFrames(bytes: Uint8Array): WebpFrame[] {
  const chunks = webpChunks(bytes);
  const frames = chunks.filter((chunk) => chunk.fourcc === 'ANMF');
  if (!frames.length) {
    const { size } = stillData(bytes);
    return [{ image: Uint8Array.from(bytes), ...size, x: 0, y: 0, duration: 0 }];
  }
  return frames.map(({ data }) => {
    if (data.length < 16) throw new Error('The WebP frame header is cut off');
    const inner = readChunks(data, 16, data.length);
    const image = inner.find((chunk) => chunk.fourcc === 'VP8L' || chunk.fourcc === 'VP8 ');
    if (!image) throw new Error('The WebP frame holds no image data');
    const alpha = image.fourcc === 'VP8 ' ? inner.find((chunk) => chunk.fourcc === 'ALPH') : undefined;
    const size = bitstreamSize(image);
    const body = new Writer();
    if (alpha) {
      body.chunk('VP8X', new Writer().u8(flagAlpha).u24(0).u24(size.width - 1).u24(size.height - 1).done());
      body.chunk('ALPH', alpha.data);
    }
    body.chunk(image.fourcc, image.data);
    return { image: riff(body), ...size, x: u24(data, 0) * 2, y: u24(data, 3) * 2, duration: u24(data, 12) };
  });
}
