// Recognition settings shared by the plugin's browser worker and the offline Node benchmark.
import { OEM, PSM, type ImageLike, type Worker } from 'tesseract.js';

export const tesseractOem = OEM.LSTM_ONLY;
export const tesseractParameters = { tessedit_pageseg_mode: PSM.AUTO };

export async function readTesseractLines(worker: Worker, image: ImageLike) {
  const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) => paragraph.lines.map((line) => line.words)));
}
