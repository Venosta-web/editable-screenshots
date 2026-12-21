// The OCR engines (ADR 0011): Windows' built-in OCR on Windows, and Tesseract compiled to WebAssembly everywhere
// else and whenever Windows OCR can't run. Tesseract runs in a Web Worker from code bundled into main.js, so nothing
// is fetched from a CDN (ADR 0006); its Language data is handed over by the caller.
import { Platform } from 'obsidian';
import { createWorker, type Worker } from 'tesseract.js';
import core from 'inline:tesseract-core';
import workerScript from 'inline:tesseract-worker';
import {
  areaPixels, prepareForOcr, tesseractMinConfidence, textFromLines, toRgba, windowsPrepare, type Area,
  type Gray, type OcrWord, type Pixels,
} from './prepare';
import { readTesseractLines, readTesseractSelection, tesseractOem, tesseractParameters } from './tesseract';
import { WindowsOcr } from './windowsOcr';
import { fixedWorkerScript } from './workerFix';

export interface LanguageData {
  /** Tesseract's language code, such as `eng`. */
  code: string;
  /** The `.traineddata` file, gzipped or not. */
  data: Uint8Array;
}

/** Supplies the Language data of a language, downloading it when needed. */
export type LoadLanguage = (code: string) => Promise<Uint8Array>;

export class OcrEngine {
  private readonly tesseract = new TesseractEngine();
  private readonly windows = Platform.isWin ? new WindowsOcr() : null;
  // Once Windows OCR failed to start, Tesseract reads until the plugin is reloaded.
  private windowsBroken = false;
  private verifiedLanguages?: string;
  // One recognition at a time: each engine reads one image after another.
  private queue: Promise<unknown> = Promise.resolve();

  // Reading settings must never start PowerShell. Report the last successful
  // check only for the same language selection, until fallback takes over.
  selection(codes: string[]): 'tesseract' | 'windows' | 'windows-first' {
    if (!this.windows || this.windowsBroken) return 'tesseract';
    return this.verifiedLanguages === codes.join('+') ? 'windows' : 'windows-first';
  }

  /** Whether Windows OCR reads these languages here, so no Language data is needed. */
  async usesWindows(codes: string[]): Promise<boolean> {
    if (!this.windows || this.windowsBroken) return false;
    try {
      await this.windows.start(codes);
      this.verifiedLanguages = codes.join('+');
      return true;
    } catch (error) {
      console.warn('Editable Screenshots: Windows OCR is not available, reading text with Tesseract', error);
      this.windowsBroken = true;
      return false;
    }
  }

  /**
   * Recognizes the text in an image, line by line. With Text areas, only the text inside them, one area after
   * another in the order given (ADR 0012).
   */
  recognize(image: Blob, codes: string[], load: LoadLanguage, areas: Area[] | null = null): Promise<string> {
    return this.enqueue(async () => {
      const whole = await pixelsOf(image);
      const parts = areas ? areas.map((area) => areaPixels(whole, area)).filter((part): part is Pixels => part !== null) : [whole];
      const texts: string[] = [];
      for (const pixels of parts) {
        if (this.windows && await this.usesWindows(codes)) {
          const png = await pngForOcr(prepareForOcr(pixels, windowsPrepare));
          texts.push(textFromLines(await this.windows.recognize(codes, new Uint8Array(await png.arrayBuffer())), 0));
        } else {
          const lines = await this.tesseract.recognize(pixels, codes, load);
          texts.push(textFromLines(lines, tesseractMinConfidence));
        }
      }
      return texts.filter(Boolean).join('\n');
    });
  }

  /** ADR 0024. Only the flattened selection enters the queue. No Search filters or stored areas. */
  extract(pixels: Pixels, codes: string[], load: LoadLanguage, signal: AbortSignal): Promise<string> {
    return this.enqueue(async () => {
      signal.throwIfAborted();
      if (this.windows && await this.usesWindows(codes)) {
        const png = await pngForOcr(prepareForOcr(pixels, windowsPrepare));
        const bytes = new Uint8Array(await png.arrayBuffer());
        signal.throwIfAborted();
        const lines = await this.windows.recognize(codes, bytes);
        signal.throwIfAborted();
        return lines.map((line) => line.map((word) => word.text).join(' ')).join('\n');
      }
      const worker = await this.tesseract.workerFor(codes, load);
      signal.throwIfAborted();
      const text = await readTesseractSelection(worker, pixels, pngForOcr);
      signal.throwIfAborted();
      return text;
    });
  }

  private enqueue(run: () => Promise<string>): Promise<string> {
    const job = this.queue.then(run);
    this.queue = job.catch(() => undefined);
    return job;
  }

  async terminate(): Promise<void> {
    this.windows?.terminate();
    await this.tesseract.terminate();
  }
}

class TesseractEngine {
  private worker: Promise<Worker> | null = null;
  private languages = '';
  private workerUrl: string | null = null;

  async recognize(pixels: Pixels, codes: string[], load: LoadLanguage): Promise<OcrWord[][]> {
    const worker = await this.workerFor(codes, load);
    return readTesseractLines(worker, pixels, pngForOcr, codes);
  }

  async terminate(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    this.languages = '';
    await (await worker?.catch(() => null))?.terminate();
    if (this.workerUrl) URL.revokeObjectURL(this.workerUrl);
    this.workerUrl = null;
  }

  async workerFor(codes: string[], load: LoadLanguage): Promise<Worker> {
    const key = codes.join('+');
    if (this.worker && key === this.languages) return this.worker;
    await this.terminate();
    const languages: LanguageData[] = await Promise.all(codes.map(async (code) => ({ code, data: await load(code) })));
    // The core defines `TesseractCore` before the worker script runs, so the worker never imports it from a CDN.
    this.workerUrl ??= URL.createObjectURL(new Blob([core, '\n', fixedWorkerScript(workerScript)], { type: 'application/javascript' }));
    this.languages = key;
    this.worker = createWorker(
      languages,
      tesseractOem,
      {
        workerPath: this.workerUrl, workerBlobURL: false, cacheMethod: 'none', gzip: true,
        // Without a handler Tesseract.js also throws the rejected job outside its promise.
        errorHandler: (error: unknown) => console.warn('Editable Screenshots: Tesseract worker error', error),
      },
    ).then(async (worker) => {
      // Tesseract's API reads one block of text by default. Screenshots hold many: automatic layout reads 87 % of the
      // benchmark's phrases instead of 80 % (scripts/ocr-benchmark.mjs).
      await worker.setParameters(tesseractParameters);
      return worker;
    });
    this.worker.catch(() => { this.worker = null; this.languages = ''; });
    return this.worker;
  }
}

async function pixelsOf(image: Blob): Promise<Pixels> {
  const bitmap = await createImageBitmap(image);
  try {
    const source = new OffscreenCanvas(bitmap.width, bitmap.height);
    const sourceContext = source.getContext('2d');
    if (!sourceContext) throw new Error('No 2D context for OCR');
    sourceContext.drawImage(bitmap, 0, 0);
    const { width, height, data } = sourceContext.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width, height, data };
  } finally {
    bitmap.close();
  }
}

// A PNG of the pixels as the engine should read them, prepared exactly as the OCR benchmark does (src/ocr/prepare.ts).
async function pngForOcr(image: Gray): Promise<Blob> {
  const prepared = toRgba(image);
  const canvas = new OffscreenCanvas(prepared.width, prepared.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D context for OCR');
  context.putImageData(new ImageData(prepared.data, prepared.width, prepared.height), 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}
