// Recognition settings shared by the plugin's browser worker and the offline Node benchmark.
import { OEM, PSM, type ImageLike, type Worker } from 'tesseract.js';
import { fullestReading, tesseractMinConfidence, type OcrWord } from './prepare.ts';

export const tesseractOem = OEM.LSTM_ONLY;

/**
 * The layout modes each image is read with, the first winning a tie (ADR 0017). Sparse text suits the scattered
 * labels, fields and table cells of interface screenshots; only automatic layout finds light text on coloured banners,
 * buttons and title bars.
 */
export const tesseractLayouts: readonly PSM[] = [PSM.SPARSE_TEXT, PSM.AUTO];

async function readLines(worker: Worker, image: ImageLike, layout: PSM): Promise<OcrWord[][]> {
  await worker.setParameters({ tessedit_pageseg_mode: layout });
  const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => line.words)));
}

/** The image's lines of words, from the layout mode that reads the most text. */
export async function readTesseractLines(worker: Worker, image: ImageLike, layouts = tesseractLayouts): Promise<OcrWord[][]> {
  const readings: OcrWord[][][] = [];
  for (const layout of layouts) readings.push(await readLines(worker, image, layout));
  return fullestReading(readings, tesseractMinConfidence);
}
