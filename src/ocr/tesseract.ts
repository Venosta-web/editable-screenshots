// Recognition shared by the plugin's browser worker and the offline Node benchmark.
import { OEM, PSM, type ImageLike, type Worker } from 'tesseract.js';
import { restoreUmlauts, verifyExtensions, verifyNumericSuffixes } from './glyphs.ts';
import { scaleForOcr, tesseractMinConfidence, tesseractPrepare, toGray, type Gray, type Pixels } from './prepare.ts';
import { maxRetries, recoverTextRows } from './textRows.ts';

export const tesseractOem = OEM.LSTM_ONLY;
export const tesseractParameters = { tessedit_pageseg_mode: PSM.AUTO };

export async function readTesseractLines(
  worker: Worker, pixels: Pixels, encode: (image: Gray) => ImageLike | Promise<ImageLike>,
  languages: string[], options = tesseractPrepare, minimum = tesseractMinConfidence,
) {
  const source = toGray(pixels);
  const page = scaleForOcr(source, options);
  const german = languages.includes('deu');
  const read = async (image: Gray, singleLine: boolean) => {
    // Per-call parameters are restored by Tesseract.js before it returns. Keep automatic layout for the next page.
    const params = singleLine ? { rotateAuto: false, tessedit_pageseg_mode: PSM.SINGLE_LINE } : {};
    const { data } = await worker.recognize(await encode(image), params, { text: true, blocks: true });
    const lines = (data.blocks ?? []).flatMap(block =>
      block.paragraphs.flatMap(paragraph => paragraph.lines.map(line => line.words)));
    if (german) restoreUmlauts(image, lines.flat());
    return lines;
  };
  const lines = await read(page, false);
  const words = lines.flat();
  verifyNumericSuffixes(page, words);
  const readLine = async (row: Gray) => (await read(row, true)).flat();
  let attempts = 0;
  try {
    attempts = await verifyExtensions(page, words, minimum, readLine);
  } catch (error) {
    console.warn('Editable Screenshots: skipping remaining OCR retries', error);
    attempts = maxRetries;
  }
  return recoverTextRows(source, page, lines, minimum, readLine, { attempts, german });
}
