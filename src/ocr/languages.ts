// The languages OCR can read, and which ones it reads by default: English plus the language of Obsidian's
// interface. Nothing here touches Obsidian.
import { languageFiles } from './languageFiles';

export interface OcrLanguage {
  /** Tesseract's code, which also names the Language data file. */
  code: string;
  /** The language's own name. */
  name: string;
  /** Obsidian interface languages it matches, by prefix. */
  interface: string[];
}

export const ocrLanguages: OcrLanguage[] = [
  { code: 'eng', name: 'English', interface: ['en'] },
  { code: 'deu', name: 'Deutsch', interface: ['de'] },
  { code: 'fra', name: 'Français', interface: ['fr'] },
  { code: 'spa', name: 'Español', interface: ['es'] },
  { code: 'ita', name: 'Italiano', interface: ['it'] },
  { code: 'nld', name: 'Nederlands', interface: ['nl'] },
  { code: 'por', name: 'Português', interface: ['pt'] },
  { code: 'pol', name: 'Polski', interface: ['pl'] },
  { code: 'ces', name: 'Čeština', interface: ['cs'] },
  { code: 'dan', name: 'Dansk', interface: ['da'] },
  { code: 'swe', name: 'Svenska', interface: ['sv'] },
  { code: 'rus', name: 'Русский', interface: ['ru'] },
];

/** The second language to read besides English: `auto` follows the interface, `none` reads English only, or a code. */
export type SecondLanguage = string;

export function isSecondLanguage(value: unknown): value is SecondLanguage {
  return value === 'auto' || value === 'none' || ocrLanguages.some(({ code }) => code === value && code !== 'eng');
}

/** The OCR language for an Obsidian interface language, or null when there is none. */
export function languageForInterface(interfaceLanguage: string): string | null {
  const lower = interfaceLanguage.toLowerCase();
  return ocrLanguages.find((language) => language.interface.some((prefix) => lower.startsWith(prefix)))?.code ?? null;
}

/** The languages to read, English first. */
export function languagesToRead(second: SecondLanguage, interfaceLanguage: string): string[] {
  const other = second === 'auto' ? languageForInterface(interfaceLanguage) : second === 'none' ? null : second;
  return other && other !== 'eng' ? ['eng', other] : ['eng'];
}

/** The language whose Language data file has this SHA-256, or null for any other file. */
export function languageForHash(sha256: string): string | null {
  return Object.entries(languageFiles).find(([, file]) => file.sha256 === sha256)?.[0] ?? null;
}
