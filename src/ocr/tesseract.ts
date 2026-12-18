// Recognition shared by the plugin's browser worker and the offline Node benchmark.
import { OEM, PSM, type ImageLike, type Worker } from 'tesseract.js';
import { restoreUmlauts, verifyExtensions, verifyNumericSuffixes } from './glyphs.ts';
import { prepareForOcr, scaleForOcr, tesseractMinConfidence, tesseractPrepare, toGray, type Gray, type Pixels } from './prepare.ts';
import { maxRetries, recoverTextRows } from './textRows.ts';

export const tesseractOem = OEM.LSTM_ONLY;
export const tesseractParameters = { tessedit_pageseg_mode: PSM.AUTO };

/** A selected block is usually a command or message. Keep the engine's spacing, symbols
 * and low-confidence words for the author to correct instead of applying Search filters. */
export async function readTesseractSelection(
  worker: Worker, pixels: Pixels, encode: (image: Gray) => ImageLike | Promise<ImageLike>,
): Promise<string> {
  const image = prepareForOcr(pixels, tesseractPrepare);
  const params = { rotateAuto: false, tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' };
  const { data } = await worker.recognize(await encode(image), params, { text: true });
  return data.text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
}

export async function readTesseractLines(
  worker: Worker, pixels: Pixels, encode: (image: Gray) => ImageLike | Promise<ImageLike>,
  languages: string[], options = tesseractPrepare, minimum = tesseractMinConfidence,
  pageMode = tesseractParameters.tessedit_pageseg_mode,
) {
  const source = toGray(pixels);
  const page = scaleForOcr(source, options);
  const german = languages.includes('deu');
  const read = async (image: Gray, singleLine: boolean) => {
    // Tesseract.js 7 restores per-call options only on success. A rejected row must not
    // leave the next Screenshot or Text recognition area in single-line mode.
    const params = { rotateAuto: false, tessedit_pageseg_mode: singleLine ? PSM.SINGLE_LINE : pageMode, preserve_interword_spaces: '0' };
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
