// The canvas, as the Screenshot store's Renderer.
import type { Annotations, Size } from '../marks';
import { originalLayout, type Comparison, type ComparisonView, type Pair } from '../comparison';
import { burnPixelation, drawComparison, encode, reencode, renderFrame, renderShot, type MarkStyle } from '../render';
import type { FramePlacement, Renderer } from './ports';
import { StoreError } from './store';

// Only for the console: the store's callers tell the user in their own words.
const failure = 'The image could not be drawn';

async function drawing(draw: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
  try {
    return await draw();
  } catch (error) {
    throw new StoreError('render', failure, { cause: error });
  }
}

export class CanvasRenderer implements Renderer {
  /** `style` gives the theme font at the time of each drawing. */
  constructor(private readonly style: () => MarkStyle) {}

  decode(bytes: ArrayBuffer, type: string): Promise<ImageBitmap> {
    return createImageBitmap(new Blob([bytes], { type }));
  }

  pack(images: Pair<ImageBitmap>): Promise<ArrayBuffer> {
    return drawing(async () => {
      const { width, height, regions } = originalLayout(images);
      const canvas = createEl('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(failure);
      for (const [i, image] of images.entries()) ctx.drawImage(image, regions[i]!.x, regions[i]!.y);
      return encode(canvas, 'image/png', failure);
    });
  }

  async unpack(bytes: ArrayBuffer, sizes: Pair<Size>): Promise<Pair<ImageBitmap>> {
    const { width, height, regions } = originalLayout(sizes);
    const sheet = await this.decode(bytes, 'image/png');
    const cut = ({ x, y, w, h }: typeof regions[number]) => createImageBitmap(sheet, x, y, w, h);
    let first: ImageBitmap | undefined;
    try {
      if (sheet.width !== width || sheet.height !== height) throw new StoreError('unreadable', 'Comparison size mismatch');
      first = await cut(regions[0]);
      return [first, await cut(regions[1])];
    } catch (error) {
      first?.close();
      throw error;
    } finally {
      sheet.close();
    }
  }

  async renderComparison(views: Pair<ComparisonView>, comparison: Comparison) {
    const canvas = createEl('canvas');
    try {
      const offsets = drawComparison(canvas, views, comparison, this.style());
      return { bytes: await encode(canvas, 'image/png', failure), offsets };
    } catch (error) {
      throw new StoreError(error instanceof RangeError ? 'canvas-size' : 'render', failure, { cause: error });
    }
  }

  renderShot(image: ImageBitmap, state: Annotations, type: string, firstStep?: number): Promise<ArrayBuffer> {
    return drawing(() => renderShot(image, state, this.style(), type, failure, firstStep));
  }

  renderFrame(image: ImageBitmap, state: Annotations, placement: FramePlacement): Promise<ArrayBuffer> {
    return drawing(() => renderFrame(image, state, this.style(), placement, failure));
  }

  burnPixelation(image: ImageBitmap, state: Annotations, type: string): Promise<ArrayBuffer> {
    return drawing(() => burnPixelation(image, state, this.style(), type, failure));
  }

  reencode(image: ImageBitmap, type: string): Promise<ArrayBuffer> {
    return drawing(() => reencode(image, type, failure));
  }
}
