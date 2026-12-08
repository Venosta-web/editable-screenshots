// A fix for the bundled Tesseract.js worker script. Nothing here touches Obsidian.

// Tesseract.js 7.0.0 loads a language given as `{ code, data }` under its code, but then starts Tesseract with its
// data as the language name, so loading fails. Start it with the code instead.
const startWithData = 'return"string"==typeof t?t:t.data}';
const startWithCode = 'return"string"==typeof t?t:t.code}';

/** The bundled worker script with the language fix applied. Throws when the fix no longer fits the script. */
export function fixedWorkerScript(script: string): string {
  const parts = script.split(startWithData);
  if (parts.length !== 2) throw new Error('Editable Screenshots: the bundled Tesseract worker changed; review the language fix');
  return parts.join(startWithCode);
}
