// The OCR engine: Tesseract compiled to WebAssembly, run in a Web Worker. Everything it needs is bundled into
// main.js, so nothing is fetched from a CDN (ADR 0006); Language data is handed over by the caller.
import { createWorker, OEM, type Worker } from 'tesseract.js';
import core from 'inline:tesseract.js-core/tesseract-core-simd-lstm.wasm.js';
import workerScript from 'inline:tesseract.js/dist/worker.min.js';
import { fixedWorkerScript } from './workerFix';

export interface LanguageData {
  /** Tesseract's language code, such as `eng`. */
  code: string;
  /** The `.traineddata` file, gzipped or not. */
  data: Uint8Array;
}

// Screenshots hold small interface text: Tesseract reads it better from an image scaled up to this size.
const targetSide = 2400;
const maxSide = 4000;

export class OcrEngine {
  private worker: Promise<Worker> | null = null;
  private languages = '';
  private workerUrl: string | null = null;
  // One recognition at a time: a Tesseract worker can't run two jobs at once.
  private queue: Promise<unknown> = Promise.resolve();

  /**
   * Recognizes the text in an image, as Tesseract lays it out in lines. `load` supplies the Language data of each
   * language when the worker has to start with them.
   */
  recognize(image: Blob, codes: string[], load: (code: string) => Promise<Uint8Array>): Promise<string> {
    const job = this.queue.then(async () => {
      const worker = await this.workerFor(codes, load);
      const { data } = await worker.recognize(await scaledForOcr(image));
      return data.text;
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  async terminate(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    this.languages = '';
    await (await worker?.catch(() => null))?.terminate();
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
    this.workerUrl = null;
  }

  private async workerFor(codes: string[], load: (code: string) => Promise<Uint8Array>): Promise<Worker> {
    const key = codes.join('+');
    if (this.worker && key === this.languages) return this.worker;
    await this.terminate();
    const languages: LanguageData[] = await Promise.all(codes.map(async (code) => ({ code, data: await load(code) })));
    // The core defines `TesseractCore` before the worker script runs, so the worker never imports it from a CDN.
    this.workerUrl ??= URL.createObjectURL(new Blob([core, '\n', fixedWorkerScript(workerScript)], { type: 'application/javascript' }));
    this.languages = key;
    this.worker = createWorker(
      languages,
      OEM.LSTM_ONLY,
      { workerPath: this.workerUrl, workerBlobURL: false, cacheMethod: 'none', gzip: true },
    );
    this.worker.catch(() => { this.worker = null; this.languages = ''; });
    return this.worker;
  }
}

// A PNG of the image, scaled up when it is small so interface text is large enough to read.
async function scaledForOcr(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image);
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    const scale = longest >= targetSide ? Math.min(1, maxSide / longest) : Math.min(3, targetSide / longest);
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D context for OCR');
    context.imageSmoothingQuality = 'high';
    // Transparent areas become white, as they look in a light theme.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    bitmap.close();
  }
}
