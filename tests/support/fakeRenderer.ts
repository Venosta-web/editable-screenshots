// A renderer without a canvas, for testing the Screenshot store. Every image it reads or makes is a tiny still WebP
// with a tag in place of pixels, so the real WebP mux accepts its Frames and a test can read back what was drawn.
import { canvasOf, pixelations, type Annotations } from '../../src/marks';
import type { FramePlacement, Renderer } from '../../src/store/ports';
import { comparisonLayout, originalLayout, pair, type Comparison, type ComparisonView, type Pair } from '../../src/comparison';

const ascii = (text: string) => [...text].map((character) => character.charCodeAt(0));

function chunk(fourcc: string, data: number[]): number[] {
  const size = data.length;
  return [...ascii(fourcc), size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24, ...data, ...(size % 2 ? [0] : [])];
}

/** A still WebP of this size whose image data is only `tag`. */
export function fakeImage(tag: string, width = 40, height = 30): Uint8Array<ArrayBuffer> {
  const bits = (width - 1) | ((height - 1) << 14);
  const header = [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, bits >>> 24];
  const body = [...ascii('WEBP'), ...chunk('VP8L', [...header, ...new TextEncoder().encode(tag)])];
  const size = body.length;
  return Uint8Array.from([...ascii('RIFF'), size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24, ...body]);
}

/** The tag and size of an image `fakeImage` made. */
export function readFake(bytes: Uint8Array | ArrayBuffer): { tag: string; width: number; height: number } {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (String.fromCharCode(...data.subarray(12, 16)) !== 'VP8L') throw new Error('Not a fake image');
  const size = data[16]! | (data[17]! << 8) | (data[18]! << 16) | (data[19]! << 24);
  const image = data.subarray(20, 20 + size);
  const bits = image[1]! | (image[2]! << 8) | (image[3]! << 16) | (image[4]! << 24);
  return { tag: new TextDecoder().decode(image.subarray(5)), width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

export interface FakeBitmap extends ImageBitmap {
  tag: string;
}

// What a test can see of the marks drawn: how many, and how many pixelations.
const drawn = (state: Annotations) => `marks=${state.marks.length},pixelated=${pixelations(state).length}`;

export class FakeRenderer implements Renderer {
  /** Throws on the first call to a method matching this, then draws again. */
  private failure: ((method: keyof Renderer) => boolean) | null = null;

  failOnce(when: (method: keyof Renderer) => boolean): void {
    this.failure = when;
  }

  private check(method: keyof Renderer): void {
    if (this.failure?.(method)) {
      this.failure = null;
      throw new Error(`${method} failed`);
    }
  }

  async decode(bytes: ArrayBuffer): Promise<ImageBitmap> {
    this.check('decode');
    const { tag, width, height } = readFake(bytes);
    return { tag, width, height, close() {} } as unknown as ImageBitmap;
  }

  async pack(images: Pair<ImageBitmap>): Promise<ArrayBuffer> {
    this.check('pack');
    const { width, height } = originalLayout(images);
    return fakeImage(JSON.stringify(images.map(image => (image as FakeBitmap).tag)), width, height).buffer;
  }

  async unpack(bytes: ArrayBuffer, sizes: Pair<{ width: number; height: number }>): Promise<Pair<ImageBitmap>> {
    this.check('unpack');
    const tags = JSON.parse(readFake(bytes).tag) as string[];
    return pair(await Promise.all(sizes.map(({ width, height }, i) => this.decode(fakeImage(tags[i]!, width, height).buffer))));
  }

  async renderComparison(views: Pair<ComparisonView>, comparison: Comparison) {
    this.check('renderComparison');
    const images = await Promise.all(views.map(async v => readFake(await this.renderShot(v.image, v.state))));
    const { width, height, positions } = comparisonLayout(pair(images), comparison, (text, size) => text.length * size / 2);
    const bytes = fakeImage(JSON.stringify([comparison, ...images.map(i => i.tag)]), width, height).buffer;
    return { bytes, offsets: pair(positions.map(({ x, y }) => ({ x, y }))) };
  }

  async renderShot(image: ImageBitmap, state: Annotations): Promise<ArrayBuffer> {
    this.check('renderShot');
    const view = canvasOf(state, image);
    return fakeImage(`shot(${(image as FakeBitmap).tag};${drawn(state)})`, view.w, view.h).buffer;
  }

  async renderFrame(image: ImageBitmap, state: Annotations, { canvas, firstStep }: FramePlacement): Promise<ArrayBuffer> {
    this.check('renderFrame');
    return fakeImage(`frame(${(image as FakeBitmap).tag};${drawn(state)};first=${firstStep})`, canvas.width, canvas.height).buffer;
  }

  async burnPixelation(image: ImageBitmap): Promise<ArrayBuffer> {
    this.check('burnPixelation');
    return fakeImage(`burned(${(image as FakeBitmap).tag})`, image.width, image.height).buffer;
  }

  async reencode(image: ImageBitmap): Promise<ArrayBuffer> {
    this.check('reencode');
    return fakeImage((image as FakeBitmap).tag, image.width, image.height).buffer;
  }
}
