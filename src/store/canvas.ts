// The canvas, as the Screenshot store's Renderer.
import type { Annotations } from '../marks';
import { burnPixelation, reencode, renderFrame, renderShot, type MarkStyle } from '../render';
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
