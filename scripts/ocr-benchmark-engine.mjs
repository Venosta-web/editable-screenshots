// Node adapters shared by the single-engine benchmark and the Windows comparison. Keep startup
// separate from reading so a comparison can time the same work for both engines.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { languageFiles } from '../src/ocr/languageFiles.ts';
import { prepareForOcr, tesseractMinConfidence, tesseractPrepare, textFromLines, windowsPrepare } from '../src/ocr/prepare.ts';
import { WindowsOcr } from '../src/ocr/windowsOcr.ts';

const require = createRequire(import.meta.url);
const bundledWorkerPath = fileURLToPath(new URL('./ocr-bundled-worker.mjs', import.meta.url));
const languageSource = (code) => require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`);

async function loadLanguage(code) {
  const data = await readFile(languageSource(code));
  if (createHash('sha256').update(data).digest('hex') !== languageFiles[code]?.sha256) {
    throw new Error(`Installed OCR Language data does not match the plugin's release for ${code}`);
  }
  return { code, data };
}

async function stageLanguage(langPath, code) {
  await mkdir(langPath, { recursive: true });
  const target = path.join(langPath, `${code}.traineddata.gz`);
  if (!existsSync(target)) await copyFile(languageSource(code), target);
}

export function decode(bytes, file) {
  if (/\.png$/i.test(file)) {
    const png = PNG.sync.read(bytes);
    return { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length) };
  }
  const image = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
}

export function encode({ width, height, data }) {
  // The page stays in memory during the retries. Encode its gray bytes directly to avoid a 64 MB RGBA copy.
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return PNG.sync.write({ width, height, data: bytes }, { inputColorType: 0, colorType: 0, inputHasAlpha: false });
}

// Only the original, custom-folder phrase benchmark stages files for the stock Node worker.
// The quality benchmark and comparison always use the bundled worker and verified Language data.
export async function benchmarkEngine({ windows, langPath, psm, prepare, minConfidence = windows ? 0 : tesseractMinConfidence }) {
  let languages = [];
  if (windows) {
    const native = new WindowsOcr();
    return {
      start(codes) {
        languages = codes;
        return native.start(codes);
      },
      async read(pixels, encodeImage = encode) {
        const options = typeof prepare === 'function' ? prepare(languages, pixels) : prepare ?? windowsPrepare;
        const png = encodeImage(prepareForOcr(pixels, options));
        return textFromLines(await native.recognize(languages, png), minConfidence);
      },
      terminate: () => native.terminate(),
    };
  }

  // A missing Tesseract installation must leave the Windows measurement usable.
  const { createWorker } = require('tesseract.js');
  const { readTesseractLines, tesseractOem, tesseractParameters } = await import('../src/ocr/tesseract.ts');
  let worker = null;

  async function start(codes) {
    languages = codes;
    const options = { cacheMethod: 'none', gzip: true };
    if (langPath) {
      await Promise.all(codes.map(code => stageLanguage(langPath, code)));
      worker = await createWorker(codes, tesseractOem, { ...options, langPath });
    } else {
      const data = await Promise.all(codes.map(loadLanguage));
      worker = await createWorker(data, tesseractOem, { ...options, workerPath: bundledWorkerPath });
    }
    await worker.setParameters(psm === undefined ? tesseractParameters : { tessedit_pageseg_mode: psm });
    return codes.join('+');
  }

  async function read(pixels, encodeImage = encode) {
    const lines = await readTesseractLines(
      worker, pixels, encodeImage, languages, prepare ?? tesseractPrepare, minConfidence, psm,
    );
    return textFromLines(lines, minConfidence);
  }

  async function terminate() {
    await worker?.terminate();
    worker = null;
  }

  return { start, read, terminate };
}
