// The order Tesseract reads the languages in. Kept free of imports so the OCR benchmark runs it in Node as is.

/**
 * The languages in the order to read them: the second language first, then English. Read the other way round,
 * Tesseract drops or swaps accented letters, such as "Geschatzter" for "Geschätzter", while English text reads as
 * well either way (ADR 0015).
 */
export function readingOrder(codes: string[]): string[] {
  return [...codes.filter((code) => code !== 'eng'), ...codes.filter((code) => code === 'eng')];
}
