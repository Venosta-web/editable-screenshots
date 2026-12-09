export const bundledTesseractFiles: Readonly<Record<'tesseract-core' | 'tesseract-worker', string>>;
export function fixedCore(core: string): string;
export function nodeRequires(bundle: string): string[];
